import { z } from 'zod';
import { privateCrudModule } from '../private-crud';

const createSchema = z.object({ title: z.string().trim().min(1).max(200), content: z.string().max(50000) }).strict();
const updateSchema = createSchema.partial();

export const notesModule = privateCrudModule(createSchema, updateSchema, {
  list: (server, userId) => server.prisma.note.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' } }),
  get: (server, userId, id) => server.prisma.note.findFirst({ where: { id, userId } }),
  create: (server, userId, data) => server.prisma.note.create({ data: { ...data, userId } }),
  update: async (server, userId, id, data) => {
    const result = await server.prisma.note.updateMany({ where: { id, userId }, data });
    return result.count ? server.prisma.note.findFirst({ where: { id, userId } }) : null;
  },
  delete: async (server, userId, id) => Boolean((await server.prisma.note.deleteMany({ where: { id, userId } })).count),
});
