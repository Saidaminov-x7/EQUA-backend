import Fastify from 'fastify';
import { fastifyJwt } from '@fastify/jwt';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { staffModule } from '../staff';

const apps: ReturnType<typeof Fastify>[] = [];

async function makeApp() {
  const app = Fastify();
  apps.push(app);
  await app.register(fastifyJwt, { secret: globalThis.crypto.randomUUID().replaceAll('-', '').repeat(2) });
  const primary = { id: 'primary', email: 'primary@example.test', role: 'ADMIN', adminRole: 'SUPER_ADMIN', isBlocked: false, isDeleted: false, adminTotpEnabled: true };
  const secondary = { id: 'secondary', email: 'secondary@example.test', role: 'ADMIN', adminRole: 'SUPER_ADMIN', isBlocked: false, isDeleted: false, adminTotpEnabled: true };
  const findUnique = vi.fn(async ({ where }: { where: { id?: string; email?: string } }) => {
    if (where.id === 'actor') return primary;
    if (where.id === secondary.id || where.email === secondary.email) return secondary;
    if (where.id === primary.id || where.email === primary.email) return primary;
    return null;
  });
  const create = vi.fn(async () => ({ id: 'created-user' }));
  const update = vi.fn(async () => ({ id: secondary.id }));
  const auditCreate = vi.fn(async () => ({}));
  app.decorate('prisma', {
    user: { findUnique, create, update },
    auditLog: { create: auditCreate },
    authSession: { findFirst: vi.fn(async () => ({ id: 'active-session' })) },
  } as never);
  await app.register(staffModule, { prefix: '/admin/staff' });
  await app.ready();
  const token = app.jwt.sign({ userId: 'actor', role: 'ADMIN', adminRole: 'SUPER_ADMIN', sessionId: 'active-session', adminMfaMethod: 'totp' });
  return { app, token, create, update };
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('server-managed super admins', () => {
  it('rejects creating a SUPER_ADMIN through the staff endpoint', async () => {
    const { app, token, create } = await makeApp();
    const response = await app.inject({
      method: 'POST',
      url: '/admin/staff',
      headers: { authorization: `Bearer ${token}` },
      payload: { email: 'new-owner@example.test', adminRole: 'SUPER_ADMIN', phone: '+998901234567', password: 'StrongPass123' },
    });

    expect(response.statusCode).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });

  it('prevents changing the second environment-managed super admin', async () => {
    const { app, token, update } = await makeApp();
    const response = await app.inject({
      method: 'PATCH',
      url: '/admin/staff/secondary',
      headers: { authorization: `Bearer ${token}` },
      payload: { adminRole: 'SUPPORT' },
    });

    expect(response.statusCode).toBe(403);
    expect(update).not.toHaveBeenCalled();
  });

  it('prevents assigning an ordinary role to an existing super admin through POST', async () => {
    const { app, token, update } = await makeApp();
    const response = await app.inject({
      method: 'POST',
      url: '/admin/staff',
      headers: { authorization: `Bearer ${token}` },
      payload: { email: 'secondary@example.test', adminRole: 'SUPPORT' },
    });

    expect(response.statusCode).toBe(403);
    expect(update).not.toHaveBeenCalled();
  });

  it('prevents revoking the second environment-managed super admin', async () => {
    const { app, token, update } = await makeApp();
    const response = await app.inject({
      method: 'DELETE',
      url: '/admin/staff/secondary',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(403);
    expect(update).not.toHaveBeenCalled();
  });
});
