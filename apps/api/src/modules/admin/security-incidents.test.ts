import Fastify from 'fastify';
import { fastifyJwt } from '@fastify/jwt';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { securityIncidentsAdminModule } from './security-incidents';

const apps: ReturnType<typeof Fastify>[] = [];
const SUPER_ID = '00000000-0000-4000-8000-000000000001';
const ADMIN_ID = '00000000-0000-4000-8000-000000000002';
const INCIDENT_ID = '00000000-0000-4000-8000-000000000099';
type Row = Record<string, unknown>;

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, value]) => row[key] === value);
}

function makeStore(seed: Row[] = [], trendRows: Row[] = []) {
  const incidents = [...seed];
  const history: Row[] = [];
  const audits: Row[] = [];
  const prisma: Record<string, unknown> = {};
  prisma.securityIncident = {
    findMany: vi.fn(async ({ where = {}, skip = 0, take = 20 }: { where?: Row; skip?: number; take?: number }) => incidents.filter((row) => matches(row, where)).sort((a, b) => new Date(String(b.detectedAt)).getTime() - new Date(String(a.detectedAt)).getTime()).slice(skip, skip + take)),
    count: vi.fn(async ({ where = {} }: { where?: Row }) => incidents.filter((row) => matches(row, where)).length),
    findUnique: vi.fn(async ({ where }: { where: Row }) => {
      const row = incidents.find((item) => item.id === where.id);
      return row ? structuredClone(row) : null;
    }),
    updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
      const incident = incidents.find((row) => row.id === where.id && row.revision === where.revision);
      if (!incident) return { count: 0 };
      incident.status = data.status;
      incident.revision = Number(incident.revision) + 1;
      incident.updatedAt = new Date();
      return { count: 1 };
    }),
  };
  prisma.securityIncidentStatusHistory = {
    create: vi.fn(async ({ data }: { data: Row }) => { const row = { id: `history-${history.length + 1}`, createdAt: new Date(), ...data }; history.push(row); return row; }),
    findMany: vi.fn(async ({ where }: { where: Row }) => history.filter((row) => row.incidentId === where.incidentId).sort((a, b) => Number(a.revision) - Number(b.revision))),
  };
  prisma.auditLog = { create: vi.fn(async ({ data }: { data: Row }) => { audits.push(data); return data; }) };
  prisma.$queryRaw = vi.fn(async () => trendRows);
  prisma.$transaction = vi.fn(async (callback: (tx: unknown) => unknown) => callback(prisma));
  return { prisma, incidents, history, audits };
}

async function makeApp(role: 'ADMIN' | 'SUPER_ADMIN' | 'MODERATOR' | null, seed: Row[] = [], telemetryToken?: string) {
  const app = Fastify();
  apps.push(app);
  const store = makeStore(seed);
  await app.register(fastifyJwt, { secret: 'security-incident-test-jwt-secret-32chars' });
  app.decorate('prisma', {
    ...store.prisma,
    authSession: { findFirst: vi.fn(async () => ({ id: 'active-session' })) },
    user: { findUnique: vi.fn(async () => role ? { id: role === 'SUPER_ADMIN' ? SUPER_ID : ADMIN_ID, role: 'ADMIN', adminRole: role, isBlocked: false, isDeleted: false, adminTotpEnabled: true } : null) },
  } as never);
  app.decorate('redis', { hgetall: vi.fn(async (key: string) => key.includes(':frontend-traffic:') ? ({ total: '3', GPT: '2' }) : ({ total: '4', OAI_SEARCH: '1' })) } as never);
  await app.register(securityIncidentsAdminModule, { prefix: '/admin/security/incidents', frontendTelemetryToken: telemetryToken });
  await app.ready();
  const token = role ? app.jwt.sign({ userId: role === 'SUPER_ADMIN' ? SUPER_ID : ADMIN_ID, sessionId: 'active-session', role: 'ADMIN', adminRole: role, adminMfaMethod: 'totp' }) : null;
  return { app, token, ...store };
}

afterEach(async () => Promise.all(apps.splice(0).map((app) => app.close())));

describe('security incident admin routes', () => {
  it('restricts API traffic telemetry to admins and labels claims unverified', async () => {
    const anonymous = await makeApp(null);
    expect((await anonymous.app.inject({ method: 'GET', url: '/admin/security/incidents/api-traffic' })).statusCode).toBe(401);
    const moderator = await makeApp('MODERATOR');
    expect((await moderator.app.inject({ method: 'GET', url: '/admin/security/incidents/api-traffic', headers: { authorization: `Bearer ${moderator.token}` } })).statusCode).toBe(403);
    const admin = await makeApp('ADMIN', [], 'a'.repeat(64));
    const response = await admin.app.inject({ method: 'GET', url: '/admin/security/incidents/api-traffic?days=1', headers: { authorization: `Bearer ${admin.token}` } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ scope: 'frontend_and_backend_api', confidence: 'UNVERIFIED', frontendIngestionEnabled: true, items: [{ backendCounts: { total: '4', OAI_SEARCH: '1' }, frontendCounts: { total: '3', GPT: '2' } }] });
    expect((await admin.app.inject({ method: 'GET', url: '/admin/security/incidents/api-traffic?days=31', headers: { authorization: `Bearer ${admin.token}` } })).statusCode).toBe(400);
  });

  it('returns a generic error when telemetry storage is unavailable', async () => {
    const admin = await makeApp('ADMIN');
    vi.mocked(admin.app.redis.hgetall).mockRejectedValueOnce(new Error('private Redis detail'));
    const response = await admin.app.inject({ method: 'GET', url: '/admin/security/incidents/api-traffic?days=1', headers: { authorization: `Bearer ${admin.token}` } });
    expect(response.statusCode).toBe(503);
    expect(response.body).not.toContain('private Redis detail');
  });
  const incident = (overrides: Row = {}) => ({
    id: INCIDENT_ID,
    category: 'UNKNOWN_ROUTE_SCAN',
    severity: 'LOW',
    sourceType: 'NETWORK',
    status: 'OPEN',
    routeTemplate: null,
    threshold: 40,
    windowSeconds: 300,
    detectedAt: new Date('2026-11-19T10:00:00.000Z'),
    updatedAt: new Date('2026-11-19T10:00:00.000Z'),
    revision: 1,
    rawIp: '198.51.100.90',
    requestPath: '/?token=secret',
    ...overrides,
  });

  it.each(['GET', 'PATCH'] as const)('%s requires authentication', async (method) => {
    const { app } = await makeApp(null, [incident()]);
    const response = await app.inject({
      method,
      url: method === 'GET' ? '/admin/security/incidents/' : `/admin/security/incidents/${INCIDENT_ID}/status`,
      payload: { expectedRevision: 1, status: 'INVESTIGATING' },
    });
    expect(response.statusCode).toBe(401);
  });

  it('lets ADMIN list filtered pages but never returns IP or request details', async () => {
    const seed = [
      incident({ id: INCIDENT_ID, status: 'OPEN', category: 'UNKNOWN_ROUTE_SCAN' }),
      incident({ id: '00000000-0000-4000-8000-000000000098', status: 'RESOLVED', category: 'UNKNOWN_ROUTE_SCAN', detectedAt: new Date('2026-11-19T09:00:00.000Z') }),
      incident({ id: '00000000-0000-4000-8000-000000000097', status: 'OPEN', category: 'RESOURCE_ID_PROBE', detectedAt: new Date('2026-11-19T08:00:00.000Z') }),
    ];
    const { app, token } = await makeApp('ADMIN', seed);
    const response = await app.inject({
      method: 'GET', url: '/admin/security/incidents/?status=OPEN&category=UNKNOWN_ROUTE_SCAN&page=1&limit=1',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      items: [{ id: INCIDENT_ID, category: 'UNKNOWN_ROUTE_SCAN', severity: 'LOW', status: 'OPEN', routeTemplate: null, threshold: 40, windowSeconds: 300, revision: 1 }],
      page: 1,
      limit: 1,
      total: 1,
    });
    expect(JSON.stringify(response.json())).not.toMatch(/198\.51\.100|token=secret|rawIp|requestPath/);
  });

  it('allows filtering the newly monitored authentication and rate-limit incidents', async () => {
    const seed = [
      incident({ id: INCIDENT_ID, category: 'AUTHENTICATION_FAILURES' }),
      incident({ id: '00000000-0000-4000-8000-000000000098', category: 'RATE_LIMIT_TRIGGERS' }),
      incident({ id: '00000000-0000-4000-8000-000000000097', category: 'UNKNOWN_ROUTE_SCAN' }),
    ];
    const { app, token } = await makeApp('ADMIN', seed);
    const response = await app.inject({
      method: 'GET',
      url: '/admin/security/incidents/?category=RATE_LIMIT_TRIGGERS',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toMatchObject([{ category: 'RATE_LIMIT_TRIGGERS' }]);
    expect(response.json().total).toBe(1);
  });

  it('filters the incident feed by persisted severity', async () => {
    const seed = [
      incident({ id: INCIDENT_ID, category: 'AUTHENTICATION_FAILURES', severity: 'MEDIUM' }),
      incident({ id: '00000000-0000-4000-8000-000000000098', category: 'PRIVATE_RESOURCE_ENUMERATION', severity: 'HIGH' }),
    ];
    const { app, token } = await makeApp('ADMIN', seed);
    const response = await app.inject({
      method: 'GET',
      url: '/admin/security/incidents/?severity=HIGH',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toMatchObject([{ category: 'PRIVATE_RESOURCE_ENUMERATION', severity: 'HIGH' }]);
    expect(response.json().total).toBe(1);
  });

  it('filters by source type without returning a network or account identifier', async () => {
    const seed = [
      incident({ id: INCIDENT_ID, category: 'AUTHENTICATION_FAILURES', sourceType: 'NETWORK' }),
      incident({ id: '00000000-0000-4000-8000-000000000098', category: 'AUTHORIZATION_DENIALS', sourceType: 'ACCOUNT' }),
    ];
    const { app, token } = await makeApp('ADMIN', seed);
    const response = await app.inject({
      method: 'GET',
      url: '/admin/security/incidents/?sourceType=ACCOUNT',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toMatchObject([{ category: 'AUTHORIZATION_DENIALS', sourceType: 'ACCOUNT' }]);
    expect(JSON.stringify(response.json())).not.toMatch(/sourceIp|sourceFingerprint|userId|198\.51\.100/);
    expect(response.json().total).toBe(1);
  });

  it('returns bounded, aggregated incident trend rows for the selected period and filters', async () => {
    const { app, token, prisma } = await makeApp('ADMIN', []);
    const queryRaw = prisma.$queryRaw as ReturnType<typeof vi.fn>;
    queryRaw.mockResolvedValueOnce([
      { day: '2026-11-19', category: 'UNKNOWN_ROUTE_SCAN', severity: 'LOW', sourceType: 'NETWORK', count: 3n },
      { day: '2026-11-19', category: 'RESOURCE_ID_PROBE', severity: 'MEDIUM', sourceType: 'NETWORK', count: 1n },
    ]);

    const response = await app.inject({
      method: 'GET',
      url: '/admin/security/incidents/trend?days=30&status=OPEN&category=UNKNOWN_ROUTE_SCAN&severity=LOW&sourceType=NETWORK',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      days: 30,
      timezone: 'UTC',
      items: [
        { day: '2026-11-19', category: 'UNKNOWN_ROUTE_SCAN', severity: 'LOW', sourceType: 'NETWORK', count: 3 },
        { day: '2026-11-19', category: 'RESOURCE_ID_PROBE', severity: 'MEDIUM', sourceType: 'NETWORK', count: 1 },
      ],
    });
    expect(response.json().from).toMatch(/^2026-/);
    expect(response.json().to).toMatch(/^2026-/);
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('rejects unsupported trend windows instead of running an unbounded query', async () => {
    const { app, token, prisma } = await makeApp('ADMIN');
    const response = await app.inject({
      method: 'GET',
      url: '/admin/security/incidents/trend?days=3650',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(400);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('denies read access to a moderator role', async () => {
    const { app, token } = await makeApp('MODERATOR', [incident()]);
    const response = await app.inject({ method: 'GET', url: '/admin/security/incidents/', headers: { authorization: `Bearer ${token}` } });
    expect(response.statusCode).toBe(403);
  });

  it('allows SUPER_ADMIN to change status with CAS and appends history plus audit', async () => {
    const { app, token, incidents, history, audits } = await makeApp('SUPER_ADMIN', [incident({ revision: 4 })]);
    const response = await app.inject({
      method: 'PATCH', url: `/admin/security/incidents/${INCIDENT_ID}/status`,
      headers: { authorization: `Bearer ${token}` },
      payload: { expectedRevision: 4, status: 'INVESTIGATING' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      item: { id: INCIDENT_ID, status: 'INVESTIGATING', revision: 5 },
      history: [{ fromStatus: 'OPEN', toStatus: 'INVESTIGATING', actorId: SUPER_ID, revision: 5 }],
    });
    expect(incidents[0]?.status).toBe('INVESTIGATING');
    expect(history).toHaveLength(1);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: 'SECURITY_INCIDENT_STATUS_CHANGED', resourceId: INCIDENT_ID });

    const next = await app.inject({
      method: 'PATCH', url: `/admin/security/incidents/${INCIDENT_ID}/status`,
      headers: { authorization: `Bearer ${token}` },
      payload: { expectedRevision: 5, status: 'RESOLVED' },
    });
    expect(next.statusCode).toBe(200);
    expect(next.json()).toMatchObject({
      item: { status: 'RESOLVED', revision: 6 },
      history: [
        { fromStatus: 'OPEN', toStatus: 'INVESTIGATING', revision: 5 },
        { fromStatus: 'INVESTIGATING', toStatus: 'RESOLVED', revision: 6 },
      ],
    });
    expect(history).toHaveLength(2);
    expect(audits).toHaveLength(2);
  });

  it('denies ADMIN status mutation and rejects stale revisions without adding history', async () => {
    const admin = await makeApp('ADMIN', [incident({ revision: 4 })]);
    const forbidden = await admin.app.inject({
      method: 'PATCH', url: `/admin/security/incidents/${INCIDENT_ID}/status`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { expectedRevision: 4, status: 'RESOLVED' },
    });
    expect(forbidden.statusCode).toBe(403);

    const superAdmin = await makeApp('SUPER_ADMIN', [incident({ revision: 4 })]);
    const stale = await superAdmin.app.inject({
      method: 'PATCH', url: `/admin/security/incidents/${INCIDENT_ID}/status`,
      headers: { authorization: `Bearer ${superAdmin.token}` },
      payload: { expectedRevision: 3, status: 'FALSE_POSITIVE' },
    });
    expect(stale.statusCode).toBe(409);
    expect(superAdmin.history).toHaveLength(0);
    expect(superAdmin.audits).toHaveLength(0);
  });
});
