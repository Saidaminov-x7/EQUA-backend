import Fastify from 'fastify';
import { fastifyCookie } from '@fastify/cookie';
import argon2 from 'argon2';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateTokens, verifyRefreshToken } from '../../../lib/jwt';
import { getRefreshTokenBlacklistKey } from '../../../lib/refresh-token-key';
import { refreshHandler } from '../refresh';

vi.mock('../../../lib/jwt', () => ({
  generateTokens: vi.fn(),
  verifyRefreshToken: vi.fn(),
}));
vi.mock('argon2', () => ({
  default: { hash: vi.fn(), verify: vi.fn() },
}));
vi.mock('../sessions', () => ({ saveAuthSession: vi.fn() }));

describe('refresh session validation', () => {
  beforeEach(() => {
    vi.mocked(verifyRefreshToken).mockReset();
    vi.mocked(argon2.verify).mockReset();
    vi.mocked(argon2.hash).mockReset();
    vi.mocked(generateTokens).mockReset();
  });

  it('rejects a revoked or missing per-device session without falling back to the user hash', async () => {
    vi.mocked(verifyRefreshToken).mockReturnValue({
      userId: 'user-id',
      sessionId: 'revoked-session',
    });
    const app = Fastify();
    const user = {
      id: 'user-id',
      role: 'USER',
      adminRole: null,
      isBlocked: false,
      isDeleted: false,
      refreshTokenHash: 'global-hash-for-this-same-token',
    };
    const prisma = {
      user: {
        findUnique: vi.fn(async () => user),
        update: vi.fn(),
      },
      authSession: { findFirst: vi.fn(async () => null) },
    };
    const redis = { get: vi.fn(async () => null) };
    app.decorate('prisma', prisma as never);
    app.decorate('redis', redis as never);
    await app.register(fastifyCookie);
    app.post('/auth/refresh', refreshHandler);
    await app.ready();

    const response = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      headers: { cookie: 'refreshToken=opaque-refresh-token' },
    });

    expect(response.statusCode).toBe(401);
    expect(redis.get).toHaveBeenCalledWith(getRefreshTokenBlacklistKey('opaque-refresh-token'));
    expect(prisma.authSession.findFirst).toHaveBeenCalledOnce();
    expect(argon2.verify).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
    await app.close();
  });

  it('continues honoring raw-key revocations written before the key-format migration', async () => {
    const token = 'legacy-refresh-token';
    vi.mocked(verifyRefreshToken).mockReturnValue({ userId: 'user-id' });
    const app = Fastify();
    const redis = {
      get: vi.fn(async (key: string) => key === `bl:${token}` ? '1' : null),
    };
    app.decorate('redis', redis as never);
    app.decorate('prisma', {} as never);
    await app.register(fastifyCookie);
    app.post('/auth/refresh', refreshHandler);
    await app.ready();

    const response = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      headers: { cookie: `refreshToken=${token}` },
    });

    expect(response.statusCode).toBe(401);
    expect(redis.get).toHaveBeenNthCalledWith(1, getRefreshTokenBlacklistKey(token));
    expect(redis.get).toHaveBeenNthCalledWith(2, `bl:${token}`);
    await app.close();
  });

  it('rotates a session refresh hash with one atomic compare-and-swap', async () => {
    const token = 'session-refresh-token';
    const sessionId = 'session-id';
    vi.mocked(verifyRefreshToken).mockReturnValue({ userId: 'user-id', sessionId });
    vi.mocked(argon2.verify).mockResolvedValue(true);
    vi.mocked(argon2.hash).mockResolvedValue('new-refresh-hash');
    vi.mocked(generateTokens).mockReturnValue({
      accessToken: 'new-access-token',
      refreshToken: 'new-refresh-token',
      sessionId,
    } as never);

    const app = Fastify();
    const sessionUpdate = vi.fn(async () => ({ count: 1 }));
    const userUpdateMany = vi.fn();
    const userUpdate = vi.fn();
    const user = {
      id: 'user-id', role: 'USER', adminRole: null, isBlocked: false, isDeleted: false,
      lastLoginAt: new Date(), refreshTokenHash: 'legacy-user-hash',
    };
    app.decorate('redis', { get: vi.fn(async () => null) } as never);
    app.decorate('prisma', {
      user: { findUnique: vi.fn(async () => user), update: userUpdate, updateMany: userUpdateMany },
      authSession: {
        findFirst: vi.fn(async () => ({ id: sessionId, refreshTokenHash: 'old-session-hash' })),
        updateMany: sessionUpdate,
      },
    } as never);
    await app.register(fastifyCookie);
    app.post('/auth/refresh', refreshHandler);
    await app.ready();

    const response = await app.inject({
      method: 'POST', url: '/auth/refresh',
      headers: { cookie: `refreshToken=${token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(sessionUpdate).toHaveBeenCalledOnce();
    expect(sessionUpdate).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: sessionId,
        userId: user.id,
        refreshTokenHash: 'old-session-hash',
        revokedAt: null,
      }),
      data: expect.objectContaining({ refreshTokenHash: 'new-refresh-hash' }),
    }));
    expect(userUpdate).not.toHaveBeenCalled();
    expect(userUpdateMany).not.toHaveBeenCalled();
    expect(response.headers['set-cookie']).toContain('refreshToken=new-refresh-token');
    await app.close();
  });

  it('revokes the session if another refresh request already won the hash swap', async () => {
    const token = 'replayed-session-refresh-token';
    const sessionId = 'session-id';
    vi.mocked(verifyRefreshToken).mockReturnValue({ userId: 'user-id', sessionId });
    vi.mocked(argon2.verify).mockResolvedValue(true);
    vi.mocked(argon2.hash).mockResolvedValue('new-refresh-hash');
    vi.mocked(generateTokens).mockReturnValue({
      accessToken: 'new-access-token',
      refreshToken: 'new-refresh-token',
      sessionId,
    } as never);

    const app = Fastify();
    const user = {
      id: 'user-id', role: 'USER', adminRole: null, isBlocked: false, isDeleted: false,
      lastLoginAt: new Date(), refreshTokenHash: 'legacy-user-hash',
    };
    const sessionUpdate = vi.fn(async ({ where }: { where: { refreshTokenHash?: string } }) => ({
      // The compare-and-swap fails, then the follow-up revocation matches the active session.
      count: where.refreshTokenHash ? 0 : 1,
    }));
    app.decorate('redis', { get: vi.fn(async () => null) } as never);
    app.decorate('prisma', {
      user: { findUnique: vi.fn(async () => user), update: vi.fn(), updateMany: vi.fn() },
      authSession: {
        findFirst: vi.fn(async () => ({ id: sessionId, refreshTokenHash: 'old-session-hash' })),
        updateMany: sessionUpdate,
      },
    } as never);
    await app.register(fastifyCookie);
    app.post('/auth/refresh', refreshHandler);
    await app.ready();

    const response = await app.inject({
      method: 'POST', url: '/auth/refresh',
      headers: { cookie: `refreshToken=${token}` },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ message: 'Refresh token reuse detected' });
    expect(sessionUpdate).toHaveBeenCalledTimes(2);
    expect(sessionUpdate.mock.calls[1][0]).toMatchObject({
      where: { id: sessionId, userId: user.id, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(response.headers['set-cookie']).toBeUndefined();
    await app.close();
  });
});
