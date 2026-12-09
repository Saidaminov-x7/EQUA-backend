import type { FastifyPluginAsync } from 'fastify';
import { authMiddleware } from '../../lib/authMiddleware';

export const capabilitiesModule: FastifyPluginAsync = async (server) => {
  server.get('/capabilities', { preHandler: [authMiddleware] }, async () => ({
    goals: true,
    tasks: true,
    projects: true,
    habits: true,
    calendar: true,
    ideas: true,
    notes: true,
    timeTracking: true,
    learning: true,
  }));
};
