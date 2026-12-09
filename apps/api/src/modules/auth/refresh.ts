// apps/api/src/modules/auth/refresh.ts

import { FastifyReply, FastifyRequest } from 'fastify';
import argon2 from 'argon2';
import { generateTokens, verifyRefreshToken } from '../../lib/jwt';
import { refreshCookieOptions } from '../../lib/cookies';
import { getRefreshTokenBlacklistKey } from '../../lib/refresh-token-key';

const refreshTokenTtlSeconds = 7 * 24 * 60 * 60;

async function revokeActiveSession(request: FastifyRequest, userId: string, sessionId: string): Promise<void> {
  await request.server.prisma.authSession.updateMany({
    where: { id: sessionId, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export const refreshHandler = async (
  request: FastifyRequest,
  reply: FastifyReply,
) => {
  const refreshToken = request.cookies?.refreshToken;

  if (!refreshToken) {
    return reply.status(401).send({ message: 'No refresh token provided' });
  }

  try {
    const decoded = verifyRefreshToken(refreshToken);
    if (!decoded?.userId) {
      return reply.status(401).send({ message: 'Invalid refresh token' });
    }

    const fingerprintKey = getRefreshTokenBlacklistKey(refreshToken);
    const isBlacklisted = (await request.server.redis.get(fingerprintKey))
      // Honor existing logout revocations until their seven-day TTL expires.
      || (await request.server.redis.get(`bl:${refreshToken}`));
    if (isBlacklisted) {
      if (decoded.sessionId) await revokeActiveSession(request, decoded.userId, decoded.sessionId);
      return reply.status(401).send({ message: 'Token has been revoked' });
    }

    const user = await request.server.prisma.user.findUnique({
      where: { id: decoded.userId },
    });
    if (!user) {
      return reply.status(401).send({ message: 'User not found' });
    }

    if (user.isBlocked || user.isDeleted) {
      return reply.status(403).send({ message: 'User account is blocked' });
    }

    const session = decoded.sessionId ? await request.server.prisma.authSession.findFirst({
      where: { id: decoded.sessionId, userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
    }) : null;

    if (decoded.sessionId && !session) {
      return reply.status(401).send({ message: 'Invalid refresh token' });
    }

    // Legacy tokens without a session id remain valid only while their global hash exists.
    const expectedHash = decoded.sessionId ? session?.refreshTokenHash : user.refreshTokenHash;
    if (!expectedHash || !(await argon2.verify(expectedHash, refreshToken))) {
      request.log.warn({ userId: user.id }, 'Refresh token does not match stored hash');
      // A signed, session-bound token that no longer matches the active hash
      // has already been rotated or replayed. Revoke that token family.
      if (decoded.sessionId && session) await revokeActiveSession(request, user.id, decoded.sessionId);
      return reply.status(401).send({ message: 'Invalid refresh token' });
    }

    const { accessToken, refreshToken: newRefreshToken, sessionId } = generateTokens(
      user,
      request,
      decoded.sessionId,
      decoded.adminMfaMethod,
    );
    const newRefreshTokenHash = await argon2.hash(newRefreshToken);

    if (decoded.sessionId) {
      // Compare-and-swap makes rotation single-use across concurrent API workers.
      // The old hash can be replaced only once while the session is still active.
      const rotated = await request.server.prisma.authSession.updateMany({
        where: {
          id: sessionId,
          userId: user.id,
          revokedAt: null,
          expiresAt: { gt: new Date() },
          refreshTokenHash: expectedHash,
        },
        data: {
          refreshTokenHash: newRefreshTokenHash,
          lastSeenAt: new Date(),
          expiresAt: new Date(Date.now() + refreshTokenTtlSeconds * 1000),
        },
      });

      if (!rotated.count) {
        await revokeActiveSession(request, user.id, sessionId);
        return reply.status(401).send({ message: 'Refresh token reuse detected' });
      }
    } else {
      // Backward-compatible CAS for pre-session refresh tokens.
      const rotated = await request.server.prisma.user.updateMany({
        where: { id: user.id, refreshTokenHash: expectedHash },
        data: { refreshTokenHash: newRefreshTokenHash, lastLoginAt: user.lastLoginAt },
      });
      if (!rotated.count) {
        return reply.status(401).send({ message: 'Refresh token reuse detected' });
      }
    }

    reply.setCookie('refreshToken', newRefreshToken, refreshCookieOptions());

    return reply.send({ accessToken });
  } catch {
    return reply.status(401).send({ message: 'Invalid or expired refresh token' });
  }
};
