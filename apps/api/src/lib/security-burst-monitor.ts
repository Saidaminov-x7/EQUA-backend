import { createHash, createHmac } from 'node:crypto';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { writeSecurityIncident, type SecurityIncident } from './security-incident';

export const SECURITY_BURST_THRESHOLD = 10;
export const SECURITY_BURST_WINDOW_SECONDS = 5 * 60;
export const SECURITY_BURST_DEDUP_SECONDS = 60 * 60;

type MonitoredCategory = Extract<SecurityIncident['category'], 'AUTHENTICATION_FAILURES' | 'RATE_LIMIT_TRIGGERS'>;

type Input = {
  redis: Redis;
  prisma: FastifyInstance['prisma'];
  logger: FastifyBaseLogger;
  category: MonitoredCategory;
  routeTemplate: string;
  sourceIp: string;
  fingerprintSecret: string;
};

export async function monitorSecurityBurst(input: Input): Promise<void> {
  if (!/^\/[A-Za-z0-9_:/-]{1,180}$/.test(input.routeTemplate)) return;
  const fingerprintKey = createHmac('sha256', input.fingerprintSecret)
    .update('equa-security-monitor-ip-fingerprint-v1')
    .digest();
  const sourceFingerprint = createHmac('sha256', fingerprintKey).update(input.sourceIp).digest('hex');
  const routeFingerprint = createHash('sha256').update(input.routeTemplate).digest('hex');
  const key = `equa:v1:security:burst:${input.category}:${sourceFingerprint}:${routeFingerprint}`;
  try {
    const count = Number(await input.redis.eval(
      "local count = redis.call('INCR', KEYS[1]); if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]); end; return count",
      1,
      key,
      String(SECURITY_BURST_WINDOW_SECONDS),
    ));
    if (!Number.isSafeInteger(count) || count < SECURITY_BURST_THRESHOLD) return;

    const alertKey = `${key}:alert`;
    const claimed = await input.redis.set(alertKey, '1', 'EX', SECURITY_BURST_DEDUP_SECONDS, 'NX');
    if (claimed !== 'OK') return;
    await writeSecurityIncident(input.prisma, input.logger, {
      category: input.category,
      routeTemplate: input.routeTemplate,
      threshold: SECURITY_BURST_THRESHOLD,
      windowSeconds: SECURITY_BURST_WINDOW_SECONDS,
      triggerKey: `${alertKey}:${Math.floor(Date.now() / (SECURITY_BURST_DEDUP_SECONDS * 1000))}`,
    });
  } catch {
    input.logger.warn({ event: 'security_monitor_unavailable', category: input.category }, 'Security monitoring failed open');
  }
}
