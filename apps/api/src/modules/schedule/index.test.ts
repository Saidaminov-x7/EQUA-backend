import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { scheduleBlockCreateSchema, scheduleModule } from './index';

vi.mock('../../lib/authMiddleware', () => ({
  authMiddleware: async (request: { user: unknown }) => { request.user = { userId: 'user-a', role: 'USER' }; },
}));

const apps: ReturnType<typeof Fastify>[] = [];

async function makeApp(prisma: Record<string, unknown>) {
  const app = Fastify();
  apps.push(app);
  app.decorate('prisma', { scheduleBlock: prisma } as never);
  await app.register(scheduleModule, { prefix: '/schedule' });
  await app.ready();
  return app;
}

afterEach(async () => Promise.all(apps.splice(0).map((app) => app.close())));

describe('schedule block validation', () => {
  const valid = { title: 'Focus', dayOfWeek: 1, startTime: '09:00', endTime: '10:30' };

  it('accepts recurring blocks with day numbers 0 through 6 and wall-clock times', () => {
    expect(scheduleBlockCreateSchema.safeParse(valid).success).toBe(true);
    expect(scheduleBlockCreateSchema.safeParse({ ...valid, dayOfWeek: 6 }).success).toBe(true);
  });

  it.each([
    { dayOfWeek: 7 },
    { startTime: '9:00' },
    { endTime: '09:00' },
    { endTime: '11:60' },
    { userId: 'other-user' },
  ])('rejects invalid or client-controlled fields %#', (override) => {
    expect(scheduleBlockCreateSchema.safeParse({ ...valid, ...override }).success).toBe(false);
  });

});

describe('schedule API ownership', () => {
  it('lists only the authenticated user\'s blocks and ignores client ownership on create', async () => {
    const findMany = vi.fn(async () => []);
    const create = vi.fn(async ({ data }) => ({ id: 'block-1', ...data }));
    const app = await makeApp({ findMany, create });

    const list = await app.inject({ method: 'GET', url: '/schedule' });
    expect(list.statusCode).toBe(200);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'user-a' } }));

    const response = await app.inject({
      method: 'POST', url: '/schedule',
      payload: { title: 'Focus', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', userId: 'user-b' },
    });
    expect(response.statusCode).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });

  it('prevents updates and deletes when a block is not owned by the authenticated user', async () => {
    const findFirst = vi.fn(async () => null);
    const updateMany = vi.fn(async () => ({ count: 0 }));
    const deleteMany = vi.fn(async () => ({ count: 0 }));
    const app = await makeApp({ findFirst, updateMany, deleteMany });

    const update = await app.inject({ method: 'PATCH', url: '/schedule/block-from-user-b', payload: { title: 'Changed' } });
    expect(update.statusCode).toBe(404);
    expect(findFirst).toHaveBeenCalledWith({ where: { id: 'block-from-user-b', userId: 'user-a' } });

    const deletion = await app.inject({ method: 'DELETE', url: '/schedule/block-from-user-b' });
    expect(deletion.statusCode).toBe(404);
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: 'block-from-user-b', userId: 'user-a' } });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('rejects a partial update that would make the stored time range invalid', async () => {
    const findFirst = vi.fn(async () => ({ startTime: '09:00', endTime: '11:00' }));
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const app = await makeApp({ findFirst, updateMany });
    const response = await app.inject({ method: 'PATCH', url: '/schedule/block-1', payload: { startTime: '12:00' } });
    expect(response.statusCode).toBe(400);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('rejects a stale update after another request changes the time range', async () => {
    const findFirst = vi.fn()
      .mockResolvedValueOnce({ id: 'block-1', startTime: '09:00', endTime: '11:00' })
      .mockResolvedValueOnce({ id: 'block-1' });
    const updateMany = vi.fn(async () => ({ count: 0 }));
    const app = await makeApp({ findFirst, updateMany });

    const response = await app.inject({ method: 'PATCH', url: '/schedule/block-1', payload: { startTime: '10:30' } });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ message: 'Schedule block changed during this update. Reload and try again.' });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'block-1', userId: 'user-a', startTime: '09:00', endTime: '11:00' },
      data: { startTime: '10:30' },
    });
  });
});
