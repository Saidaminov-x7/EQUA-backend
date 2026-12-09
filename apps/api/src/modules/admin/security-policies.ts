import type { FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireAdminRole } from '../../lib/adminMiddleware';

const configSchema = z.object({
  adaptiveRateLimitEnabled: z.boolean(),
  // Optional for compatibility with admin clients deployed before crawler policy support.
  publicCrawlerDiscoveryEnabled: z.boolean().optional(),
}).strict();
const previewSchema = z.object({ config: configSchema }).strict();
const applySchema = z.object({
  expectedRevision: z.number().int().positive(),
  config: configSchema,
  reason: z.string().trim().min(10).max(500),
}).strict();
const listSchema = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(50).default(20) }).strict();
const restoreSchema = z.object({ expectedRevision: z.number().int().positive(), reason: z.string().trim().min(10).max(500) }).strict();

class PolicyError extends Error {
  constructor(public readonly statusCode: 404 | 409, message: string) { super(message); }
}

function errorReply(request: FastifyRequest, reply: FastifyReply, error: unknown) {
  if (error instanceof PolicyError) return reply.status(error.statusCode).send({ message: error.message });
  request.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Security policy request failed');
  return reply.status(500).send({ message: 'The request could not be completed.' });
}

function snapshot(row: { revision: number; adaptiveRateLimitEnabled: boolean; publicCrawlerDiscoveryEnabled: boolean; updatedAt: Date; updatedById?: string | null }) {
  return {
    revision: row.revision,
    config: { adaptiveRateLimitEnabled: row.adaptiveRateLimitEnabled, publicCrawlerDiscoveryEnabled: row.publicCrawlerDiscoveryEnabled },
    updatedAt: row.updatedAt,
    updatedById: row.updatedById ?? null,
    scope: 'versioned_security_policy_registry',
    runtimeNote: 'Rate-limit thresholds remain environment configured. Search crawler access controls public robots.txt directives; GPTBot remains blocked independently.',
  };
}

export const securityPoliciesAdminModule: FastifyPluginAsync = async (server) => {
  const readers = [requireAdminRole('ADMIN', 'SUPER_ADMIN')];
  const writers = [requireAdminRole('SUPER_ADMIN')];

  server.get('/', { preHandler: readers }, async (request, reply) => {
    try {
      const row = await server.prisma.securityPolicyState.findUnique({ where: { id: 'singleton' } });
      if (!row) return reply.status(503).send({ message: 'Security policy registry is not initialized.' });
      return snapshot(row);
    } catch (error) { return errorReply(request, reply, error); }
  });

  server.post('/preview', { preHandler: writers }, async (request, reply) => {
    const parsed = previewSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid security policy proposal.' });
    try {
      const current = await server.prisma.securityPolicyState.findUnique({ where: { id: 'singleton' } });
      if (!current) return reply.status(503).send({ message: 'Security policy registry is not initialized.' });
      const proposed = {
        adaptiveRateLimitEnabled: parsed.data.config.adaptiveRateLimitEnabled,
        publicCrawlerDiscoveryEnabled: parsed.data.config.publicCrawlerDiscoveryEnabled ?? current.publicCrawlerDiscoveryEnabled,
      };
      return {
        current: snapshot(current),
        proposed,
        changes: [
          ...(current.adaptiveRateLimitEnabled === proposed.adaptiveRateLimitEnabled ? [] : [{ field: 'adaptiveRateLimitEnabled', from: current.adaptiveRateLimitEnabled, to: proposed.adaptiveRateLimitEnabled }]),
          ...(current.publicCrawlerDiscoveryEnabled === proposed.publicCrawlerDiscoveryEnabled ? [] : [{ field: 'publicCrawlerDiscoveryEnabled', from: current.publicCrawlerDiscoveryEnabled, to: proposed.publicCrawlerDiscoveryEnabled }]),
        ],
        writesPerformed: false,
        scope: 'versioned_security_policy_registry',
      };
    } catch (error) { return errorReply(request, reply, error); }
  });

  server.patch('/', { preHandler: writers }, async (request, reply) => {
    const parsed = applySchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid security policy update.' });
    try {
      const result = await server.prisma.$transaction(async (tx) => {
        const current = await tx.securityPolicyState.findUnique({ where: { id: 'singleton' } });
        if (!current) throw new PolicyError(404, 'Security policy registry is not initialized.');
        if (current.revision !== parsed.data.expectedRevision) throw new PolicyError(409, 'Security policy changed. Reload and try again.');
        const proposed = {
          adaptiveRateLimitEnabled: parsed.data.config.adaptiveRateLimitEnabled,
          publicCrawlerDiscoveryEnabled: parsed.data.config.publicCrawlerDiscoveryEnabled ?? current.publicCrawlerDiscoveryEnabled,
        };
        if (current.adaptiveRateLimitEnabled === proposed.adaptiveRateLimitEnabled && current.publicCrawlerDiscoveryEnabled === proposed.publicCrawlerDiscoveryEnabled) throw new PolicyError(409, 'Security policy has no changes.');
        const revision = current.revision + 1;
        const changed = await tx.securityPolicyState.updateMany({ where: { id: 'singleton', revision: parsed.data.expectedRevision }, data: { revision, ...proposed, updatedById: request.user.userId } });
        if (changed.count !== 1) throw new PolicyError(409, 'Security policy changed. Reload and try again.');
        await tx.siteSettings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', adaptiveRateLimitEnabled: parsed.data.config.adaptiveRateLimitEnabled, updatedById: request.user.userId }, update: { adaptiveRateLimitEnabled: parsed.data.config.adaptiveRateLimitEnabled, updatedById: request.user.userId } });
        const updated = await tx.securityPolicyState.findUniqueOrThrow({ where: { id: 'singleton' } });
        await tx.securityPolicyVersion.create({ data: { policyId: 'singleton', revision, ...proposed, action: 'APPLIED', reason: parsed.data.reason, sourceRevision: null, actorId: request.user.userId } });
        await tx.auditLog.create({ data: { userId: request.user.userId, action: 'SECURITY_POLICY_APPLIED', resource: 'api_security_policy', resourceId: 'singleton', meta: { revision, previousRevision: current.revision, ...proposed, reason: parsed.data.reason } } });
        return snapshot(updated);
      });
      return result;
    } catch (error) { return errorReply(request, reply, error); }
  });

  server.get('/versions', { preHandler: readers }, async (request, reply) => {
    const parsed = listSchema.safeParse(request.query);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid security policy history query.' });
    try {
      const { page, limit } = parsed.data;
      const where = { policyId: 'singleton' };
      const [items, total] = await Promise.all([
        server.prisma.securityPolicyVersion.findMany({ where, orderBy: { revision: 'desc' }, skip: (page - 1) * limit, take: limit, select: { revision: true, adaptiveRateLimitEnabled: true, publicCrawlerDiscoveryEnabled: true, action: true, reason: true, sourceRevision: true, createdAt: true, actor: { select: { id: true, name: true } } } }),
        server.prisma.securityPolicyVersion.count({ where }),
      ]);
      return { items, page, limit, total };
    } catch (error) { return errorReply(request, reply, error); }
  });

  server.post<{ Params: { revision: string } }>('/versions/:revision/restore', { preHandler: writers }, async (request, reply) => {
    const sourceRevision = Number(request.params.revision);
    if (!Number.isSafeInteger(sourceRevision) || sourceRevision < 1) return reply.status(400).send({ message: 'Invalid security policy revision.' });
    const parsed = restoreSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid security policy restore request.' });
    try {
      const result = await server.prisma.$transaction(async (tx) => {
        const [current, source] = await Promise.all([
          tx.securityPolicyState.findUnique({ where: { id: 'singleton' } }),
          tx.securityPolicyVersion.findUnique({ where: { policyId_revision: { policyId: 'singleton', revision: sourceRevision } } }),
        ]);
        if (!current) throw new PolicyError(404, 'Security policy registry is not initialized.');
        if (!source) throw new PolicyError(404, 'Security policy version not found.');
        if (current.revision !== parsed.data.expectedRevision) throw new PolicyError(409, 'Security policy changed. Reload and try again.');
        if (current.adaptiveRateLimitEnabled === source.adaptiveRateLimitEnabled && current.publicCrawlerDiscoveryEnabled === source.publicCrawlerDiscoveryEnabled) throw new PolicyError(409, 'Selected version is already active.');
        const revision = current.revision + 1;
        const restoredConfig = { adaptiveRateLimitEnabled: source.adaptiveRateLimitEnabled, publicCrawlerDiscoveryEnabled: source.publicCrawlerDiscoveryEnabled };
        const changed = await tx.securityPolicyState.updateMany({ where: { id: 'singleton', revision: parsed.data.expectedRevision }, data: { revision, ...restoredConfig, updatedById: request.user.userId } });
        if (changed.count !== 1) throw new PolicyError(409, 'Security policy changed. Reload and try again.');
        await tx.siteSettings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', adaptiveRateLimitEnabled: source.adaptiveRateLimitEnabled, updatedById: request.user.userId }, update: { adaptiveRateLimitEnabled: source.adaptiveRateLimitEnabled, updatedById: request.user.userId } });
        const updated = await tx.securityPolicyState.findUniqueOrThrow({ where: { id: 'singleton' } });
        await tx.securityPolicyVersion.create({ data: { policyId: 'singleton', revision, ...restoredConfig, action: 'RESTORED', reason: parsed.data.reason, sourceRevision, actorId: request.user.userId } });
        await tx.auditLog.create({ data: { userId: request.user.userId, action: 'SECURITY_POLICY_RESTORED', resource: 'api_security_policy', resourceId: 'singleton', meta: { revision, previousRevision: current.revision, sourceRevision, adaptiveRateLimitEnabled: source.adaptiveRateLimitEnabled, publicCrawlerDiscoveryEnabled: source.publicCrawlerDiscoveryEnabled, reason: parsed.data.reason } } });
        return snapshot(updated);
      });
      return result;
    } catch (error) { return errorReply(request, reply, error); }
  });
};
