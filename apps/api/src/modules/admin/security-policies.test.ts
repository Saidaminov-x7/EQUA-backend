import Fastify from 'fastify';
import { fastifyJwt } from '@fastify/jwt';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { securityPoliciesAdminModule } from './security-policies';

const apps: ReturnType<typeof Fastify>[] = [];
const SUPER_ID = '00000000-0000-4000-8000-000000000001';
const ADMIN_ID = '00000000-0000-4000-8000-000000000002';
type Row = Record<string, any>;

async function makeApp(role: 'ADMIN' | 'SUPER_ADMIN' | null, revision = 1, enabled = true) {
  const app = Fastify(); apps.push(app);
  let state: Row = { id: 'singleton', revision, adaptiveRateLimitEnabled: enabled, publicCrawlerDiscoveryEnabled: true, updatedById: null, updatedAt: new Date('2026-11-19T10:00:00Z') };
  const versions: Row[] = [{ policyId: 'singleton', revision: 1, adaptiveRateLimitEnabled: enabled, publicCrawlerDiscoveryEnabled: true, action: 'INITIAL', reason: 'Initial snapshot captured by migration', sourceRevision: null, actorId: null }];
  const audits: Row[] = [];
  const settings: Row[] = [];
  const prisma: Row = {
    securityPolicyState: {
      findUnique: vi.fn(async () => structuredClone(state)),
      findUniqueOrThrow: vi.fn(async () => structuredClone(state)),
      updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        if (state.id !== where.id || state.revision !== where.revision) return { count: 0 };
        state = { ...state, ...data, updatedAt: new Date() }; return { count: 1 };
      }),
    },
    securityPolicyVersion: {
      create: vi.fn(async ({ data }: { data: Row }) => { const item = { ...data, createdAt: new Date() }; versions.push(item); return item; }),
      findUnique: vi.fn(async ({ where }: { where: Row }) => versions.find((v) => v.revision === where.policyId_revision.revision) ?? null),
      findMany: vi.fn(async () => [...versions].reverse()),
      count: vi.fn(async () => versions.length),
    },
    siteSettings: { upsert: vi.fn(async ({ update }: { update: Row }) => { settings.push(update); return update; }) },
    auditLog: { create: vi.fn(async ({ data }: { data: Row }) => { audits.push(data); return data; }) },
    $transaction: vi.fn(async (callback: (tx: Row) => unknown) => callback(prisma)),
  };
  await app.register(fastifyJwt, { secret: 'security-policy-test-jwt-secret-32chars' });
  app.decorate('prisma', { ...prisma, authSession: { findFirst: vi.fn(async () => ({ id: 'active-session' })) }, user: { findUnique: vi.fn(async () => role ? { id: role === 'SUPER_ADMIN' ? SUPER_ID : ADMIN_ID, role: 'ADMIN', adminRole: role, isBlocked: false, isDeleted: false, adminTotpEnabled: true } : null) } } as never);
  await app.register(securityPoliciesAdminModule, { prefix: '/admin/security/policies' }); await app.ready();
  const token = role ? app.jwt.sign({ userId: role === 'SUPER_ADMIN' ? SUPER_ID : ADMIN_ID, sessionId: 'active-session', role: 'ADMIN', adminRole: role, adminMfaMethod: 'totp' }) : null;
  return { app, token, versions, audits, settings, prisma };
}

afterEach(async () => Promise.all(apps.splice(0).map((app) => app.close())));

describe('versioned security policy routes', () => {
  it('requires authentication and restricts policy preview to SUPER_ADMIN', async () => {
    const anon = await makeApp(null);
    expect((await anon.app.inject({ method: 'GET', url: '/admin/security/policies/' })).statusCode).toBe(401);
    const admin = await makeApp('ADMIN');
    expect((await admin.app.inject({ method: 'POST', url: '/admin/security/policies/preview', headers: { authorization: `Bearer ${admin.token}` }, payload: { config: { adaptiveRateLimitEnabled: false } } })).statusCode).toBe(403);
  });

  it('previews without writes and rejects fields outside the allowlist', async () => {
    const { app, token, prisma } = await makeApp('SUPER_ADMIN');
    const headers = { authorization: `Bearer ${token}` };
    const preview = await app.inject({ method: 'POST', url: '/admin/security/policies/preview', headers, payload: { config: { adaptiveRateLimitEnabled: false } } });
    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toMatchObject({ changes: [{ field: 'adaptiveRateLimitEnabled', from: true, to: false }], writesPerformed: false });
    expect(prisma.siteSettings.upsert).not.toHaveBeenCalled();
    expect((await app.inject({ method: 'POST', url: '/admin/security/policies/preview', headers, payload: { config: { adaptiveRateLimitEnabled: false, allowPrivateRoutes: true } } })).statusCode).toBe(400);
    const crawlerPreview = await app.inject({ method: 'POST', url: '/admin/security/policies/preview', headers, payload: { config: { adaptiveRateLimitEnabled: true, publicCrawlerDiscoveryEnabled: false } } });
    expect(crawlerPreview.statusCode).toBe(200);
    expect(crawlerPreview.json()).toMatchObject({ proposed: { publicCrawlerDiscoveryEnabled: false }, changes: [{ field: 'publicCrawlerDiscoveryEnabled', from: true, to: false }], writesPerformed: false });
    expect((await app.inject({ method: 'POST', url: '/admin/security/policies/preview', headers, payload: { config: { adaptiveRateLimitEnabled: true, publicCrawlerDiscoveryEnabled: false, allowGPTBot: true } } })).statusCode).toBe(400);
  });

  it('applies search-crawler access changes with revision, history, and audit while preserving the training-bot boundary', async () => {
    const { app, token, versions, audits } = await makeApp('SUPER_ADMIN');
    const response = await app.inject({ method: 'PATCH', url: '/admin/security/policies/', headers: { authorization: `Bearer ${token}` }, payload: { expectedRevision: 1, config: { adaptiveRateLimitEnabled: true, publicCrawlerDiscoveryEnabled: false }, reason: 'Temporarily pause public search crawlers' } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ revision: 2, config: { adaptiveRateLimitEnabled: true, publicCrawlerDiscoveryEnabled: false } });
    expect(versions[1]).toMatchObject({ revision: 2, publicCrawlerDiscoveryEnabled: false, action: 'APPLIED', actorId: SUPER_ID });
    expect(audits[0].meta).toMatchObject({ publicCrawlerDiscoveryEnabled: false });
  });

  it('applies with CAS and writes synchronized runtime setting, immutable version and audit', async () => {
    const { app, token, versions, audits, settings } = await makeApp('SUPER_ADMIN');
    const response = await app.inject({ method: 'PATCH', url: '/admin/security/policies/', headers: { authorization: `Bearer ${token}` }, payload: { expectedRevision: 1, config: { adaptiveRateLimitEnabled: false }, reason: 'Reduce automated abuse exposure' } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ revision: 2, config: { adaptiveRateLimitEnabled: false } });
    expect(versions).toHaveLength(2); expect(versions[1]).toMatchObject({ revision: 2, action: 'APPLIED', actorId: SUPER_ID });
    expect(audits).toHaveLength(1); expect(settings).toEqual([{ adaptiveRateLimitEnabled: false, updatedById: SUPER_ID }]);
  });

  it('rejects stale revisions without mutating state or history', async () => {
    const { app, token, versions, audits, prisma } = await makeApp('SUPER_ADMIN', 2);
    const response = await app.inject({ method: 'PATCH', url: '/admin/security/policies/', headers: { authorization: `Bearer ${token}` }, payload: { expectedRevision: 1, config: { adaptiveRateLimitEnabled: false }, reason: 'Reduce automated abuse exposure' } });
    expect(response.statusCode).toBe(409); expect(versions).toHaveLength(1); expect(audits).toHaveLength(0); expect(prisma.siteSettings.upsert).not.toHaveBeenCalled();
  });

  it('restores an earlier snapshot as a new revision and preserves both history entries', async () => {
    const { app, token, versions, audits } = await makeApp('SUPER_ADMIN');
    const headers = { authorization: `Bearer ${token}` };
    await app.inject({ method: 'PATCH', url: '/admin/security/policies/', headers, payload: { expectedRevision: 1, config: { adaptiveRateLimitEnabled: false }, reason: 'Reduce automated abuse exposure' } });
    const restored = await app.inject({ method: 'POST', url: '/admin/security/policies/versions/1/restore', headers, payload: { expectedRevision: 2, reason: 'Restore reviewed prior setting' } });
    expect(restored.statusCode).toBe(200); expect(restored.json()).toMatchObject({ revision: 3, config: { adaptiveRateLimitEnabled: true } });
    expect(versions.map((v) => [v.revision, v.action, v.sourceRevision])).toEqual([[1, 'INITIAL', null], [2, 'APPLIED', null], [3, 'RESTORED', 1]]);
    expect(audits).toHaveLength(2);
  });
});
