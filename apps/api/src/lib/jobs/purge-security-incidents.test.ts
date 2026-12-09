import assert from 'node:assert/strict';
import { describe, it, vi } from 'vitest';
import { DEFAULT_SECURITY_INCIDENT_RETENTION_DAYS, purgeSecurityIncidents } from './purge-security-incidents';

function fixture() {
  const operations: Array<{ name: string; args?: unknown }> = [];
  const tx = {
    $executeRawUnsafe: vi.fn(async (sql: string) => { operations.push({ name: 'set-local', args: sql }); return 0; }),
    securityIncidentStatusHistory: { deleteMany: vi.fn(async (args: unknown) => { operations.push({ name: 'history-delete', args }); return { count: 2 }; }) },
    securityIncident: { deleteMany: vi.fn(async (args: unknown) => { operations.push({ name: 'incident-delete', args }); return { count: 3 }; }) },
    auditLog: { deleteMany: vi.fn(async (args: unknown) => { operations.push({ name: 'audit-delete', args }); return { count: 5 }; }) },
    adminNotification: { deleteMany: vi.fn(async (args: unknown) => { operations.push({ name: 'notification-delete', args }); return { count: 4 }; }) },
  };
  const prisma = { $transaction: vi.fn(async (callback: (transaction: typeof tx) => unknown) => callback(tx)) };
  return { prisma, tx, operations };
}

describe('security incident retention', () => {
  it('uses the configured cutoff and deletes related data in one ordered transaction', async () => {
    const { prisma, tx, operations } = fixture();
    const now = new Date('2026-11-19T12:00:00.000Z');
    const result = await purgeSecurityIncidents(prisma as never, {
      retentionDays: '30',
      now,
    });
    const cutoff = new Date('2026-10-20T12:00:00.000Z');

    assert.deepEqual(operations.map(({ name }) => name), ['set-local', 'history-delete', 'incident-delete', 'audit-delete', 'notification-delete']);
    assert.match(String(operations[0]?.args), /SET LOCAL equa\.security_incident_retention = 'on'/);
    const historyArgs = tx.securityIncidentStatusHistory.deleteMany.mock.calls[0]?.[0] as unknown as { where: { incident: { is: { detectedAt: { lt: Date } } } } };
    const incidentArgs = tx.securityIncident.deleteMany.mock.calls[0]?.[0] as unknown as { where: { detectedAt: { lt: Date } } };
    const auditArgs = tx.auditLog.deleteMany.mock.calls[0]?.[0] as unknown as { where: Record<string, unknown> };
    const notificationArgs = tx.adminNotification.deleteMany.mock.calls[0]?.[0] as unknown as { where: Record<string, unknown> };
    assert.equal(historyArgs.where.incident.is.detectedAt.lt.getTime(), cutoff.getTime());
    assert.equal(incidentArgs.where.detectedAt.lt.getTime(), cutoff.getTime());
    assert.deepEqual(auditArgs.where, {
      action: { in: ['SECURITY_INCIDENT', 'SECURITY_INCIDENT_STATUS_CHANGED'] },
      resource: { in: ['api_security', 'api_security_incident'] },
      timestamp: { lt: cutoff },
    });
    assert.deepEqual(notificationArgs.where, {
      type: 'SECURITY_INCIDENT',
      createdAt: { lt: cutoff },
    });
    assert.deepEqual(result, {
      status: 'PURGED',
      retentionDays: 30,
      cutoff,
      historyDeleted: 2,
      incidentsDeleted: 3,
      auditLogsDeleted: 5,
      notificationsDeleted: 4,
    });
    assert.equal(prisma.$transaction.mock.calls.length, 1);
  });

  it('defaults to 90 days when no setting exists', async () => {
    const { prisma, tx } = fixture();
    const result = await purgeSecurityIncidents(prisma as never, { retentionDays: null, now: new Date('2026-11-19T00:00:00.000Z') });
    assert.equal(result.status, 'PURGED');
    if (result.status === 'PURGED') assert.equal(result.retentionDays, DEFAULT_SECURITY_INCIDENT_RETENTION_DAYS);
    assert.equal(tx.securityIncident.deleteMany.mock.calls.length, 1);
  });

  it.each(['0', '29', '366', '-30', '30.5', 'secret-value', ''])('skips invalid retention setting without DB access or logging the value (%s)', async (retentionDays) => {
    const { prisma } = fixture();
    const logger = { warn: vi.fn() };
    const result = await purgeSecurityIncidents(prisma as never, { retentionDays, logger });
    assert.deepEqual(result, { status: 'SKIPPED', reason: 'INVALID_RETENTION_DAYS' });
    assert.equal(prisma.$transaction.mock.calls.length, 0);
    assert.deepEqual(logger.warn.mock.calls, [[
      { event: 'security_incident_retention_skipped', reason: 'INVALID_RETENTION_DAYS' },
      'Security incident retention purge skipped because configuration is invalid',
    ]]);
    assert.doesNotMatch(JSON.stringify(logger.warn.mock.calls), /secret-value|198\.51\.100|token=/);
  });
});
