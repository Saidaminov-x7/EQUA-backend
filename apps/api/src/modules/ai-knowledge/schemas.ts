import { z } from 'zod';

export const knowledgeLocaleSchema = z.enum(['ru', 'uz', 'en']);
export const knowledgeCategorySchema = z.enum(['GENERAL']);

const slugSchema = z.string().min(1).max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const markdownSchema = z.string().trim().min(1).max(30_000)
  .refine((value) => !/<\/?[a-z][^>]*>/i.test(value), 'Raw HTML is not allowed')
  .refine((value) => !/\]\(\s*<?\s*(?:javascript|data|vbscript):/i.test(value), 'Unsafe Markdown links are not allowed');

export const createKnowledgeEntrySchema = z.object({
  category: knowledgeCategorySchema,
  locale: knowledgeLocaleSchema,
  title: z.string().trim().min(1).max(160),
  slug: slugSchema,
  markdown: markdownSchema,
}).strict();

export const updateKnowledgeEntrySchema = z.object({
  expectedRevision: z.number().int().positive(),
  category: knowledgeCategorySchema.optional(),
  locale: knowledgeLocaleSchema.optional(),
  title: z.string().trim().min(1).max(160).optional(),
  slug: slugSchema.optional(),
  markdown: markdownSchema.optional(),
}).strict().refine((value) => Object.keys(value).some((key) => key !== 'expectedRevision'), {
  message: 'At least one field must be updated',
});

export const expectedRevisionSchema = z.object({ expectedRevision: z.number().int().positive() }).strict();
export const restoreKnowledgeVersionSchema = z.object({
  expectedRevision: z.number().int().positive(),
  sourceRevision: z.number().int().positive(),
}).strict();

export const knowledgeListQuerySchema = z.object({
  locale: knowledgeLocaleSchema,
  category: knowledgeCategorySchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict();

export const adminKnowledgeListQuerySchema = z.object({
  locale: knowledgeLocaleSchema.optional(),
  category: knowledgeCategorySchema.optional(),
  status: z.enum(['DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED']).optional(),
  q: z.string().trim().max(120).optional().transform((value) => value || undefined),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict();

export const knowledgeHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict();

export const knowledgeIdSchema = z.string().uuid();
