import { z } from 'zod';
import { privateCrudModule } from '../private-crud';

const createSchema = z.object({
  title: z.string().trim().min(1).max(200),
  startedAt: z.coerce.date().optional(),
  endedAt: z.coerce.date().nullable().optional(),
  category: z.enum(['WORK', 'LIFE']).default('WORK'),
}).strict();
const updateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  startedAt: z.coerce.date().optional(),
  endedAt: z.coerce.date().nullable().optional(),
  category: z.enum(['WORK', 'LIFE']).optional(),
}).strict();

export const timeEntriesModule = privateCrudModule(createSchema, updateSchema, {
  list: (server, userId) => server.prisma.timeEntry.findMany({ where: { userId }, orderBy: { startedAt: 'desc' } }),
  get: (server, userId, id) => server.prisma.timeEntry.findFirst({ where: { id, userId } }),
  create: (server, userId, data) => {
    const startedAt = data.startedAt ?? new Date();
    const endedAt = data.endedAt ?? null;
    if (endedAt && endedAt < startedAt) throw Object.assign(new Error('End time must be after start time'), { statusCode: 400 });
    return server.prisma.timeEntry.create({ data: { ...data, startedAt, endedAt, durationSec: endedAt ? Math.floor((endedAt.getTime() - startedAt.getTime()) / 1000) : 0, userId } });
  },
  update: async (server, userId, id, data) => {
    const existing = await server.prisma.timeEntry.findFirst({ where: { id, userId }, select: { startedAt: true } });
    if (!existing) return null;
    const startedAt = data.startedAt ?? existing.startedAt;
    const endedAt = data.endedAt;
    if (endedAt && endedAt < startedAt) throw Object.assign(new Error('End time must be after start time'), { statusCode: 400 });
    const patch = { ...data, ...(endedAt !== undefined ? { durationSec: endedAt ? Math.floor((endedAt.getTime() - startedAt.getTime()) / 1000) : 0 } : {}) };
    await server.prisma.timeEntry.updateMany({ where: { id, userId }, data: patch });
    return server.prisma.timeEntry.findFirst({ where: { id, userId } });
  },
  delete: async (server, userId, id) => Boolean((await server.prisma.timeEntry.deleteMany({ where: { id, userId } })).count),
});
