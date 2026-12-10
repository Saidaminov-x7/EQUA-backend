import type { FastifyReply, FastifyRequest } from 'fastify';

export async function exportUserDataHandler(request: FastifyRequest, reply: FastifyReply) {
  const userId = request.user?.userId;
  if (!userId) return reply.status(401).send({ message: 'Unauthorized' });
  const prisma = request.server.prisma;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: {
    id: true, email: true, phone: true, telegramId: true, name: true, avatar: true, role: true, adminRole: true,
    createdAt: true, updatedAt: true, isBlocked: true, verified: true,
  } });
  if (!user) return reply.status(404).send({ message: 'User not found' });
  const [goals, tasks, projects, habits, ideas, notes, calendarEvents, scheduleBlocks, timeEntries, activity] = await Promise.all([
    prisma.goal.findMany({ where: { userId } }),
    prisma.task.findMany({ where: { userId } }),
    prisma.project.findMany({ where: { userId } }),
    prisma.habit.findMany({ where: { userId }, include: { checkIns: true } }),
    prisma.idea.findMany({ where: { userId } }),
    prisma.note.findMany({ where: { userId } }),
    prisma.calendarEvent.findMany({ where: { userId } }),
    prisma.scheduleBlock.findMany({ where: { userId } }),
    prisma.timeEntry.findMany({ where: { userId } }),
    prisma.userActivityLog.findMany({ where: { userId }, take: 500, orderBy: { createdAt: 'desc' } }),
  ]);
  reply.header('Content-Type', 'application/json; charset=utf-8');
  reply.header('Content-Disposition', `attachment; filename="equa-data-export-${userId}.json"`);
  return reply.send({ metadata: { exportDate: new Date().toISOString(), platform: 'EQUA', version: '1.0.0' }, user, goals, tasks, projects, habits, ideas, notes, calendarEvents, scheduleBlocks, timeEntries, activity });
}
