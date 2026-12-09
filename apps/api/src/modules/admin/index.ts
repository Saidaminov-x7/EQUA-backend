import type { FastifyPluginAsync } from 'fastify';
import { AdminRole, Prisma, Role } from '@prisma/client';
import argon2 from 'argon2';
import { z } from 'zod';
import { requireAdminRole } from '../../lib/adminMiddleware';
import { sendSafeErrorReply } from '../../lib/safe-error-response';
import { AdminService } from './service';
import { adminUsersFilterSchema, blockUserSchema, updateSiteSettingsSchema } from './schemas';

const administrator = [requireAdminRole(AdminRole.SUPER_ADMIN, AdminRole.ADMIN)];
const superAdministrator = [requireAdminRole(AdminRole.SUPER_ADMIN)];

export const adminModule: FastifyPluginAsync = async (server) => {
  const service = (request: { server: typeof server }) => new AdminService(request.server.prisma);

  server.get('/users', { preHandler: [requireAdminRole(AdminRole.SUPER_ADMIN, AdminRole.ADMIN, AdminRole.MODERATOR, AdminRole.SUPPORT)] }, async (request, reply) => {
    const parsed = adminUsersFilterSchema.safeParse(request.query);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid query', issues: parsed.error.issues });
    const actor = await request.server.prisma.user.findUnique({ where: { id: request.user.userId }, select: { role: true, adminRole: true, isBlocked: true, isDeleted: true } });
    if (!actor || actor.isBlocked || actor.isDeleted) return reply.status(403).send({ message: 'Access denied' });
    const adminRole = actor.adminRole ?? (actor.role === Role.ADMIN ? AdminRole.ADMIN : null);
    const includePersonalData = adminRole === AdminRole.SUPER_ADMIN || adminRole === AdminRole.ADMIN;
    if (!includePersonalData && !parsed.data.search) return reply.status(403).send({ message: 'A search term is required' });
    if (!includePersonalData && (parsed.data.isStaff === true || parsed.data.role === Role.ADMIN)) return reply.status(403).send({ message: 'Access denied' });
    try { return await service(request).getUsers(parsed.data, { includePersonalData }); }
    catch (error) { return sendSafeErrorReply(request, reply, error, 'User list failed'); }
  });

  server.get('/users/export', { preHandler: administrator }, async (request, reply) => {
    const parsed = adminUsersFilterSchema.omit({ page: true, limit: true }).safeParse(request.query);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid query' });
    const users = await service(request).exportUsers(parsed.data);
    const csv = [['ID', 'Name', 'Email', 'Phone', 'Role', 'Status', 'Created At'], ...users.map((user) => [user.id, user.name, user.email, user.phone, user.role, user.isBlocked ? 'Blocked' : 'Active', user.createdAt.toISOString()])]
      .map((row) => row.map((value) => { const text = String(value ?? ''); return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; }).join(',')).join('\n');
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', 'attachment; filename="users.csv"');
    return reply.send(`\uFEFF${csv}`);
  });

  server.get<{ Params: { id: string } }>('/users/:id', { preHandler: administrator }, async (request, reply) => {
    try { return await service(request).getUserById(request.params.id); }
    catch (error) { return sendSafeErrorReply(request, reply, error, 'User lookup failed'); }
  });

  server.patch<{ Params: { id: string } }>('/users/:id/block', { preHandler: [requireAdminRole(AdminRole.SUPER_ADMIN, AdminRole.ADMIN, AdminRole.MODERATOR)] }, async (request, reply) => {
    const parsed = blockUserSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid body' });
    try {
      const user = await service(request).blockUser(request.params.id, parsed.data.reason, request.user.userId, request.ip);
      const actor = await request.server.prisma.user.findUnique({ where: { id: request.user.userId }, select: { adminRole: true } });
      if (actor?.adminRole === AdminRole.MODERATOR) return { id: user.id, name: user.name, isBlocked: user.isBlocked, blockedAt: user.blockedAt };
      return user;
    }
    catch (error) { return sendSafeErrorReply(request, reply, error, 'User update failed'); }
  });

  server.patch<{ Params: { id: string } }>('/users/:id/unblock', { preHandler: administrator }, async (request, reply) => {
    try { return await service(request).unblockUser(request.params.id, request.user.userId, request.ip); }
    catch (error) { return sendSafeErrorReply(request, reply, error, 'User update failed'); }
  });

  server.delete<{ Params: { id: string } }>('/users/:id', { preHandler: superAdministrator }, async (request, reply) => {
    if (request.params.id === request.user.userId) return reply.status(400).send({ message: 'Cannot delete the active account' });
    const target = await request.server.prisma.user.findUnique({ where: { id: request.params.id }, select: { id: true, adminRole: true } });
    if (!target) return reply.status(404).send({ message: 'User not found' });
    if (target.adminRole === AdminRole.SUPER_ADMIN) return reply.status(403).send({ message: 'Cannot delete a super administrator' });
    await request.server.prisma.user.delete({ where: { id: target.id } });
    return reply.status(204).send();
  });

  server.get<{ Params: { id: string }; Querystring: { page?: string; limit?: string; action?: string } }>('/users/:id/activity', { preHandler: administrator }, async (request) => {
    const page = Math.max(1, Number(request.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(request.query.limit) || 50));
    const where = { userId: request.params.id, ...(request.query.action ? { action: request.query.action } : {}) };
    const [items, total] = await request.server.prisma.$transaction([
      request.server.prisma.userActivityLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
      request.server.prisma.userActivityLog.count({ where }),
    ]);
    return { items, meta: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 } };
  });

  server.post<{ Params: { id: string } }>('/users/:id/restore', { preHandler: administrator }, async (request, reply) => {
    let user;
    try {
      user = await request.server.prisma.user.update({ where: { id: request.params.id }, data: { isDeleted: false, deletedAt: null }, select: { id: true, name: true, role: true, isDeleted: true } });
    } catch {
      return reply.status(404).send({ message: 'Deleted user not found' });
    }
    return { success: true, user };
  });

  server.get<{ Querystring: { type?: string; q?: string } }>('/search/quick', { preHandler: [requireAdminRole(AdminRole.SUPER_ADMIN, AdminRole.ADMIN, AdminRole.MODERATOR, AdminRole.SUPPORT)] }, async (request, reply) => {
    if (request.query.type !== 'users' || !request.query.q?.trim()) return reply.status(400).send({ message: 'A user search term is required' });
    const actor = await request.server.prisma.user.findUnique({ where: { id: request.user.userId }, select: { role: true, adminRole: true, isBlocked: true, isDeleted: true } });
    if (!actor || actor.isBlocked || actor.isDeleted) return reply.status(403).send({ message: 'Access denied' });
    const privileged = actor.adminRole === AdminRole.SUPER_ADMIN || actor.adminRole === AdminRole.ADMIN || (actor.role === Role.ADMIN && actor.adminRole === null);
    const q = request.query.q.trim();
    const rows = await request.server.prisma.user.findMany({
      where: { isDeleted: false, OR: [ { name: { contains: q, mode: 'insensitive' } }, { id: { contains: q, mode: 'insensitive' } }, ...(privileged ? [{ email: { contains: q, mode: 'insensitive' as const } }, { phone: { contains: q, mode: 'insensitive' as const } }] : [])] },
      take: 10,
      select: { id: true, name: true, role: true, ...(!privileged ? {} : { email: true, phone: true }) },
    });
    return privileged ? rows : rows.map(({ id, name, role }) => ({ id, name, role }));
  });

  server.get<{ Params: { id: string } }>('/users/:id/sessions', { preHandler: administrator }, async (request) => request.server.prisma.authSession.findMany({ where: { userId: request.params.id }, orderBy: { createdAt: 'desc' }, take: 100 }));
  server.delete<{ Params: { id: string; sessionId: string } }>('/users/:id/sessions/:sessionId', { preHandler: superAdministrator }, async (request, reply) => {
    const result = await request.server.prisma.authSession.deleteMany({ where: { id: request.params.sessionId, userId: request.params.id } });
    return result.count ? reply.status(204).send() : reply.status(404).send({ message: 'Session not found' });
  });

  server.get<{ Querystring: { userId?: string } }>('/audit-logs', { preHandler: administrator }, async (request) => request.server.prisma.auditLog.findMany({ where: request.query.userId ? { userId: request.query.userId } : {}, orderBy: { timestamp: 'desc' }, take: 200 }));
  server.delete('/audit-logs', { preHandler: superAdministrator }, async (request, reply) => {
    const query = z.object({ before: z.coerce.date() }).safeParse(request.query);
    if (!query.success) return reply.status(400).send({ message: 'A valid before date is required' });
    const result = await request.server.prisma.auditLog.deleteMany({ where: { timestamp: { lt: query.data.before } } });
    return { deleted: result.count };
  });

  server.get('/webhooks', { preHandler: superAdministrator }, async (request) => request.server.prisma.systemWebhook.findMany({ orderBy: { createdAt: 'desc' }, select: { id: true, name: true, url: true, events: true, isActive: true, createdAt: true, updatedAt: true } }));
  server.post('/webhooks', { preHandler: superAdministrator }, async (request, reply) => {
    const parsed = z.object({ name: z.string().trim().min(1).max(120), url: z.string().url().max(2048), events: z.array(z.string().trim().min(1).max(100)).min(1).max(50), secret: z.string().max(500).optional() }).strict().safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid webhook' });
    const webhook = await request.server.prisma.systemWebhook.create({ data: { ...parsed.data }, select: { id: true, name: true, url: true, events: true, isActive: true, createdAt: true, updatedAt: true } });
    return reply.status(201).send(webhook);
  });
  server.delete<{ Params: { id: string } }>('/webhooks/:id', { preHandler: superAdministrator }, async (request, reply) => {
    const deleted = await request.server.prisma.systemWebhook.deleteMany({ where: { id: request.params.id } });
    return deleted.count ? reply.status(204).send() : reply.status(404).send({ message: 'Webhook not found' });
  });

  server.get('/site-settings', { preHandler: superAdministrator }, async (request) => request.server.prisma.siteSettings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton' }, update: {} }));
  server.patch('/site-settings', { preHandler: superAdministrator }, async (request, reply) => {
    if (request.body && typeof request.body === 'object' && 'adaptiveRateLimitEnabled' in request.body) {
      return reply.status(400).send({ message: 'Configure adaptive rate limits in /admin/security/policies' });
    }
    const parsed = updateSiteSettingsSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid settings', issues: parsed.error.issues });
    const { maintenanceBypassPassword, ...data } = parsed.data;
    const hashedPassword = maintenanceBypassPassword ? await argon2.hash(maintenanceBypassPassword) : maintenanceBypassPassword;
    const settings = await request.server.prisma.siteSettings.upsert({
      where: { id: 'singleton' },
      create: { id: 'singleton', ...data, maintenanceBypassPassword: hashedPassword, updatedById: request.user.userId },
      update: { ...data, ...(maintenanceBypassPassword !== undefined ? { maintenanceBypassPassword: hashedPassword } : {}), updatedById: request.user.userId },
    });
    await request.server.redis.del('site:settings:public').catch(() => {});
    return settings;
  });
};
