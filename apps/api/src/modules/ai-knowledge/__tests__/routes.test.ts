import Fastify from 'fastify';
import { fastifyJwt } from '@fastify/jwt';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminAiKnowledgeModule, publicAiKnowledgeModule } from '../index';

const apps: ReturnType<typeof Fastify>[] = [];
const SUPER_ID = '00000000-0000-4000-8000-000000000001';
const ADMIN_ID = '00000000-0000-4000-8000-000000000002';
const ENTRY_ID = '00000000-0000-4000-8000-000000000010';
type TestRow = Record<string, unknown>;

function makeStore() {
  const entries: TestRow[] = [];
  const versions: TestRow[] = [];
  const audits: TestRow[] = [];
  const prisma: Record<string, unknown> = {};
  prisma.knowledgeEntry = {
    findMany: vi.fn(async ({ where = {}, skip = 0, take = 20 }: { where?: TestRow; skip?: number; take?: number }) => entries.filter((row) => matches(row, where)).slice(skip, skip + take)),
    count: vi.fn(async ({ where = {} }: { where?: TestRow }) => entries.filter((row) => matches(row, where)).length),
    findFirst: vi.fn(async ({ where }: { where: TestRow }) => entries.find((row) => matches(row, where)) ?? null),
    findUnique: vi.fn(async ({ where }: { where: TestRow }) => entries.find((row) => row.id === where.id) ?? null),
    create: vi.fn(async ({ data }: { data: TestRow }) => {
      const row = { id: ENTRY_ID, revision: 1, status: 'DRAFT', createdAt: new Date(), updatedAt: new Date(), publishedAt: null, ...data };
      entries.push(row);
      return row;
    }),
    updateMany: vi.fn(async ({ where, data }: { where: TestRow; data: TestRow }) => {
      const row = entries.find((item) => item.id === where.id && item.revision === where.revision);
      if (!row) return { count: 0 };
      for (const [key, value] of Object.entries(data)) {
        const increment = value && typeof value === 'object' && 'increment' in value ? Number(value.increment) : 0;
        row[key] = key === 'revision' && increment ? Number(row.revision) + increment : value;
      }
      row.updatedAt = new Date();
      return { count: 1 };
    }),
  };
  prisma.knowledgeEntryVersion = {
    create: vi.fn(async ({ data }: { data: TestRow }) => { const row = { id: `version-${versions.length + 1}`, createdAt: new Date(), ...data }; versions.push(row); return row; }),
    findMany: vi.fn(async ({ where, skip = 0, take = 20 }: { where: TestRow; skip?: number; take?: number }) => versions.filter((row) => row.entryId === where.entryId).sort((a, b) => Number(b.revision) - Number(a.revision)).slice(skip, skip + take)),
    count: vi.fn(async ({ where }: { where: TestRow }) => versions.filter((row) => row.entryId === where.entryId).length),
    findUnique: vi.fn(async ({ where }: { where: TestRow }) => {
      const unique = where.entryId_revision as TestRow;
      return versions.find((row) => row.entryId === unique.entryId && row.revision === unique.revision) ?? null;
    }),
  };
  prisma.auditLog = { create: vi.fn(async ({ data }: { data: TestRow }) => { audits.push(data); return data; }) };
  prisma.$transaction = vi.fn(async (callback: (tx: unknown) => unknown) => callback(prisma));
  return { prisma, entries, versions, audits };
}

function matches(row: TestRow, where: TestRow): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'OR' && Array.isArray(value)) return value.some((condition) => matches(row, condition as TestRow));
    if (value && typeof value === 'object' && 'contains' in value) {
      const filter = value as { contains: string; mode?: string };
      const actual = String(row[key] ?? '');
      return filter.mode === 'insensitive'
        ? actual.toLocaleLowerCase().includes(filter.contains.toLocaleLowerCase())
        : actual.includes(filter.contains);
    }
    return row[key] === value;
  });
}

async function makeApp(role: 'ADMIN' | 'SUPER_ADMIN' | 'SUPPORT' | null, seeded: TestRow[] = []) {
  const app = Fastify();
  apps.push(app);
  const store = makeStore();
  store.entries.push(...seeded);
  await app.register(fastifyJwt, { secret: 'knowledge-test-jwt-secret-at-least-32-chars' });
  app.decorate('prisma', {
    ...store.prisma,
    authSession: { findFirst: vi.fn(async () => ({ id: 'active-session' })) },
    user: { findUnique: vi.fn(async () => role ? { id: role === 'SUPER_ADMIN' ? SUPER_ID : ADMIN_ID, role: 'ADMIN', adminRole: role, isBlocked: false, isDeleted: false, adminTotpEnabled: true } : null) },
  } as never);
  await app.register(publicAiKnowledgeModule, { prefix: '/ai-knowledge' });
  await app.register(adminAiKnowledgeModule, { prefix: '/admin/ai-knowledge' });
  await app.ready();
  const token = role ? app.jwt.sign({ userId: role === 'SUPER_ADMIN' ? SUPER_ID : ADMIN_ID, sessionId: 'active-session', role: 'ADMIN', adminRole: role, adminMfaMethod: 'totp' }) : null;
  return { app, token, ...store };
}

afterEach(async () => Promise.all(apps.splice(0).map((app) => app.close())));

describe('AI knowledge center routes', () => {
  it('serves only published entries from public list and detail routes', async () => {
    const published = { id: ENTRY_ID, category: 'GENERAL', locale: 'en', title: 'Focus planning', slug: 'focus-planning', markdown: 'Details', status: 'PUBLISHED', revision: 2, updatedAt: new Date(), publishedAt: new Date() };
    const draft = { ...published, id: 'draft-id', slug: 'draft', status: 'DRAFT' };
    const { app } = await makeApp(null, [published, draft]);

    const list = await app.inject({ method: 'GET', url: '/ai-knowledge/?locale=en' });
    const detail = await app.inject({ method: 'GET', url: '/ai-knowledge/en/draft' });

    expect(list.statusCode).toBe(200);
    expect(list.json<{ items: Array<{ slug: string }> }>().items.map((item) => item.slug)).toEqual(['focus-planning']);
    expect(detail.statusCode).toBe(404);
  });

  it('filters the admin list by trimmed case-insensitive title or slug and habits page totals', async () => {
    const entries = [
      { id: ENTRY_ID, category: 'GENERAL', locale: 'en', title: 'Habit guide', slug: 'habit-guide', markdown: 'A', status: 'DRAFT', revision: 1 },
      { id: '00000000-0000-4000-8000-000000000011', category: 'GENERAL', locale: 'ru', title: 'Обмен товара', slug: 'ideas', markdown: 'B', status: 'IN_REVIEW', revision: 1 },
      { id: '00000000-0000-4000-8000-000000000012', category: 'GENERAL', locale: 'en', title: 'Focus planning', slug: 'habit-guide', markdown: 'C', status: 'PUBLISHED', revision: 1 },
      { id: '00000000-0000-4000-8000-000000000013', category: 'GENERAL', locale: 'uz', title: 'Habits', slug: 'qaytarish', markdown: 'D', status: 'ARCHIVED', revision: 1 },
    ];
    const { app, token } = await makeApp('ADMIN', entries);
    const response = await app.inject({
      method: 'GET', url: '/admin/ai-knowledge/?q=%20HABIT%20&page=2&limit=1',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json<{ items: Array<{ title: string; slug: string }>; page: number; limit: number; total: number }>()).toMatchObject({
      items: [{ title: 'Focus planning', slug: 'habit-guide' }],
      page: 2,
      limit: 1,
      total: 3,
    });
  });

  it('paginates version history and reports the total number of snapshots', async () => {
    const { app, token, versions } = await makeApp('ADMIN');
    versions.push(
      { id: 'v1', entryId: ENTRY_ID, revision: 1, title: 'First' },
      { id: 'v2', entryId: ENTRY_ID, revision: 2, title: 'Second' },
      { id: 'v3', entryId: ENTRY_ID, revision: 3, title: 'Third' },
    );
    const response = await app.inject({
      method: 'GET', url: `/admin/ai-knowledge/${ENTRY_ID}/versions?page=2&limit=1`,
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json<{ items: Array<{ revision: number }>; page: number; limit: number; total: number }>()).toMatchObject({
      items: [{ revision: 2 }],
      page: 2,
      limit: 1,
      total: 3,
    });
  });

  it.each(['<script>alert(1)</script>', '[unsafe](<javascript:alert(1)>)'])('requires an admin and rejects unsafe Markdown: %s', async (markdown) => {
    const { app, token } = await makeApp('ADMIN');
    const response = await app.inject({
      method: 'POST',
      url: '/admin/ai-knowledge/',
      headers: { authorization: `Bearer ${token}` },
      payload: { category: 'GENERAL', locale: 'en', title: 'Question', slug: 'question', markdown },
    });

    expect(response.statusCode).toBe(400);
  });

  it('lets ADMIN draft and submit but only SUPER_ADMIN publish, with snapshots and audit rows', async () => {
    const admin = await makeApp('ADMIN');
    const create = await admin.app.inject({
      method: 'POST', url: '/admin/ai-knowledge/', headers: { authorization: `Bearer ${admin.token}` },
      payload: { category: 'GENERAL', locale: 'en', title: 'Habits', slug: 'habits', markdown: 'Review the weekly plan.' },
    });
    expect(create.statusCode).toBe(201);
    const submit = await admin.app.inject({
      method: 'POST', url: `/admin/ai-knowledge/${ENTRY_ID}/submit`, headers: { authorization: `Bearer ${admin.token}` },
      payload: { expectedRevision: 1 },
    });
    const deniedPublish = await admin.app.inject({
      method: 'POST', url: `/admin/ai-knowledge/${ENTRY_ID}/publish`, headers: { authorization: `Bearer ${admin.token}` },
      payload: { expectedRevision: 2 },
    });

    expect(submit.statusCode).toBe(200);
    expect(submit.json()).toMatchObject({ status: 'IN_REVIEW', revision: 2 });
    expect(deniedPublish.statusCode).toBe(403);
    expect(admin.versions.map((version) => version.revision)).toEqual([1, 2]);
    expect(admin.audits.map((audit) => audit.action)).toEqual(['AI_KNOWLEDGE_CREATED', 'AI_KNOWLEDGE_SUBMITTED']);
    expect(admin.audits.every((audit) => !('ip' in audit))).toBe(true);

    const superAdmin = await makeApp('SUPER_ADMIN', admin.entries);
    const publish = await superAdmin.app.inject({
      method: 'POST', url: `/admin/ai-knowledge/${ENTRY_ID}/publish`, headers: { authorization: `Bearer ${superAdmin.token}` },
      payload: { expectedRevision: 2 },
    });
    expect(publish.statusCode).toBe(200);
    expect(publish.json()).toMatchObject({ status: 'PUBLISHED', revision: 3, publishedById: SUPER_ID });
  });

  it('rejects stale writes and does not write another snapshot or audit event', async () => {
    const row = { id: ENTRY_ID, category: 'GENERAL', locale: 'en', title: 'Question', slug: 'question', markdown: 'Body', status: 'DRAFT', revision: 2, createdById: ADMIN_ID, updatedById: ADMIN_ID, createdAt: new Date(), updatedAt: new Date(), publishedAt: null, publishedById: null };
    const { app, token, versions, audits } = await makeApp('ADMIN', [row]);
    const response = await app.inject({
      method: 'PATCH', url: `/admin/ai-knowledge/${ENTRY_ID}`, headers: { authorization: `Bearer ${token}` },
      payload: { expectedRevision: 1, title: 'Stale update' },
    });
    expect(response.statusCode).toBe(409);
    expect(versions).toHaveLength(0);
    expect(audits).toHaveLength(0);
  });

  it('habits edited in-review articles to draft so they must be submitted again', async () => {
    const row = { id: ENTRY_ID, category: 'GENERAL', locale: 'en', title: 'Question', slug: 'question', markdown: 'Original body', status: 'IN_REVIEW', revision: 2, createdById: ADMIN_ID, updatedById: ADMIN_ID, createdAt: new Date(), updatedAt: new Date(), publishedAt: null, publishedById: null };
    const { app, token, versions, audits } = await makeApp('ADMIN', [row]);
    const response = await app.inject({
      method: 'PATCH', url: `/admin/ai-knowledge/${ENTRY_ID}`, headers: { authorization: `Bearer ${token}` },
      payload: { expectedRevision: 2, markdown: 'Revised body' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'DRAFT', revision: 3, markdown: 'Revised body' });
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ status: 'DRAFT', revision: 3, markdown: 'Revised body' });
    expect(audits).toHaveLength(1);
  });

  it('restores a historical version as a draft and keeps the original snapshots', async () => {
    const current = { id: ENTRY_ID, category: 'GENERAL', locale: 'en', title: 'New title', slug: 'new-title', markdown: 'New body', status: 'ARCHIVED', revision: 3, createdById: ADMIN_ID, updatedById: ADMIN_ID, createdAt: new Date(), updatedAt: new Date(), publishedAt: null, publishedById: null };
    const { app, token, versions, audits } = await makeApp('SUPER_ADMIN', [current]);
    versions.push({ id: 'old', entryId: ENTRY_ID, revision: 1, category: 'GENERAL', locale: 'en', title: 'Old title', slug: 'old-title', markdown: 'Old body', status: 'DRAFT', createdById: ADMIN_ID });
    const response = await app.inject({
      method: 'POST', url: `/admin/ai-knowledge/${ENTRY_ID}/restore`, headers: { authorization: `Bearer ${token}` },
      payload: { expectedRevision: 3, sourceRevision: 1 },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ title: 'Old title', status: 'DRAFT', revision: 4 });
    expect(versions).toHaveLength(2);
    expect(audits.map((audit) => audit.action)).toEqual(['AI_KNOWLEDGE_RESTORED']);
  });
});
