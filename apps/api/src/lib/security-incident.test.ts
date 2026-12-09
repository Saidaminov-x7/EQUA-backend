import assert from 'node:assert/strict';
import { describe, it, vi } from 'vitest';
import { severityForSecurityIncident, sourceTypeForSecurityIncident, writeSecurityIncident } from './security-incident';

describe('security incident registry writer', () => {
  it('uses a deterministic opaque ID for an alert trigger and persists only safe fields', async () => {
    const stored = new Map<string, Record<string, unknown>>();
    const prisma = {
      securityIncident: {
        createMany: vi.fn(async ({ data, skipDuplicates }: { data: Array<Record<string, unknown>>; skipDuplicates: boolean }) => {
          let count = 0;
          for (const row of data) {
            const id = String(row.id);
            if (skipDuplicates && stored.has(id)) continue;
            stored.set(id, row);
            count += 1;
          }
          return { count };
        }),
      },
      auditLog: { create: vi.fn(async () => ({})) },
      adminNotification: { create: vi.fn(async () => ({})) },
    };
    const logger = { warn: vi.fn() };
    const input = {
      category: 'RESOURCE_ID_PROBE' as const,
      routeTemplate: '/api/v1/orders/me/:orderNumber',
      threshold: 60,
      windowSeconds: 300,
      triggerKey: 'hashed-source-and-route-alert-trigger',
    };

    await writeSecurityIncident(prisma as never, logger as never, input);
    await writeSecurityIncident(prisma as never, logger as never, input);

    assert.equal(prisma.securityIncident.createMany.mock.calls.length, 2);
    const first = prisma.securityIncident.createMany.mock.calls[0]?.[0];
    const second = prisma.securityIncident.createMany.mock.calls[1]?.[0];
    const firstRecord = first?.data[0];
    const secondRecord = second?.data[0];
    assert.equal(firstRecord?.id, secondRecord?.id);
    assert.match(String(firstRecord?.id ?? ''), /^[0-9a-f-]{36}$/);
    assert.deepEqual([...stored.keys()], [firstRecord?.id]);
    assert.equal(first?.skipDuplicates, true);
    assert.equal(firstRecord?.severity, 'MEDIUM');
    assert.equal(firstRecord?.sourceType, 'NETWORK');
    assert.deepEqual(Object.keys(firstRecord ?? {}).sort(), ['category', 'detectedAt', 'id', 'routeTemplate', 'severity', 'sourceType', 'threshold', 'windowSeconds'].sort());
    assert.doesNotMatch(JSON.stringify(firstRecord), /hashed-source-and-route-alert-trigger/);
    assert.equal(prisma.auditLog.create.mock.calls.length, 1);
    assert.equal(prisma.adminNotification.create.mock.calls.length, 1);
  });

  it('drops an unsafe route template before persisting the incident', async () => {
    const prisma = {
      securityIncident: { createMany: vi.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => ({ count: data.length })) },
      auditLog: { create: vi.fn(async () => ({})) },
      adminNotification: { create: vi.fn(async () => ({})) },
    };
    await writeSecurityIncident(prisma as never, { warn: vi.fn() } as never, {
      category: 'UNKNOWN_ROUTE_SCAN',
      routeTemplate: '/private/path?token=secret',
      threshold: 40,
      windowSeconds: 300,
      triggerKey: 'hashed-trigger',
    });
    const create = prisma.securityIncident.createMany.mock.calls[0]?.[0].data[0];
    assert.equal(create.routeTemplate, undefined);
    assert.doesNotMatch(JSON.stringify(create), /token=secret|private\/path/);
  });

  it('does not announce an incident that could not be persisted', async () => {
    const prisma = {
      securityIncident: { createMany: vi.fn(async () => { throw new Error('private database detail'); }) },
      auditLog: { create: vi.fn(async () => ({})) },
      adminNotification: { create: vi.fn(async () => ({})) },
    };
    const logger = { warn: vi.fn() };
    await writeSecurityIncident(prisma as never, logger as never, {
      category: 'UNKNOWN_ROUTE_SCAN',
      threshold: 40,
      windowSeconds: 300,
      triggerKey: 'safe-trigger',
    });
    assert.equal(prisma.auditLog.create.mock.calls.length, 0);
    assert.equal(prisma.adminNotification.create.mock.calls.length, 0);
    assert.deepEqual(logger.warn.mock.calls[0]?.[0], { event: 'security_incident_registry_write_failed', category: 'UNKNOWN_ROUTE_SCAN' });
    assert.doesNotMatch(JSON.stringify(logger.warn.mock.calls), /private database detail/);
  });

  it('assigns only conservative rule-derived severities', () => {
    assert.equal(severityForSecurityIncident('UNKNOWN_ROUTE_SCAN'), 'LOW');
    assert.equal(severityForSecurityIncident('AUTHENTICATION_FAILURES'), 'MEDIUM');
    assert.equal(severityForSecurityIncident('PRIVATE_RESOURCE_ENUMERATION'), 'HIGH');
  });

  it('classifies only source type and never persists an identity', () => {
    assert.equal(sourceTypeForSecurityIncident('AUTHORIZATION_DENIALS'), 'ACCOUNT');
    assert.equal(sourceTypeForSecurityIncident('PRIVATE_RESOURCE_ENUMERATION'), 'ACCOUNT');
    assert.equal(sourceTypeForSecurityIncident('RATE_LIMIT_TRIGGERS'), 'NETWORK');
  });
});
