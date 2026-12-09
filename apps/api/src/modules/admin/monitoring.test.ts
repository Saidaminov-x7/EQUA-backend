import Fastify from 'fastify';
import { fastifyJwt } from '@fastify/jwt';
import fastifyUnderPressure from '@fastify/under-pressure';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { monitoringAdminModule } from './monitoring';

const apps: ReturnType<typeof Fastify>[] = [];
const userId = '00000000-0000-4000-8000-000000000001';
const sessionId = '00000000-0000-4000-8000-000000000002';

async function makeApp(role: 'ADMIN' | 'SUPPORT' | null) {
  const app = Fastify();
  apps.push(app);
  await app.register(fastifyJwt, { secret: 'monitoring-test-jwt-secret-at-least-32' });
  await app.register(fastifyUnderPressure);
  app.decorate('prisma', {
    authSession: { findFirst: vi.fn(async () => ({ id: sessionId })) },
    user: { findUnique: vi.fn(async () => role ? {
      id: userId,
      role: 'USER',
      adminRole: role,
      isBlocked: false,
      isDeleted: false, adminTotpEnabled: true,
    } : null) },
  } as never);
  await app.register(monitoringAdminModule, { prefix: '/admin' });
  await app.ready();
  return { app, token: role ? app.jwt.sign({ userId, sessionId, role: 'USER', adminRole: role, adminMfaMethod: 'totp' }) : null };
}

afterEach(async () => Promise.all(apps.splice(0).map((app) => app.close())));

describe('admin monitoring metrics', () => {
  it('denies anonymous access and serves instance-scoped data to admins', async () => {
    const anonymous = await makeApp(null);
    const denied = await anonymous.app.inject({ method: 'GET', url: '/admin/monitoring/metrics' });
    expect(denied.statusCode).toBe(401);

    const admin = await makeApp('ADMIN');
    const response = await admin.app.inject({
      method: 'GET',
      url: '/admin/monitoring/metrics',
      headers: { authorization: `Bearer ${admin.token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      service: 'backend',
      scope: 'instance-local',
      window: 'since-process-start',
      sentry: expect.stringMatching(/^(configured|not_configured)$/),
    });
  });

  it('denies support role even with a valid backend session', async () => {
    const support = await makeApp('SUPPORT');
    const response = await support.app.inject({
      method: 'GET',
      url: '/admin/monitoring/metrics',
      headers: { authorization: `Bearer ${support.token}` },
    });
    expect(response.statusCode).toBe(403);
  });
});
