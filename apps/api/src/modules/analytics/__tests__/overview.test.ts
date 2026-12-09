import Fastify from 'fastify';
import { fastifyJwt } from '@fastify/jwt';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyticsModule } from '../index';

const apps: ReturnType<typeof Fastify>[] = [];
const secret = 'equa-analytics-test-secret-32-chars';

async function makeApp() {
  const app = Fastify();
  apps.push(app);
  await app.register(fastifyJwt, { secret });
  const now = new Date();
  const prisma = {
    authSession: { findFirst: vi.fn(async () => ({ id: 'session-1' })) },
    goal: { count: vi.fn(async () => 3) },
    task: { count: vi.fn(async () => 7) },
    habit: { count: vi.fn(async () => 2) },
    calendarEvent: { findMany: vi.fn(async () => [{ id: 'reminder-1', title: 'Focus block', startsAt: new Date(now.getTime() + 3600000), endsAt: new Date(now.getTime() + 7200000), description: null }]) },
    timeEntry: { findMany: vi.fn().mockResolvedValueOnce([{ startedAt: new Date(now.getTime() - 1800000), endedAt: now, durationSec: 1800, category: 'WORK' }, { startedAt: new Date(now.getTime() - 3600000), endedAt: new Date(now.getTime() - 1800000), durationSec: 1800, category: 'LIFE' }]).mockResolvedValueOnce([]) },
  };
  app.decorate('prisma', prisma as never);
  await app.register(analyticsModule, { prefix: '/analytics' });
  await app.ready();
  return { app, prisma };
}

afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); });

describe('personal analytics overview', () => {
  it('requires an active authenticated session', async () => {
    const { app } = await makeApp();
    const response = await app.inject({ method: 'GET', url: '/analytics/overview' });
    expect(response.statusCode).toBe(401);
  });

  it('returns goal, task, habit, focus, balance, and reminder data for the signed-in user', async () => {
    const { app, prisma } = await makeApp();
    const token = app.jwt.sign({ userId: 'user-42', role: 'USER', sessionId: 'session-1' });
    const response = await app.inject({ method: 'GET', url: '/analytics/overview', headers: { authorization: `Bearer ${token}` } });
    const data = response.json();
    expect(response.statusCode).toBe(200);
    expect(data.metrics).toMatchObject({ activeGoals: 3, openTasks: 7, activeHabits: 2 });
    expect(data.productivity.totalFocusSeconds).toBe(3600);
    expect(data.productivity.dailyFocus).toHaveLength(7);
    expect(data.balance).toMatchObject({ workSeconds: 1800, lifeSeconds: 1800, totalSeconds: 3600 });
    expect(data.reminders[0].title).toBe('Focus block');
    expect(prisma.task.count).toHaveBeenCalledWith({ where: { userId: 'user-42', status: { in: ['TODO', 'IN_PROGRESS'] } } });
  });
});
