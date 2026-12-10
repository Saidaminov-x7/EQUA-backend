import type { FastifyReply, FastifyRequest } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { exportUserDataHandler } from './export';

describe('user data export', () => {
  it('includes only the authenticated user’s recurring schedule blocks', async () => {
    const scheduleBlocks = [{ id: 'block-a', userId: 'user-a', title: 'Focus', dayOfWeek: 1, startTime: '09:00', endTime: '10:00' }];
    const findMany = vi.fn(async () => []);
    const scheduleFindMany = vi.fn(async () => scheduleBlocks);
    const prisma = {
      user: { findUnique: vi.fn(async () => ({ id: 'user-a', name: 'Alex' })) },
      goal: { findMany }, task: { findMany }, project: { findMany }, habit: { findMany }, idea: { findMany },
      note: { findMany }, calendarEvent: { findMany }, scheduleBlock: { findMany: scheduleFindMany },
      timeEntry: { findMany }, userActivityLog: { findMany },
    };
    const request = { user: { userId: 'user-a' }, server: { prisma } } as unknown as FastifyRequest;
    const reply = { header: vi.fn(), send: vi.fn((payload) => payload), status: vi.fn() } as unknown as FastifyReply;

    const payload = await exportUserDataHandler(request, reply) as { scheduleBlocks: typeof scheduleBlocks };

    expect(scheduleFindMany).toHaveBeenCalledWith({ where: { userId: 'user-a' } });
    expect(payload.scheduleBlocks).toEqual(scheduleBlocks);
  });
});
