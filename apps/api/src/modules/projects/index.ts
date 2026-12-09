import { ProjectStatus } from '@prisma/client';
import { z } from 'zod';
import { privateCrudModule } from '../private-crud';

const createSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().max(10000).nullable().optional(),
  status: z.nativeEnum(ProjectStatus).optional(),
}).strict();
const updateSchema = createSchema.partial();

export const projectsModule = privateCrudModule(
  createSchema,
  updateSchema,
  {
    list: (server, userId) => server.prisma.project.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' } }),
    get: (server, userId, id) => server.prisma.project.findFirst({ where: { id, userId } }),
    create: (server, userId, data) => server.prisma.project.create({ data: { ...data, userId } }),
    update: async (server, userId, id, data) => {
      const result = await server.prisma.project.updateMany({ where: { id, userId }, data });
      return result.count ? server.prisma.project.findFirst({ where: { id, userId } }) : null;
    },
    delete: async (server, userId, id) => Boolean((await server.prisma.project.deleteMany({ where: { id, userId } })).count),
  },
);

