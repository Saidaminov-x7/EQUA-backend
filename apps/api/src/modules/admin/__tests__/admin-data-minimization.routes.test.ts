import Fastify from 'fastify';
import { fastifyJwt } from '@fastify/jwt';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminModule } from '../index';

vi.hoisted(() => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL ??= 'postgresql://equa_test:equa_test@127.0.0.1:5432/equa_test';
  process.env.REDIS_URL ??= 'redis://127.0.0.1:6379';
  process.env.JWT_SECRET ??= 'test-admin-data-minimization-access-secret';
  process.env.REFRESH_SECRET ??= 'test-admin-data-minimization-refresh-secret';
});

const JWT_SECRET = process.env.JWT_SECRET || 'test-admin-data-minimization-access-secret';
const apps: ReturnType<typeof Fastify>[] = [];

async function makeApp() {
  const app = Fastify();
  apps.push(app);
  await app.register(fastifyJwt, { secret: JWT_SECRET });

  const user = {
    id: 'restored-user',
    role: 'USER',
    adminRole: null,
    isBlocked: false,
    isDeleted: false, adminTotpEnabled: true,
    name: 'Restored User',
    email: 'restored@example.test',
    phone: '+998901234567',
    passwordHash: '$argon2id$private-hash',
    refreshTokenHash: 'private-refresh-hash',
    twoFactorSecret: 'private-totp-secret',
    adminTotpSecret: 'private-admin-totp-secret',
    adminTotpLastCounter: null,
    deletedAt: null,
    verified: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
  const userFindUnique = vi.fn(async ({ where }: { where: { id: string } }) => (
    where.id === 'admin-user'
      ? { id: 'admin-user', role: 'ADMIN', adminRole: 'SUPER_ADMIN', isBlocked: false, isDeleted: false, adminTotpEnabled: true }
      : null
  ));
  const userUpdate = vi.fn(async ({ select }: { select: Record<string, boolean> }) => (
    Object.fromEntries(Object.keys(select).map((field) => [field, user[field as keyof typeof user]]))
  ));
  app.decorate('prisma', {
    user: { findUnique: userFindUnique, update: userUpdate },
    siteSettings: { upsert: vi.fn() },
    authSession: { findFirst: vi.fn(async () => ({ id: 'test-session' })) },
  } as never);
  await app.register(adminModule, { prefix: '/admin' });
  await app.ready();

  const token = app.jwt.sign({
    userId: 'admin-user',
    role: 'ADMIN',
    adminRole: 'SUPER_ADMIN',
    sessionId: 'test-session', adminMfaMethod: 'totp' });
  return { app, token, userUpdate };
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('admin data minimization', () => {
  it('returns only a safe user summary after restore', async () => {
    const { app, token, userUpdate } = await makeApp();

    const response = await app.inject({
      method: 'POST',
      url: '/admin/users/restored-user/restore',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      success: true,
      user: {
        id: 'restored-user',
        name: 'Restored User',
        role: 'USER',
        isDeleted: false,
      },
    });
    expect(response.body).not.toContain('argon2id');
    expect(response.body).not.toContain('private-refresh-hash');
    expect(response.body).not.toContain('private-totp-secret');
    expect(userUpdate).toHaveBeenCalledWith(expect.objectContaining({
      select: { id: true, name: true, role: true, isDeleted: true },
    }));
  });

  it('rejects adaptive rate-limit changes through generic site settings', async () => {
    const { app } = await makeApp();
    const response = await app.inject({
      method: 'PATCH',
      url: '/admin/site-settings',
      headers: { authorization: `Bearer ${app.jwt.sign({ userId: 'admin-user', role: 'ADMIN', adminRole: 'SUPER_ADMIN', sessionId: 'test-session', adminMfaMethod: 'totp' })}` },
      payload: { adaptiveRateLimitEnabled: false },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toContain('/admin/security/policies');
  });

});
