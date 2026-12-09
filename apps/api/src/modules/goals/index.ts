import { GoalStatus } from '@prisma/client';
import { z } from 'zod';
import { privateCrudModule } from '../private-crud';

const createSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().max(10000).nullable().optional(),
  status: z.nativeEnum(GoalStatus).optional(),
  targetDate: z.coerce.date().nullable().optional(),
  progress: z.number().int().min(0).max(100).optional(),
}).strict();
const updateSchema = createSchema.partial();

export const goalsModule = privateCrudModule(
  createSchema,
  updateSchema,
  {
    list: (server, userId) => server.prisma.goal.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' } }),
    get: (server, userId, id) => server.prisma.goal.findFirst({ where: { id, userId } }),
    create: (server, userId, data) => server.prisma.goal.create({ data: { ...data, userId } }),
    update: async (server, userId, id, data) => {
      const result = await server.prisma.goal.updateMany({ where: { id, userId }, data });
      return result.count ? server.prisma.goal.findFirst({ where: { id, userId } }) : null;
    },
    delete: async (server, userId, id) => Boolean((await server.prisma.goal.deleteMany({ where: { id, userId } })).count),
  },
);

