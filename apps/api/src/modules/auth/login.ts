import { FastifyReply, FastifyRequest } from 'fastify';
import argon2 from 'argon2';
import { LoginDto, loginSchema } from './schemas';
import { AuthService } from './service';
import { generateTokens } from '../../lib/jwt';
import { refreshCookieOptions } from '../../lib/cookies';
import { saveAuthSession } from './sessions';
import { clearLoginFailures, isLoginTemporarilyLocked, loginFailureKey, recordLoginFailure } from './login-throttle';
import { dummyPasswordHash } from './dummy-password';
import { safeErrorLogFields } from '../../lib/safe-error-log';

export const loginHandler = async (
  request: FastifyRequest<{ Body: LoginDto }>,
  reply: FastifyReply,
) => {
  const dto = loginSchema.parse(request.body);
  try {
    const failureKey = loginFailureKey('email', dto.email, request.ip);
    if (await isLoginTemporarilyLocked(request.server.redis, failureKey)) {
      return reply.status(429).send({ message: 'Неверный email или пароль. Попробуйте позже.' });
    }
    const authService = new AuthService(request.server.prisma);

    // Поиск пользователя
    const user = await authService.findByEmail(dto.email);
    if (!user) {
      await authService.verifyPassword(await dummyPasswordHash, dto.password);
      await recordLoginFailure(request.server.redis, failureKey);
      return reply.status(401).send({ message: 'Неверный email или пароль' });
    }

    // Проверка пароля
    const isValid = await authService.verifyPassword(user.passwordHash, dto.password);
    if (!isValid) {
      await recordLoginFailure(request.server.redis, failureKey);
      return reply.status(401).send({ message: 'Неверный email или пароль' });
    }

    // Проверка блокировки
    if (user.isBlocked || user.isDeleted) {
      await recordLoginFailure(request.server.redis, failureKey);
      return reply.status(401).send({ message: 'Неверный email или пароль' });
    }
    await clearLoginFailures(request.server.redis, failureKey);

    // A valid password creates a session for every role, including administrators.
    const { accessToken, refreshToken, sessionId } = generateTokens(user, request);

    // Сохраняем хэш refreshToken и обновляем lastLoginAt
    const refreshTokenHash = await argon2.hash(refreshToken);
    await request.server.prisma.user.update({
      where: { id: user.id },
      data: { refreshTokenHash, lastLoginAt: new Date() },
    });
    await saveAuthSession(request, user.id, sessionId, refreshToken);

    // Устанавливаем refreshToken в httpOnly cookie
    reply.setCookie('refreshToken', refreshToken, refreshCookieOptions());

    try {
      const { logUserActivity } = await import('../../lib/activityLogger');
      void logUserActivity(request.server.prisma, user.id, 'LOGIN', request, {
        email: user.email,
      });
    } catch {}

    return reply.send({
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        avatar: user.avatar,
        role: user.role,
        adminRole: user.adminRole,
      },
    });
  } catch (error) {
    request.log.error({ ...safeErrorLogFields(error), requestId: request.id }, 'Authentication attempt failed');
    return reply.status(500).send({
      message: 'Ошибка авторизации на сервере',
    });
  }
};
