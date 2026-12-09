import type { FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import type { KnowledgeEntry, KnowledgeEntryVersion, KnowledgeStatus, Prisma } from '@prisma/client';
import { requireAdminRole } from '../../lib/adminMiddleware';
import {
  adminKnowledgeListQuerySchema,
  createKnowledgeEntrySchema,
  expectedRevisionSchema,
  knowledgeIdSchema,
  knowledgeHistoryQuerySchema,
  knowledgeListQuerySchema,
  restoreKnowledgeVersionSchema,
  updateKnowledgeEntrySchema,
} from './schemas';

type KnowledgeSnapshot = Pick<KnowledgeEntry, 'category' | 'locale' | 'title' | 'slug' | 'markdown' | 'status'>;

class KnowledgeRouteError extends Error {
  constructor(public readonly statusCode: 400 | 404 | 409, message: string) {
    super(message);
  }
}

function sendError(request: FastifyRequest, reply: FastifyReply, error: unknown) {
  if (error instanceof KnowledgeRouteError) {
    return reply.status(error.statusCode).send({ message: error.message });
  }
  if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
    return reply.status(409).send({ message: 'A knowledge article already uses this locale and URL.' });
  }
  request.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'AI knowledge request failed');
  return reply.status(500).send({ message: 'The request could not be completed.' });
}

function snapshot(entry: KnowledgeSnapshot) {
  return {
    category: entry.category,
    locale: entry.locale,
    title: entry.title,
    slug: entry.slug,
    markdown: entry.markdown,
    status: entry.status,
  };
}

async function recordVersion(
  tx: Prisma.TransactionClient,
  entry: KnowledgeEntry,
  actorId: string,
) {
  await tx.knowledgeEntryVersion.create({
    data: {
      entryId: entry.id,
      revision: entry.revision,
      ...snapshot(entry),
      createdById: actorId,
    },
  });
}

async function recordAudit(
  tx: Prisma.TransactionClient,
  input: { actorId: string; action: string; entry: KnowledgeEntry },
) {
  await tx.auditLog.create({
    data: {
      userId: input.actorId,
      action: input.action,
      resource: 'ai_knowledge',
      resourceId: input.entry.id,
      // Do not put article content or other private material in audit metadata.
      meta: { locale: input.entry.locale, category: input.entry.category, slug: input.entry.slug, revision: input.entry.revision },
    },
  });
}

async function mutateEntry(
  request: FastifyRequest,
  input: {
    id: string;
    expectedRevision: number;
    action: string;
    data: Prisma.KnowledgeEntryUncheckedUpdateManyInput;
    allowedStatuses?: KnowledgeStatus[];
    resetInReviewToDraft?: boolean;
  },
) {
  const actorId = request.user.userId;
  return request.server.prisma.$transaction(async (tx) => {
    const current = await tx.knowledgeEntry.findUnique({ where: { id: input.id } });
    if (!current) throw new KnowledgeRouteError(404, 'Knowledge article not found.');
    if (current.revision !== input.expectedRevision) throw new KnowledgeRouteError(409, 'Knowledge article changed. Reload and try again.');
    if (input.allowedStatuses && !input.allowedStatuses.includes(current.status)) {
      throw new KnowledgeRouteError(409, 'The article cannot make that transition from its current state.');
    }

    const updateData = input.resetInReviewToDraft && current.status === 'IN_REVIEW'
      ? { ...input.data, status: 'DRAFT' as const }
      : input.data;
    const updatedCount = await tx.knowledgeEntry.updateMany({
      where: { id: input.id, revision: input.expectedRevision },
      data: { ...updateData, revision: { increment: 1 }, updatedById: actorId },
    });
    if (updatedCount.count !== 1) throw new KnowledgeRouteError(409, 'Knowledge article changed. Reload and try again.');

    const updated = await tx.knowledgeEntry.findUnique({ where: { id: input.id } });
    if (!updated) throw new KnowledgeRouteError(404, 'Knowledge article not found.');
    await recordVersion(tx, updated, actorId);
    await recordAudit(tx, { actorId, action: input.action, entry: updated });
    return updated;
  });
}

export const publicAiKnowledgeModule: FastifyPluginAsync = async (server) => {
  server.get('/', async (request, reply) => {
    const parsed = knowledgeListQuerySchema.safeParse(request.query);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid knowledge query.' });
    const { locale, category, page, limit } = parsed.data;
    try {
      const where = { status: 'PUBLISHED' as const, locale, ...(category ? { category } : {}) };
      const [items, total] = await Promise.all([
        server.prisma.knowledgeEntry.findMany({
          where,
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          skip: (page - 1) * limit,
          take: limit,
          select: { id: true, category: true, locale: true, title: true, slug: true, markdown: true, updatedAt: true, publishedAt: true },
        }),
        server.prisma.knowledgeEntry.count({ where }),
      ]);
      return { items, page, limit, total };
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  server.get<{ Params: { locale: string; slug: string } }>('/:locale/:slug', async (request, reply) => {
    const locale = request.params.locale;
    if (!['ru', 'uz', 'en'].includes(locale) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(request.params.slug)) {
      return reply.status(404).send({ message: 'Knowledge article not found.' });
    }
    try {
      const entry = await server.prisma.knowledgeEntry.findFirst({
        where: { locale, slug: request.params.slug, status: 'PUBLISHED' },
        select: { id: true, category: true, locale: true, title: true, slug: true, markdown: true, updatedAt: true, publishedAt: true },
      });
      if (!entry) return reply.status(404).send({ message: 'Knowledge article not found.' });
      return entry;
    } catch (error) {
      return sendError(request, reply, error);
    }
  });
};

export const adminAiKnowledgeModule: FastifyPluginAsync = async (server) => {
  const admin = [requireAdminRole('ADMIN', 'SUPER_ADMIN')];
  const superAdmin = [requireAdminRole('SUPER_ADMIN')];

  server.get('/', { preHandler: admin }, async (request, reply) => {
    const parsed = adminKnowledgeListQuerySchema.safeParse(request.query);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid knowledge query.' });
    const { category, locale, page, limit, status, q } = parsed.data;
    const where = {
      ...(category ? { category } : {}),
      ...(locale ? { locale } : {}),
      ...(status ? { status } : {}),
      ...(q ? { OR: [{ title: { contains: q, mode: 'insensitive' as const } }, { slug: { contains: q, mode: 'insensitive' as const } }] } : {}),
    };
    try {
      const [items, total] = await Promise.all([
        server.prisma.knowledgeEntry.findMany({ where, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit }),
        server.prisma.knowledgeEntry.count({ where }),
      ]);
      return { items, page, limit, total };
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  server.post('/', { preHandler: admin }, async (request, reply) => {
    const parsed = createKnowledgeEntrySchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid knowledge article.' });
    try {
      const entry = await server.prisma.$transaction(async (tx) => {
        const created = await tx.knowledgeEntry.create({ data: { ...parsed.data, status: 'DRAFT', createdById: request.user.userId, updatedById: request.user.userId } });
        await recordVersion(tx, created, request.user.userId);
        await recordAudit(tx, { actorId: request.user.userId, action: 'AI_KNOWLEDGE_CREATED', entry: created });
        return created;
      });
      return reply.status(201).send(entry);
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  server.get<{ Params: { id: string } }>('/:id', { preHandler: admin }, async (request, reply) => {
    if (!knowledgeIdSchema.safeParse(request.params.id).success) return reply.status(404).send({ message: 'Knowledge article not found.' });
    try {
      const entry = await server.prisma.knowledgeEntry.findUnique({ where: { id: request.params.id } });
      if (!entry) return reply.status(404).send({ message: 'Knowledge article not found.' });
      return entry;
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  server.patch<{ Params: { id: string } }>('/:id', { preHandler: admin }, async (request, reply) => {
    if (!knowledgeIdSchema.safeParse(request.params.id).success) return reply.status(404).send({ message: 'Knowledge article not found.' });
    const parsed = updateKnowledgeEntrySchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid knowledge article update.' });
    try {
      const { expectedRevision, ...data } = parsed.data;
      const entry = await mutateEntry(request, {
        id: request.params.id,
        expectedRevision,
        action: 'AI_KNOWLEDGE_UPDATED',
        data: data as Prisma.KnowledgeEntryUncheckedUpdateManyInput,
        allowedStatuses: ['DRAFT', 'IN_REVIEW'],
        resetInReviewToDraft: true,
      });
      return entry;
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  server.get<{ Params: { id: string } }>('/:id/versions', { preHandler: admin }, async (request, reply) => {
    if (!knowledgeIdSchema.safeParse(request.params.id).success) return reply.status(404).send({ message: 'Knowledge article not found.' });
    const parsed = knowledgeHistoryQuerySchema.safeParse(request.query);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid knowledge history query.' });
    const { page, limit } = parsed.data;
    try {
      const where = { entryId: request.params.id };
      const [items, total] = await Promise.all([
        server.prisma.knowledgeEntryVersion.findMany({ where, orderBy: { revision: 'desc' }, skip: (page - 1) * limit, take: limit }),
        server.prisma.knowledgeEntryVersion.count({ where }),
      ]);
      return { items, page, limit, total };
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  server.post<{ Params: { id: string } }>('/:id/submit', { preHandler: admin }, async (request, reply) => {
    if (!knowledgeIdSchema.safeParse(request.params.id).success) return reply.status(404).send({ message: 'Knowledge article not found.' });
    const parsed = expectedRevisionSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid knowledge transition.' });
    try {
      return await mutateEntry(request, { id: request.params.id, expectedRevision: parsed.data.expectedRevision, action: 'AI_KNOWLEDGE_SUBMITTED', data: { status: 'IN_REVIEW' }, allowedStatuses: ['DRAFT'] });
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  server.post<{ Params: { id: string } }>('/:id/publish', { preHandler: superAdmin }, async (request, reply) => {
    if (!knowledgeIdSchema.safeParse(request.params.id).success) return reply.status(404).send({ message: 'Knowledge article not found.' });
    const parsed = expectedRevisionSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid knowledge transition.' });
    try {
      return await mutateEntry(request, {
        id: request.params.id,
        expectedRevision: parsed.data.expectedRevision,
        action: 'AI_KNOWLEDGE_PUBLISHED',
        data: { status: 'PUBLISHED', publishedAt: new Date(), publishedById: request.user.userId },
        allowedStatuses: ['IN_REVIEW'],
      });
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  server.post<{ Params: { id: string } }>('/:id/unpublish', { preHandler: superAdmin }, async (request, reply) => {
    if (!knowledgeIdSchema.safeParse(request.params.id).success) return reply.status(404).send({ message: 'Knowledge article not found.' });
    const parsed = expectedRevisionSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid knowledge transition.' });
    try {
      return await mutateEntry(request, { id: request.params.id, expectedRevision: parsed.data.expectedRevision, action: 'AI_KNOWLEDGE_UNPUBLISHED', data: { status: 'DRAFT', publishedAt: null, publishedById: null }, allowedStatuses: ['PUBLISHED'] });
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  server.post<{ Params: { id: string } }>('/:id/archive', { preHandler: superAdmin }, async (request, reply) => {
    if (!knowledgeIdSchema.safeParse(request.params.id).success) return reply.status(404).send({ message: 'Knowledge article not found.' });
    const parsed = expectedRevisionSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid knowledge transition.' });
    try {
      return await mutateEntry(request, { id: request.params.id, expectedRevision: parsed.data.expectedRevision, action: 'AI_KNOWLEDGE_ARCHIVED', data: { status: 'ARCHIVED', publishedAt: null, publishedById: null }, allowedStatuses: ['DRAFT', 'IN_REVIEW', 'PUBLISHED'] });
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  server.post<{ Params: { id: string } }>('/:id/restore', { preHandler: superAdmin }, async (request, reply) => {
    if (!knowledgeIdSchema.safeParse(request.params.id).success) return reply.status(404).send({ message: 'Knowledge article not found.' });
    const parsed = restoreKnowledgeVersionSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid knowledge restore request.' });
    try {
      const entry = await server.prisma.$transaction(async (tx) => {
        const source: KnowledgeEntryVersion | null = await tx.knowledgeEntryVersion.findUnique({
          where: { entryId_revision: { entryId: request.params.id, revision: parsed.data.sourceRevision } },
        });
        if (!source) throw new KnowledgeRouteError(404, 'Knowledge article version not found.');
        const current = await tx.knowledgeEntry.findUnique({ where: { id: request.params.id } });
        if (!current) throw new KnowledgeRouteError(404, 'Knowledge article not found.');
        if (current.revision !== parsed.data.expectedRevision) throw new KnowledgeRouteError(409, 'Knowledge article changed. Reload and try again.');
        const update = await tx.knowledgeEntry.updateMany({
          where: { id: request.params.id, revision: parsed.data.expectedRevision },
          data: {
            category: source.category,
            locale: source.locale,
            title: source.title,
            slug: source.slug,
            markdown: source.markdown,
            status: 'DRAFT',
            publishedAt: null,
            publishedById: null,
            revision: { increment: 1 },
            updatedById: request.user.userId,
          },
        });
        if (update.count !== 1) throw new KnowledgeRouteError(409, 'Knowledge article changed. Reload and try again.');
        const restored = await tx.knowledgeEntry.findUnique({ where: { id: request.params.id } });
        if (!restored) throw new KnowledgeRouteError(404, 'Knowledge article not found.');
        await recordVersion(tx, restored, request.user.userId);
        await recordAudit(tx, { actorId: request.user.userId, action: 'AI_KNOWLEDGE_RESTORED', entry: restored });
        return restored;
      });
      return entry;
    } catch (error) {
      return sendError(request, reply, error);
    }
  });
};
