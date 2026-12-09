import { Prisma, PrismaClient, Role } from '@prisma/client';
import argon2 from 'argon2';
import type { AdminUsersFilterDto, UpdateSiteSettingsDto } from './schemas';

export class AdminService {
  constructor(public readonly prisma: PrismaClient) {}

  private async log(adminId: string, action: string, resourceId?: string, ip?: string) {
    await this.prisma.auditLog.create({ data: { userId: adminId, action, resource: 'user', resourceId, ip } });
  }

  async getUsers(filter: AdminUsersFilterDto, options: { includePersonalData?: boolean } = {}) {
    const { page, limit, role, isBlocked, isStaff, search, dateFrom, dateTo, sortBy, sortOrder } = filter;
    const includePersonalData = options.includePersonalData ?? true;
    const clauses: Prisma.UserWhereInput[] = [];
    if (role) clauses.push({ role });
    if (isBlocked !== undefined) clauses.push({ isBlocked });
    if (isStaff === true) clauses.push({ OR: [{ role: Role.ADMIN }, { adminRole: { not: null } }] });
    if (isStaff === false) clauses.push({ role: Role.USER, adminRole: null });
    if (search) clauses.push({ OR: [
      { name: { contains: search, mode: 'insensitive' } },
      { id: { contains: search, mode: 'insensitive' } },
      ...(includePersonalData ? [{ email: { contains: search, mode: 'insensitive' as const } }, { phone: { contains: search, mode: 'insensitive' as const } }] : []),
    ] });
    if (dateFrom || dateTo) clauses.push({ createdAt: { ...(dateFrom ? { gte: new Date(dateFrom) } : {}), ...(dateTo ? { lte: new Date(`${dateTo}T23:59:59.999Z`) } : {}) } });
    const where: Prisma.UserWhereInput = { AND: clauses };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({ where, skip: (page - 1) * limit, take: limit, orderBy: { [sortBy]: sortOrder }, select: {
        id: true, name: true, ...(includePersonalData ? { email: true, phone: true, adminRole: true } : {}), role: true, verified: true, isBlocked: true, blockedAt: true, blockedReason: true, createdAt: true, avatar: true, lastLoginAt: true,
      } }),
      this.prisma.user.count({ where }),
    ]);
    const safeItems = includePersonalData ? items : items.map((user) => ({
      id: user.id,
      name: user.name,
      role: user.role,
      verified: user.verified,
      isBlocked: user.isBlocked,
      createdAt: user.createdAt,
      avatar: user.avatar,
    }));
    return { items: safeItems, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async getUserById(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: {
      id: true, name: true, email: true, phone: true, role: true, adminRole: true, verified: true, isBlocked: true,
      blockedAt: true, blockedReason: true, createdAt: true, updatedAt: true, avatar: true,
      auditLogs: { orderBy: { timestamp: 'desc' }, take: 20, select: { id: true, action: true, resource: true, timestamp: true, meta: true } },
    } });
    if (!user) throw Object.assign(new Error('User not found'), { statusCode: 404 });
    return user;
  }

  async blockUser(id: string, reason: string | undefined, adminId: string, ip?: string) {
    const target = await this.prisma.user.findUnique({ where: { id }, select: { id: true, name: true, role: true } });
    if (!target) throw Object.assign(new Error('User not found'), { statusCode: 404 });
    if (target.role === Role.ADMIN) throw Object.assign(new Error('Cannot block an administrator'), { statusCode: 403 });
    const user = await this.prisma.user.update({ where: { id }, data: { isBlocked: true, blockedAt: new Date(), blockedReason: reason }, select: { id: true, name: true, email: true, isBlocked: true, blockedAt: true } });
    await this.log(adminId, 'USER_BLOCKED', id, ip);
    return user;
  }

  async unblockUser(id: string, adminId: string, ip?: string) {
    const exists = await this.prisma.user.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw Object.assign(new Error('User not found'), { statusCode: 404 });
    const user = await this.prisma.user.update({ where: { id }, data: { isBlocked: false, blockedAt: null, blockedReason: null }, select: { id: true, name: true, email: true, isBlocked: true } });
    await this.log(adminId, 'USER_UNBLOCKED', id, ip);
    return user;
  }

  async updateUser(id: string, data: { name?: string; phone?: string; telegramId?: string; avatar?: string | null }, adminId: string, ip?: string) {
    const user = await this.prisma.user.update({ where: { id }, data: { ...data, telegramId: data.telegramId || null }, select: { id: true, name: true, email: true, phone: true, telegramId: true, role: true, adminRole: true, avatar: true } });
    await this.log(adminId, 'USER_UPDATED', id, ip);
    return user;
  }

  async updateAdminPassword(adminId: string, currentPassword: string, newPassword: string, ip?: string) {
    const admin = await this.prisma.user.findUnique({ where: { id: adminId } });
    if (!admin) throw Object.assign(new Error('Admin not found'), { statusCode: 404 });
    if (!await argon2.verify(admin.passwordHash, currentPassword)) throw Object.assign(new Error('Current password is incorrect'), { statusCode: 400 });
    await this.prisma.user.update({ where: { id: adminId }, data: { passwordHash: await argon2.hash(newPassword) } });
    await this.log(adminId, 'ADMIN_PASSWORD_CHANGED', adminId, ip);
  }

  async exportUsers(filter: Omit<AdminUsersFilterDto, 'page' | 'limit'>) {
    const { role, isBlocked, isStaff, search, dateFrom, dateTo, sortBy, sortOrder } = filter;
    const clauses: Prisma.UserWhereInput[] = [];
    if (role) clauses.push({ role });
    if (isBlocked !== undefined) clauses.push({ isBlocked });
    if (isStaff === true) clauses.push({ OR: [{ role: Role.ADMIN }, { adminRole: { not: null } }] });
    if (isStaff === false) clauses.push({ role: Role.USER, adminRole: null });
    if (search) clauses.push({ OR: [{ name: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } }, { phone: { contains: search, mode: 'insensitive' } }, { id: { contains: search, mode: 'insensitive' } }] });
    if (dateFrom || dateTo) clauses.push({ createdAt: { ...(dateFrom ? { gte: new Date(dateFrom) } : {}), ...(dateTo ? { lte: new Date(`${dateTo}T23:59:59.999Z`) } : {}) } });
    return this.prisma.user.findMany({ where: { AND: clauses }, orderBy: { [sortBy]: sortOrder }, select: { id: true, name: true, email: true, phone: true, role: true, verified: true, isBlocked: true, createdAt: true } });
  }

  async getThemeSettings() { return this.prisma.themeSettings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton' }, update: {} }); }
  async updateThemeSettings(data: { primaryColor?: string; secondaryColor?: string; backgroundColor?: string; textColor?: string; borderRadius?: string; fontFamily?: string }, adminId: string, _ip?: string) {
    return this.prisma.themeSettings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', ...data, updatedById: adminId }, update: { ...data, updatedById: adminId } });
  }
  async getAdminThemeSettings() { return this.prisma.adminThemeSettings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton' }, update: {} }); }
  async updateAdminThemeSettings(data: { primaryColor?: string; secondaryColor?: string; backgroundColor?: string; textColor?: string; borderRadius?: string; fontFamily?: string }, adminId: string, _ip?: string) {
    return this.prisma.adminThemeSettings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', ...data, updatedById: adminId }, update: { ...data, updatedById: adminId } });
  }

  async getSiteSettings() {
    return this.prisma.siteSettings.upsert({
      where: { id: 'singleton' }, create: { id: 'singleton' }, update: {},
      select: { id: true, maintenanceMode: true, maintenanceMessage: true, siteName: true, contactEmail: true, contactPhone: true, logoUrl: true, adaptiveRateLimitEnabled: true, twoFactorAuthEnabled: true, tokenRotationEnabled: true, fieldEncryptionEnabled: true, sessionQuarantineEnabled: true, thunderingHerdEnabled: true, webPushEnabled: true, openTelemetryEnabled: true, maintenancePasswordEnabled: true, updatedAt: true, updatedById: true },
    });
  }

  async updateSiteSettings(dto: UpdateSiteSettingsDto, adminId: string, ip?: string) {
    const { maintenanceBypassPassword, ...data } = dto;
    const existing = await this.prisma.siteSettings.findUnique({ where: { id: 'singleton' }, select: { maintenanceBypassPassword: true } });
    if (dto.maintenancePasswordEnabled === true && maintenanceBypassPassword == null && !existing?.maintenanceBypassPassword) {
      throw Object.assign(new Error('MAINTENANCE_PASSWORD_REQUIRED'), { statusCode: 400 });
    }
    const update = {
      ...data,
      ...(maintenanceBypassPassword !== undefined ? { maintenanceBypassPassword: maintenanceBypassPassword ? await argon2.hash(maintenanceBypassPassword) : null } : {}),
      ...(dto.maintenancePasswordEnabled === false ? { maintenanceBypassPassword: null } : {}),
      updatedById: adminId,
    };
    const settings = await this.prisma.siteSettings.upsert({
      where: { id: 'singleton' }, create: { id: 'singleton', ...update }, update,
      select: { id: true, maintenanceMode: true, maintenanceMessage: true, siteName: true, contactEmail: true, contactPhone: true, logoUrl: true, adaptiveRateLimitEnabled: true, twoFactorAuthEnabled: true, tokenRotationEnabled: true, fieldEncryptionEnabled: true, sessionQuarantineEnabled: true, thunderingHerdEnabled: true, webPushEnabled: true, openTelemetryEnabled: true, maintenancePasswordEnabled: true, updatedAt: true, updatedById: true },
    });
    await this.prisma.auditLog.create({ data: { userId: adminId, action: 'SETTINGS_UPDATED', resource: 'site-settings', ip, meta: { maintenancePasswordChanged: maintenanceBypassPassword !== undefined } as Prisma.InputJsonValue } });
    return settings;
  }
}
