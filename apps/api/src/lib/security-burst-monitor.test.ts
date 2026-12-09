import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { monitorSecurityBurst, SECURITY_BURST_THRESHOLD, SECURITY_BURST_WINDOW_SECONDS } from './security-burst-monitor';

const { prisma, logger, redis } = vi.hoisted(() => ({
  prisma: {
    securityIncident: { createMany: vi.fn() },
    auditLog: { create: vi.fn() },
    adminNotification: { create: vi.fn() },
  },
  logger: { warn: vi.fn() },
  redis: { eval: vi.fn(), set: vi.fn() },
}));

afterEach(() => vi.clearAllMocks());

describe('security burst monitor', () => {
  const input = {
    redis: redis as never,
    prisma: prisma as never,
    logger: logger as never,
    category: 'RATE_LIMIT_TRIGGERS' as const,
    routeTemplate: '/api/v1/orders',
    sourceIp: '198.51.100.20',
    fingerprintSecret: 'a-test-only-secret-that-is-long-enough-for-hmac',
  };

  it('writes one deduplicated incident after the bounded threshold', async () => {
    redis.eval.mockResolvedValueOnce(SECURITY_BURST_THRESHOLD);
    redis.set.mockResolvedValueOnce('OK');
    prisma.securityIncident.createMany.mockResolvedValueOnce({ count: 1 });

    await monitorSecurityBurst(input);

    expect(redis.eval).toHaveBeenCalledWith(expect.any(String), 1, expect.stringContaining('RATE_LIMIT_TRIGGERS'), String(SECURITY_BURST_WINDOW_SECONDS));
    const redisKey = redis.eval.mock.calls[0][2] as string;
    const fingerprintKey = createHmac('sha256', input.fingerprintSecret).update('equa-security-monitor-ip-fingerprint-v1').digest();
    expect(redisKey).toContain(createHmac('sha256', fingerprintKey).update(input.sourceIp).digest('hex'));
    expect(redisKey).not.toContain(input.sourceIp);
    expect(redis.set).toHaveBeenCalledWith(expect.stringContaining(':alert'), '1', 'EX', 3600, 'NX');
    expect(prisma.securityIncident.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({
      category: 'RATE_LIMIT_TRIGGERS',
      routeTemplate: '/api/v1/orders',
      threshold: SECURITY_BURST_THRESHOLD,
      windowSeconds: SECURITY_BURST_WINDOW_SECONDS,
    })], skipDuplicates: true });
    expect(JSON.stringify(prisma.securityIncident.createMany.mock.calls)).not.toContain(input.sourceIp);
  });

  it('does not write incidents below threshold or when the dedupe key is already claimed', async () => {
    redis.eval.mockResolvedValueOnce(SECURITY_BURST_THRESHOLD - 1);
    await monitorSecurityBurst(input);
    expect(prisma.securityIncident.createMany).not.toHaveBeenCalled();

    redis.eval.mockResolvedValueOnce(SECURITY_BURST_THRESHOLD);
    redis.set.mockResolvedValueOnce(null);
    await monitorSecurityBurst(input);
    expect(prisma.securityIncident.createMany).not.toHaveBeenCalled();
  });

  it('ignores an unsafe route template without querying Redis', async () => {
    await monitorSecurityBurst({ ...input, routeTemplate: '/api/orders?token=secret' });
    expect(redis.eval).not.toHaveBeenCalled();
  });
});
