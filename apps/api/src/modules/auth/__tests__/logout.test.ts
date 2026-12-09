import Fastify from 'fastify';
import { fastifyCookie } from '@fastify/cookie';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyRefreshToken } from '../../../lib/jwt';
import { getRefreshTokenBlacklistKey } from '../../../lib/refresh-token-key';
import { logoutHandler } from '../logout';

vi.mock('../../../lib/jwt', () => ({ verifyRefreshToken: vi.fn() }));

describe('logout refresh-token revocation', () => {
  beforeEach(() => vi.mocked(verifyRefreshToken).mockReset());

  it('writes only a fingerprint-keyed revocation to Redis', async () => {
    const token = 'opaque-refresh-token';
    vi.mocked(verifyRefreshToken).mockReturnValue({ userId: 'user-id' });
    const redis = { set: vi.fn(async () => 'OK') };
    const app = Fastify();
    app.decorate('redis', redis as never);
    app.decorate('prisma', {} as never);
    await app.register(fastifyCookie);
    app.post('/auth/logout', logoutHandler);
    await app.ready();

    const response = await app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: { cookie: `refreshToken=${token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(redis.set).toHaveBeenCalledWith(getRefreshTokenBlacklistKey(token), '1', 'EX', 7 * 24 * 60 * 60);
    expect(redis.set).not.toHaveBeenCalledWith(`bl:${token}`, expect.anything(), expect.anything(), expect.anything(), expect.anything());
    await app.close();
  });
});
