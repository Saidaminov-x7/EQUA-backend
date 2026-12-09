import { describe, expect, it, vi } from 'vitest';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import { createUserRateLimit } from './userRateLimit';

function createRequest() {
  return {
    user: { userId: 'user-123' },
    ip: '203.0.113.10',
  } as unknown as FastifyRequest;
}

function createReply() {
  const send = vi.fn();
  const status = vi.fn(() => ({ send }));
  const header = vi.fn();
  return { reply: { status, header } as unknown as FastifyReply, status, send, header };
}

describe('createUserRateLimit', () => {
  it('rejects requests when Redis cannot verify the per-user limit', async () => {
    const redis = { eval: vi.fn().mockRejectedValue(new Error('private redis detail')) } as unknown as Redis;
    const { reply, status, send } = createReply();
    const handler = createUserRateLimit(() => redis, { keyPrefix: 'orders', max: 5, windowSec: 60 });

    await handler(createRequest(), reply);

    expect(status).toHaveBeenCalledWith(503);
    expect(send).toHaveBeenCalledWith({
      statusCode: 503,
      error: 'Service Unavailable',
      message: 'Защита временно недоступна. Попробуйте позже.',
    });
    expect(JSON.stringify(send.mock.calls)).not.toContain('private redis detail');
  });

  it('allows requests within the configured limit and sets the expiry once', async () => {
    const redis = { eval: vi.fn().mockResolvedValue(1) } as unknown as Redis;
    const { reply, status, send } = createReply();
    const handler = createUserRateLimit(() => redis, { keyPrefix: 'orders', max: 5, windowSec: 60 });

    await handler(createRequest(), reply);

    expect(redis.eval).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('SET', KEYS[1], 1, 'EX', ARGV[1])"),
      1,
      'ratelimit:orders:user-123',
      60,
    );
    const script = vi.mocked(redis.eval).mock.calls[0][0];
    expect(script).toContain("redis.call('TTL', KEYS[1]) == -1");
    expect(script).toContain("redis.call('SET', KEYS[1], count, 'EX', ARGV[1])");
    expect(status).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects a request after the configured limit is exceeded', async () => {
    const redis = { eval: vi.fn().mockResolvedValue(6) } as unknown as Redis;
    const { reply, status, send, header } = createReply();
    const handler = createUserRateLimit(() => redis, { keyPrefix: 'orders', max: 5, windowSec: 60 });

    await handler(createRequest(), reply);

    expect(status).toHaveBeenCalledWith(429);
    expect(header).toHaveBeenCalledWith('Retry-After', '60');
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 429 }));
  });
});
