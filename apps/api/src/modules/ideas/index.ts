import { z } from 'zod';
import { privateCrudModule } from '../private-crud';

const createSchema = z.object({ title: z.string().trim().min(1).max(200), content: z.string().max(50000) }).strict();
const updateSchema = createSchema.partial();

export const ideasModule = privateCrudModule(createSchema, updateSchema, {
  list: (server, userId) => server.prisma.idea.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' } }),
  get: (server, userId, id) => server.prisma.idea.findFirst({ where: { id, userId } }),
  create: (server, userId, data) => server.prisma.idea.create({ data: { ...data, userId } }),
  update: async (server, userId, id, data) => {
    const result = await server.prisma.idea.updateMany({ where: { id, userId }, data });
    return result.count ? server.prisma.idea.findFirst({ where: { id, userId } }) : null;
  },
  delete: async (server, userId, id) => Boolean((await server.prisma.idea.deleteMany({ where: { id, userId } })).count),
});
