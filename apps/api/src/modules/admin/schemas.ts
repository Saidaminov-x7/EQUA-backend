import { z } from 'zod';
import { Role } from '@prisma/client';

export const adminUsersFilterSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  role: z.nativeEnum(Role).optional(),
  isBlocked: z.coerce.boolean().optional(),
  isStaff: z.coerce.boolean().optional(),
  search: z.string().trim().max(200).optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  sortBy: z.enum(['createdAt', 'name', 'email']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});
export type AdminUsersFilterDto = z.infer<typeof adminUsersFilterSchema>;

export const blockUserSchema = z.object({ reason: z.string().trim().min(3).max(500).optional() }).strict();

export const updateSiteSettingsSchema = z.object({
  maintenanceMode: z.boolean().optional(),
  maintenanceMessage: z.string().max(500).nullable().optional(),
  siteName: z.string().trim().min(2).max(100).optional(),
  contactEmail: z.union([z.string().email(), z.literal('')]).optional(),
  contactPhone: z.union([z.string().max(30), z.literal('')]).optional(),
  logoUrl: z.string().url().nullable().optional(),
  adaptiveRateLimitEnabled: z.boolean().optional(),
  twoFactorAuthEnabled: z.boolean().optional(),
  tokenRotationEnabled: z.boolean().optional(),
  fieldEncryptionEnabled: z.boolean().optional(),
  sessionQuarantineEnabled: z.boolean().optional(),
  thunderingHerdEnabled: z.boolean().optional(),
  webPushEnabled: z.boolean().optional(),
  openTelemetryEnabled: z.boolean().optional(),
  maintenancePasswordEnabled: z.boolean().optional(),
  maintenanceBypassPassword: z.string().trim().min(12).max(100).nullable().optional(),
}).strict();
export type UpdateSiteSettingsDto = z.infer<typeof updateSiteSettingsSchema>;
