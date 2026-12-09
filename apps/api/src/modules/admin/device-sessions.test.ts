import Fastify from 'fastify';
import { fastifyJwt } from '@fastify/jwt';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminDeviceSessionsModule } from './device-sessions';

const apps: ReturnType<typeof Fastify>[] = [];
const activeSessionId = 'actor-session';
const now = new Date('2026-11-21T00:00:00.000Z');
const rows = [
  {
    id: activeSessionId,
    userId: 'super-admin-1',
    userAgent: 'Chrome on Windows',
    ipAddress: '192.0.2.10',
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date('2026-11-28T00:00:00.000Z'),
    refreshTokenHash: 'must-not-leak',
    user: { id: 'super-admin-1', name: 'Admin One', email: 'one@example.test', role: 'ADMIN', adminRole: 'SUPER_ADMIN' },
  },
  {
    id: 'other-admin-session',
    userId: 'super-admin-2',
    userAgent: 'Safari on iPhone',
    ipAddress: '192.0.2.20',
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date('2026-11-28T00:00:00.000Z'),
    user: { id: 'super-admin-2', name: 'Admin Two', email: 'two@example.test', role: 'ADMIN', adminRole: 'SUPER_ADMIN' },
  },
];

async function makeApp(adminRole: 'SUPER_ADMIN' | 'ADMIN' = 'SUPER_ADMIN', userId = 'super-admin-1') {
  const app = Fastify();
  apps.push(app);
  await app.register(fastifyJwt, {
    secret: globalThis.crypto.randomUUID().replaceAll('-', '').repeat(2),
  });
  const findMany = vi.fn(async ({ where }: { where: { userId: string } }) => rows.filter((row) => row.userId === where.userId));
  const updateMany = vi.fn(async ({ where }: { where: { id: string; userId: string } }) => ({
    count: rows.some((row) => row.id === where.id && row.userId === where.userId) ? 1 : 0,
  }));
  app.decorate('prisma', {
    authSession: {
      findFirst: vi.fn(async () => ({ id: activeSessionId })),
      findMany,
      updateMany,
    },
    user: {
      findUnique: vi.fn(async () => ({
        id: userId, role: 'ADMIN', adminRole, isBlocked: false, isDeleted: false, adminTotpEnabled: true,
      })),
    },
  } as never);
  await app.register(adminDeviceSessionsModule, { prefix: '/admin' });
  await app.ready();
  const token = app.jwt.sign({
    userId, role: 'ADMIN', adminRole, sessionId: userId === 'super-admin-1' ? activeSessionId : 'other-admin-session', adminMfaMethod: 'totp' });
  return { app, token, findMany, updateMany };
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('super-admin device sessions', () => {
  it('lists only the authenticated super-admin devices without exposing refresh token hashes', async () => {
    const { app, token, findMany } = await makeApp('SUPER_ADMIN', 'super-admin-2');
    const response = await app.inject({
      method: 'GET', url: '/admin/device-sessions',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toHaveLength(1);
    expect(response.json()[0]).toMatchObject({ current: true, user: { email: 'two@example.test' } });
    expect(response.json()[0]).not.toHaveProperty('refreshTokenHash');
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        userId: 'super-admin-2',
        revokedAt: null,
      }),
      select: expect.objectContaining({ userId: true, user: expect.any(Object) }),
    }));
  });

  it('does not allow ordinary admins to inspect all admin devices', async () => {
    const { app, token, findMany } = await makeApp('ADMIN');
    const response = await app.inject({
      method: 'GET', url: '/admin/device-sessions',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(403);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('does not allow a super-admin to revoke another admin session', async () => {
    const { app, token, updateMany } = await makeApp();
    const response = await app.inject({
      method: 'DELETE', url: '/admin/device-sessions/other-admin-session',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(404);
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: 'other-admin-session',
        userId: 'super-admin-1',
        revokedAt: null,
      }),
      data: { revokedAt: expect.any(Date) },
    }));
  });

  it('allows a super-admin to revoke their own session', async () => {
    const { app, token } = await makeApp();
    const response = await app.inject({
      method: 'DELETE', url: `/admin/device-sessions/${activeSessionId}`,
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true, current: true });
  });
});
