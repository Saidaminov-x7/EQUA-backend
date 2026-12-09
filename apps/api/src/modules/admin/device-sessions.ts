import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AdminRole } from '@prisma/client';
import { requireAdminRole } from '../../lib/adminMiddleware';

export const adminDeviceSessionsModule: FastifyPluginAsync = async (server) => {
  const superAdminOnly = [requireAdminRole(AdminRole.SUPER_ADMIN)];

  server.get('/device-sessions', { preHandler: superAdminOnly }, async (request: FastifyRequest, reply) => {
    const now = new Date();
    const sessions = await request.server.prisma.authSession.findMany({
      where: {
        userId: request.user.userId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { lastSeenAt: 'desc' },
      select: {
        id: true,
        userId: true,
        userAgent: true,
        ipAddress: true,
        createdAt: true,
        lastSeenAt: true,
        expiresAt: true,
        user: { select: { id: true, name: true, email: true, role: true, adminRole: true } },
      },
    });

    return reply.send(sessions.map((session) => ({
      id: session.id,
      userId: session.userId,
      userAgent: session.userAgent,
      ipAddress: session.ipAddress,
      createdAt: session.createdAt,
      lastSeenAt: session.lastSeenAt,
      expiresAt: session.expiresAt,
      user: session.user,
      current: session.id === request.user.sessionId && session.userId === request.user.userId,
    })));
  });

  server.delete<{ Params: { id: string } }>('/device-sessions/:id', { preHandler: superAdminOnly }, async (request, reply) => {
    const result = await request.server.prisma.authSession.updateMany({
      where: {
        id: request.params.id,
        userId: request.user.userId,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
    if (!result.count) return reply.status(404).send({ message: 'Сеанс устройства не найден' });

    return reply.send({
      success: true,
      current: request.params.id === request.user.sessionId,
    });
  });
};
