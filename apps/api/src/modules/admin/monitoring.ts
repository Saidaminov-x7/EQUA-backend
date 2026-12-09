import type { FastifyPluginAsync } from 'fastify';
import { AdminRole } from '@prisma/client';
import { getRequestMetricsSnapshot } from '../../lib/request-metrics';
import { requireAdminRole } from '../../lib/adminMiddleware';

export const monitoringAdminModule: FastifyPluginAsync = async (server) => {
  server.get('/monitoring/metrics', {
    preHandler: [requireAdminRole(AdminRole.ADMIN, AdminRole.SUPER_ADMIN)],
  }, async () => ({
    service: 'backend',
    status: server.isUnderPressure() ? 'degraded' : 'available',
    scope: 'instance-local',
    window: 'since-process-start',
    generatedAt: new Date().toISOString(),
    release: process.env.SENTRY_RELEASE
      || process.env.RAILWAY_GIT_COMMIT_SHA
      || process.env.GIT_COMMIT_SHA
      || 'unknown',
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'unknown',
    sentry: process.env.SENTRY_DSN ? 'configured' : 'not_configured',
    metrics: await getRequestMetricsSnapshot(),
  }));
};
