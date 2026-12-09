import { z } from 'zod';
import { privateCrudModule } from '../private-crud';

const createSchema = z.object({
  title: z.string().trim().min(1).max(200),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
  description: z.string().max(10000).nullable().optional(),
}).strict().refine(({ startsAt, endsAt }) => endsAt > startsAt, { message: 'Event end must be after its start' });
const updateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  startsAt: z.coerce.date().optional(),
  endsAt: z.coerce.date().optional(),
  description: z.string().max(10000).nullable().optional(),
}).strict();

export const calendarModule = privateCrudModule(createSchema, updateSchema, {
  list: (server, userId) => server.prisma.calendarEvent.findMany({ where: { userId }, orderBy: { startsAt: 'asc' } }),
  get: (server, userId, id) => server.prisma.calendarEvent.findFirst({ where: { id, userId } }),
  create: (server, userId, data) => server.prisma.calendarEvent.create({ data: { ...data, userId } }),
  update: async (server, userId, id, data) => {
    const existing = await server.prisma.calendarEvent.findFirst({ where: { id, userId }, select: { startsAt: true, endsAt: true } });
    if (!existing) return null;
    const startsAt = data.startsAt ?? existing.startsAt;
    const endsAt = data.endsAt ?? existing.endsAt;
    if (endsAt <= startsAt) throw Object.assign(new Error('Event end must be after its start'), { statusCode: 400 });
    await server.prisma.calendarEvent.updateMany({ where: { id, userId }, data });
    return server.prisma.calendarEvent.findFirst({ where: { id, userId } });
  },
  delete: async (server, userId, id) => Boolean((await server.prisma.calendarEvent.deleteMany({ where: { id, userId } })).count),
});
