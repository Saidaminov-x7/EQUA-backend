import type { FastifyPluginAsync } from 'fastify';
import { authMiddleware } from '../../lib/authMiddleware';

const DAY_MS = 24 * 60 * 60 * 1000;

export const analyticsModule: FastifyPluginAsync = async (server) => {
  server.get('/overview', { preHandler: [authMiddleware] }, async (request) => {
    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const weekStart = new Date(today.getTime() - 6 * DAY_MS);
    const lastWeekStart = new Date(weekStart.getTime() - 7 * DAY_MS);
    const userId = request.user.userId;
    const [activeGoals, openTasks, activeHabits, events, entries, focusEntries] = await Promise.all([
      server.prisma.goal.count({ where: { userId, status: 'ACTIVE' } }),
      server.prisma.task.count({ where: { userId, status: { in: ['TODO', 'IN_PROGRESS'] } } }),
      server.prisma.habit.count({ where: { userId, status: 'ACTIVE' } }),
      server.prisma.calendarEvent.findMany({ where: { userId, startsAt: { gte: now } }, orderBy: { startsAt: 'asc' }, take: 5 }),
      server.prisma.timeEntry.findMany({ where: { userId, startedAt: { gte: weekStart } }, select: { startedAt: true, endedAt: true, durationSec: true, category: true } }),
      server.prisma.timeEntry.findMany({ where: { userId, startedAt: { gte: lastWeekStart, lt: weekStart } }, select: { startedAt: true, endedAt: true, durationSec: true } }),
    ]);

    const duration = (entry: { startedAt: Date; endedAt: Date | null; durationSec: number }) =>
      entry.endedAt ? entry.durationSec : Math.max(0, Math.floor((now.getTime() - entry.startedAt.getTime()) / 1000));
    const dailyFocus = Array.from({ length: 7 }, (_, offset) => {
      const date = new Date(weekStart.getTime() + offset * DAY_MS);
      const nextDate = new Date(date.getTime() + DAY_MS);
      const seconds = entries.reduce((total, entry) => total + (entry.startedAt >= date && entry.startedAt < nextDate ? duration(entry) : 0), 0);
      return { date: date.toISOString().slice(0, 10), seconds };
    });
    const totalFocusSeconds = entries.reduce((total, entry) => total + duration(entry), 0);
    const lastWeekSeconds = focusEntries.reduce((total, entry) => total + duration(entry), 0);
    const workSeconds = entries.reduce((total, entry) => total + (entry.category === 'LIFE' ? 0 : duration(entry)), 0);
    const lifeSeconds = entries.reduce((total, entry) => total + (entry.category === 'LIFE' ? duration(entry) : 0), 0);
    const weekDeltaPercent = lastWeekSeconds === 0
      ? (totalFocusSeconds > 0 ? 100 : 0)
      : Math.round(((totalFocusSeconds - lastWeekSeconds) / lastWeekSeconds) * 100);

    return {
      metrics: { activeGoals, openTasks, activeHabits, focusSecondsToday: entries.filter((entry) => entry.startedAt >= today).reduce((total, entry) => total + duration(entry), 0) },
      productivity: { totalFocusSeconds, weekDeltaPercent, dailyFocus },
      balance: { workSeconds, lifeSeconds, totalSeconds: workSeconds + lifeSeconds },
      reminders: events,
    };
  });
};
