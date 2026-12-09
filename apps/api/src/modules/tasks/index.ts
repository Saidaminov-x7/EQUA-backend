import { TaskPriority, TaskStatus } from '@prisma/client';
import { z } from 'zod';
import { privateCrudModule } from '../private-crud';

const createSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10000).nullable().optional(),
  status: z.nativeEnum(TaskStatus).optional(),
  priority: z.nativeEnum(TaskPriority).optional(),
  dueDate: z.coerce.date().nullable().optional(),
  completedAt: z.coerce.date().nullable().optional(),
  goalId: z.string().uuid().nullable().optional(),
  projectId: z.string().uuid().nullable().optional(),
}).strict();
const updateSchema = createSchema.partial();

async function validateParents(server: import('fastify').FastifyInstance, userId: string, data: { goalId?: string | null; projectId?: string | null }) {
  if (data.goalId && !await server.prisma.goal.findFirst({ where: { id: data.goalId, userId }, select: { id: true } })) {
    throw Object.assign(new Error('Goal not found'), { statusCode: 404 });
  }
  if (data.projectId && !await server.prisma.project.findFirst({ where: { id: data.projectId, userId }, select: { id: true } })) {
    throw Object.assign(new Error('Project not found'), { statusCode: 404 });
  }
}

export const tasksModule = privateCrudModule(
  createSchema,
  updateSchema,
  {
    list: (server, userId) => server.prisma.task.findMany({ where: { userId }, orderBy: [{ dueDate: 'asc' }, { updatedAt: 'desc' }] }),
    get: (server, userId, id) => server.prisma.task.findFirst({ where: { id, userId } }),
    create: async (server, userId, data) => {
      await validateParents(server, userId, data);
      return server.prisma.task.create({ data: { ...data, userId } });
    },
    update: async (server, userId, id, data) => {
      await validateParents(server, userId, data);
      const patch = { ...data };
      if (patch.status === TaskStatus.DONE && patch.completedAt === undefined) patch.completedAt = new Date();
      if (patch.status && patch.status !== TaskStatus.DONE && patch.completedAt === undefined) patch.completedAt = null;
      const result = await server.prisma.task.updateMany({ where: { id, userId }, data: patch });
      return result.count ? server.prisma.task.findFirst({ where: { id, userId } }) : null;
    },
    delete: async (server, userId, id) => Boolean((await server.prisma.task.deleteMany({ where: { id, userId } })).count),
  },
);

