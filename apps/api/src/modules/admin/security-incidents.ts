import type { FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import type { SecurityIncident, SecurityIncidentCategory, SecurityIncidentSeverity, SecurityIncidentSourceType, SecurityIncidentStatus } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { requireAdminRole } from '../../lib/adminMiddleware';
import { frontendTelemetryKey, sanitizeTelemetryCounts, telemetryKey } from '../../lib/crawler-telemetry';

const listQuerySchema = z.object({
  status: z.enum(['OPEN', 'INVESTIGATING', 'RESOLVED', 'FALSE_POSITIVE']).optional(),
  category: z.enum(['AUTHENTICATION_FAILURES', 'AUTHORIZATION_DENIALS', 'RATE_LIMIT_TRIGGERS', 'UNKNOWN_ROUTE_SCAN', 'RESOURCE_ID_PROBE', 'PRIVATE_RESOURCE_ENUMERATION']).optional(),
  severity: z.enum(['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
  sourceType: z.enum(['NETWORK', 'ACCOUNT', 'UNKNOWN']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict();

const updateStatusSchema = z.object({
  expectedRevision: z.number().int().positive(),
  status: z.enum(['OPEN', 'INVESTIGATING', 'RESOLVED', 'FALSE_POSITIVE']),
}).strict();
const trendQuerySchema = z.object({
  days: z.coerce.number().int().refine((value) => [7, 30, 90].includes(value)).default(7),
  status: z.enum(['OPEN', 'INVESTIGATING', 'RESOLVED', 'FALSE_POSITIVE']).optional(),
  category: z.enum(['AUTHENTICATION_FAILURES', 'AUTHORIZATION_DENIALS', 'RATE_LIMIT_TRIGGERS', 'UNKNOWN_ROUTE_SCAN', 'RESOURCE_ID_PROBE', 'PRIVATE_RESOURCE_ENUMERATION']).optional(),
  severity: z.enum(['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
  sourceType: z.enum(['NETWORK', 'ACCOUNT', 'UNKNOWN']).optional(),
}).strict();

const idSchema = z.string().uuid();

type IncidentResponse = Pick<SecurityIncident,
  'id' | 'category' | 'severity' | 'sourceType' | 'status' | 'routeTemplate' | 'threshold' | 'windowSeconds' | 'detectedAt' | 'updatedAt' | 'revision'>;

class IncidentRouteError extends Error {
  constructor(public readonly statusCode: 404 | 409, message: string) {
    super(message);
  }
}

function incidentDto(incident: IncidentResponse) {
  return {
    id: incident.id,
    category: incident.category,
    severity: incident.severity,
    sourceType: incident.sourceType,
    status: incident.status,
    routeTemplate: incident.routeTemplate,
    threshold: incident.threshold,
    windowSeconds: incident.windowSeconds,
    detectedAt: incident.detectedAt,
    updatedAt: incident.updatedAt,
    revision: incident.revision,
  };
}

function sendError(request: FastifyRequest, reply: FastifyReply, error: unknown) {
  if (error instanceof IncidentRouteError) return reply.status(error.statusCode).send({ message: error.message });
  request.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Security incident request failed');
  return reply.status(500).send({ message: 'The request could not be completed.' });
}

export const securityIncidentsAdminModule: FastifyPluginAsync<{ frontendTelemetryToken?: string }> = async (server, options) => {
  server.get('/api-traffic', { preHandler: [requireAdminRole('ADMIN', 'SUPER_ADMIN')] }, async (request, reply) => {
    const parsed = z.object({ days: z.coerce.number().int().min(1).max(30).default(7) }).strict().safeParse(request.query);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid API traffic query.' });
    const now = new Date();
    const days = Array.from({ length: parsed.data.days }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i)).toISOString().slice(0, 10)).reverse();
    try {
      const items = await Promise.all(days.map(async (day) => {
        const [backend, frontend] = await Promise.all([
          server.redis.hgetall(telemetryKey(day)),
          options.frontendTelemetryToken ? server.redis.hgetall(frontendTelemetryKey(day)) : Promise.resolve({}),
        ]);
        return { day, backendCounts: sanitizeTelemetryCounts(backend), frontendCounts: sanitizeTelemetryCounts(frontend) };
      }));
      return { scope: 'frontend_and_backend_api', confidence: 'UNVERIFIED', timezone: 'UTC', retentionDays: 31, frontendIngestionEnabled: Boolean(options.frontendTelemetryToken), items };
    } catch {
      return reply.status(503).send({ message: 'API traffic telemetry is temporarily unavailable.' });
    }
  });
  server.get('/trend', { preHandler: [requireAdminRole('ADMIN', 'SUPER_ADMIN')] }, async (request, reply) => {
    const parsed = trendQuerySchema.safeParse(request.query);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid security incident trend query.' });
    const { days, status, category, severity, sourceType } = parsed.data;
    const to = new Date();
    const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);
    const statusClause = status ? Prisma.sql`AND "status" = ${status}::"SecurityIncidentStatus"` : Prisma.empty;
    const categoryClause = category ? Prisma.sql`AND "category" = ${category}::"SecurityIncidentCategory"` : Prisma.empty;
    const severityClause = severity ? Prisma.sql`AND "severity" = ${severity}::"SecurityIncidentSeverity"` : Prisma.empty;
    const sourceTypeClause = sourceType ? Prisma.sql`AND "sourceType" = ${sourceType}::"SecurityIncidentSourceType"` : Prisma.empty;
    try {
      const rows = await server.prisma.$queryRaw<Array<{ day: string; category: SecurityIncidentCategory; severity: SecurityIncidentSeverity; sourceType: SecurityIncidentSourceType; count: bigint | number }>>(Prisma.sql`
        SELECT TO_CHAR(DATE_TRUNC('day', "detectedAt"), 'YYYY-MM-DD') AS "day",
               "category",
               "severity",
               "sourceType",
               COUNT(*)::bigint AS "count"
        FROM "SecurityIncident"
        WHERE "detectedAt" >= ${from}
          AND "detectedAt" < ${to}
          ${statusClause}
          ${categoryClause}
          ${severityClause}
          ${sourceTypeClause}
        GROUP BY 1, 2, 3, 4
        ORDER BY 1 ASC, 2 ASC, 3 ASC, 4 ASC
      `);
      const items = rows.map((row) => {
        const count = Number(row.count);
        if (!Number.isSafeInteger(count) || count < 0) throw new Error('Incident trend count exceeded safe integer bounds.');
        return { day: row.day, category: row.category, severity: row.severity, sourceType: row.sourceType, count };
      });
      return { days, from: from.toISOString(), to: to.toISOString(), timezone: 'UTC', items };
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  server.get('/', { preHandler: [requireAdminRole('ADMIN', 'SUPER_ADMIN')] }, async (request, reply) => {
    const parsed = listQuerySchema.safeParse(request.query);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid security incident query.' });
    const { status, category, severity, sourceType, page, limit } = parsed.data;
    const where = {
      ...(status ? { status: status as SecurityIncidentStatus } : {}),
      ...(category ? { category: category as SecurityIncidentCategory } : {}),
      ...(severity ? { severity: severity as SecurityIncidentSeverity } : {}),
      ...(sourceType ? { sourceType: sourceType as SecurityIncidentSourceType } : {}),
    };
    try {
      const [rows, total] = await Promise.all([
        server.prisma.securityIncident.findMany({
          where,
          orderBy: [{ detectedAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * limit,
          take: limit,
          select: { id: true, category: true, severity: true, sourceType: true, status: true, routeTemplate: true, threshold: true, windowSeconds: true, detectedAt: true, updatedAt: true, revision: true },
        }),
        server.prisma.securityIncident.count({ where }),
      ]);
      return { items: rows.map(incidentDto), page, limit, total };
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  server.patch<{ Params: { id: string } }>('/:id/status', { preHandler: [requireAdminRole('SUPER_ADMIN')] }, async (request, reply) => {
    if (!idSchema.safeParse(request.params.id).success) return reply.status(404).send({ message: 'Security incident not found.' });
    const parsed = updateStatusSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid security incident status update.' });

    try {
      const result = await server.prisma.$transaction(async (tx) => {
        const current = await tx.securityIncident.findUnique({ where: { id: request.params.id } });
        if (!current) throw new IncidentRouteError(404, 'Security incident not found.');
        if (current.revision !== parsed.data.expectedRevision) throw new IncidentRouteError(409, 'Security incident changed. Reload and try again.');
        if (current.status === parsed.data.status) throw new IncidentRouteError(409, 'Security incident already has that status.');

        const updatedCount = await tx.securityIncident.updateMany({
          where: { id: request.params.id, revision: parsed.data.expectedRevision },
          data: { status: parsed.data.status, revision: { increment: 1 } },
        });
        if (updatedCount.count !== 1) throw new IncidentRouteError(409, 'Security incident changed. Reload and try again.');

        const updated = await tx.securityIncident.findUnique({ where: { id: request.params.id } });
        if (!updated) throw new IncidentRouteError(404, 'Security incident not found.');
        await tx.securityIncidentStatusHistory.create({
          data: {
            incidentId: updated.id,
            fromStatus: current.status,
            toStatus: updated.status,
            actorId: request.user.userId,
            revision: updated.revision,
          },
        });
        await tx.auditLog.create({
          data: {
            userId: request.user.userId,
            action: 'SECURITY_INCIDENT_STATUS_CHANGED',
            resource: 'api_security_incident',
            resourceId: updated.id,
            meta: { fromStatus: current.status, toStatus: updated.status, revision: updated.revision },
          },
        });
        const history = await tx.securityIncidentStatusHistory.findMany({
          where: { incidentId: updated.id },
          orderBy: { revision: 'asc' },
          select: { id: true, fromStatus: true, toStatus: true, actorId: true, createdAt: true, revision: true },
        });
        return { item: incidentDto(updated), history };
      });
      return result;
    } catch (error) {
      return sendError(request, reply, error);
    }
  });
};
