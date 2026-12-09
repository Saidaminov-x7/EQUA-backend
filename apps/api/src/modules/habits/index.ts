import { HabitCadence, HabitStatus } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { authMiddleware } from '../../lib/authMiddleware';
import { privateCrudModule } from '../private-crud';

const createSchema = z.object({
  title: z.string().trim().min(1).max(160),
  cadence: z.nativeEnum(HabitCadence).optional(),
  status: z.nativeEnum(HabitStatus).optional(),
}).strict();
const updateSchema = createSchema.partial();
const checkInSchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict();

const crud = privateCrudModule(
  createSchema,
  updateSchema,
  {
    list: (server, userId) => server.prisma.habit.findMany({ where: { userId }, include: { checkIns: { orderBy: { date: 'desc' }, take: 30 } }, orderBy: { updatedAt: 'desc' } }),
    get: (server, userId, id) => server.prisma.habit.findFirst({ where: { id, userId }, include: { checkIns: { orderBy: { date: 'desc' }, take: 30 } } }),
    create: (server, userId, data) => server.prisma.habit.create({ data: { ...data, userId } }),
    update: async (server, userId, id, data) => {
      const result = await server.prisma.habit.updateMany({ where: { id, userId }, data });
      return result.count ? server.prisma.habit.findFirst({ where: { id, userId } }) : null;
    },
    delete: async (server, userId, id) => Boolean((await server.prisma.habit.deleteMany({ where: { id, userId } })).count),
  },
);

export const habitsModule: FastifyPluginAsync = async (server) => {
  await crud(server, {});
  server.post<{ Params: { id: string } }>('/:id/check-ins', { preHandler: [authMiddleware] }, async (request, reply) => {
    const parsed = checkInSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid date', issues: parsed.error.issues });
    const habit = await server.prisma.habit.findFirst({ where: { id: request.params.id, userId: request.user.userId }, select: { id: true } });
    if (!habit) return reply.status(404).send({ message: 'Habit not found' });
    const date = new Date(`${parsed.data.date}T00:00:00.000Z`);
    const checkIn = await server.prisma.habitCheckIn.upsert({
      where: { habitId_date: { habitId: habit.id, date } },
      create: { habitId: habit.id, date },
      update: {},
    });
    return reply.status(201).send(checkIn);
  });
  server.delete<{ Params: { id: string }; Querystring: { date?: string } }>('/:id/check-ins', { preHandler: [authMiddleware] }, async (request, reply) => {
    const parsed = checkInSchema.safeParse({ date: request.query.date });
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid date', issues: parsed.error.issues });
    const habit = await server.prisma.habit.findFirst({ where: { id: request.params.id, userId: request.user.userId }, select: { id: true } });
    if (!habit) return reply.status(404).send({ message: 'Habit not found' });
    await server.prisma.habitCheckIn.deleteMany({ where: { habitId: habit.id, date: new Date(`${parsed.data.date}T00:00:00.000Z`) } });
    return reply.status(204).send();
  });
};

