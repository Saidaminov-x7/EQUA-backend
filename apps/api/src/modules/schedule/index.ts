import { z } from 'zod';
import { privateCrudModule } from '../private-crud';

const timeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Expected a 24-hour time in HH:mm format');

export const scheduleBlockCreateSchema = z.object({
  title: z.string().trim().min(1).max(160),
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: timeSchema,
  endTime: timeSchema,
  category: z.string().trim().max(80).nullable().optional(),
  color: z.string().regex(/^#[\da-fA-F]{6}$/, 'Expected a six-digit hex color').nullable().optional(),
}).strict().refine(({ startTime, endTime }) => endTime > startTime, {
  message: 'End time must be after start time',
  path: ['endTime'],
});

export const scheduleBlockUpdateSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  dayOfWeek: z.number().int().min(0).max(6).optional(),
  startTime: timeSchema.optional(),
  endTime: timeSchema.optional(),
  category: z.string().trim().max(80).nullable().optional(),
  color: z.string().regex(/^#[\da-fA-F]{6}$/, 'Expected a six-digit hex color').nullable().optional(),
}).strict();

export const scheduleModule = privateCrudModule(
  scheduleBlockCreateSchema,
  scheduleBlockUpdateSchema,
  {
    list: (server, userId) => server.prisma.scheduleBlock.findMany({
      where: { userId },
      orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
    }),
    get: (server, userId, id) => server.prisma.scheduleBlock.findFirst({ where: { id, userId } }),
    create: (server, userId, data) => server.prisma.scheduleBlock.create({ data: { ...data, userId } }),
    update: async (server, userId, id, data) => {
      const existing = await server.prisma.scheduleBlock.findFirst({ where: { id, userId } });
      if (!existing) return null;
      const startTime = data.startTime ?? existing.startTime;
      const endTime = data.endTime ?? existing.endTime;
      if (endTime <= startTime) throw Object.assign(new Error('End time must be after start time'), { statusCode: 400 });
      const update = await server.prisma.scheduleBlock.updateMany({
        where: { id, userId, startTime: existing.startTime, endTime: existing.endTime },
        data,
      });
      if (!update.count) {
        const stillOwned = await server.prisma.scheduleBlock.findFirst({ where: { id, userId }, select: { id: true } });
        if (!stillOwned) return null;
        throw Object.assign(new Error('Schedule block changed during this update. Reload and try again.'), { statusCode: 409 });
      }
      return server.prisma.scheduleBlock.findFirst({ where: { id, userId } });
    },
    delete: async (server, userId, id) => Boolean((await server.prisma.scheduleBlock.deleteMany({ where: { id, userId } })).count),
  },
);
