// apps/api/src/lib/adminMiddleware.ts

import { FastifyReply, FastifyRequest } from 'fastify';
import { AdminRole } from '@prisma/client';
import { requireActiveAuthSession } from './active-session';

/**
 * Prehandler middleware: проверяет JWT-токен И наличие доступа к админ-панели (роль ADMIN или наличие adminRole).
 * Если токен невалиден — 401, если нет прав администрирования — 403.
 */
export const adminMiddleware = async (
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> => {
  try {
    await request.jwtVerify();
  } catch {
    reply.status(401).send({ message: 'Unauthorized' });
    return;
  }

  if (!await requireActiveAuthSession(request, reply)) return;

  // Проверяем пользователя в БД для актуальной роли и проверки блокировки
  const user = await request.server.prisma.user.findUnique({
    where: { id: request.user.userId },
    select: { id: true, role: true, adminRole: true, isBlocked: true, isDeleted: true, adminTotpEnabled: true },
  });

  if (!user || user.isBlocked || user.isDeleted) {
    return reply.status(403).send({ message: 'Access denied. Account is blocked or does not exist.' });
  }

  // Разрешаем доступ, если роль ADMIN или назначен любой adminRole
  const hasAdminAccess = user.role === 'ADMIN' || !!user.adminRole;
  if (!hasAdminAccess) {
    return reply.status(403).send({ message: 'Access denied. Admin role required.' });
  }

  const path = request.routeOptions.url || request.url.split('?')[0];
  const isTotpEnrollmentRoute = /\/admin\/totp\/(?:status|setup|enable)\/?$/.test(path);
  const verifiedMfaMethod = request.user.adminMfaMethod;
  const hasRequiredMfa = user.adminTotpEnabled === true
    ? verifiedMfaMethod === 'totp'
    : verifiedMfaMethod === 'telegram';
  if (!isTotpEnrollmentRoute && !hasRequiredMfa) {
    return reply.status(403).send({
      code: 'ADMIN_TOTP_SETUP_REQUIRED',
      message: 'Complete the required administrator two-factor authentication before accessing administrative features.',
    });
  }

  // Прикрепляем актуальные данные к request
  request.user.role = user.role;
  request.user.adminRole = user.adminRole ?? (user.role === 'ADMIN' ? AdminRole.ADMIN : null);
};

/**
 * Фабрика middleware для проверки конкретных ролей административной панели
 * @param allowedRoles Список разрешенных ролей (SUPER_ADMIN, ADMIN, MODERATOR, SUPPORT)
 */
export const requireAdminRole = (...allowedRoles: AdminRole[]) => {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    // Сначала запускаем базовую проверку админа
    await adminMiddleware(request, reply);
    if (reply.sent) return;

    const userAdminRole = request.user.adminRole as AdminRole | null;

    if (!userAdminRole || !allowedRoles.includes(userAdminRole)) {
      return reply.status(403).send({
        message: 'Access denied. You do not have sufficient permissions for this operation.',
        requiredRoles: allowedRoles,
      });
    }
  };
};
