import { describe, expect, it } from 'vitest';
import { Redis } from 'ioredis';
import { recordCrawlerTelemetry, telemetryKey } from './crawler-telemetry';

const port = process.env.EQUA_TEST_REDIS_PORT;
describe.skipIf(port !== '56438')('isolated Redis telemetry integration', () => {
  it('atomically increments fixed fields and sets retention', async () => {
    const redis = new Redis({ host: '127.0.0.1', port: 56438, maxRetriesPerRequest: 1 });
    const now = new Date('2030-01-01T12:00:00Z');
    const key = telemetryKey('2030-01-01');
    try {
      await Promise.all(Array.from({ length: 10 }, () => recordCrawlerTelemetry(redis, 'OAI-SearchBot/1.0', 429, now)));
      expect(await redis.hgetall(key)).toEqual({ total: '10', OAI_SEARCH: '10', rateLimited: '10' });
      const ttl = await redis.ttl(key);
      expect(ttl).toBeGreaterThan(30 * 86400);
      expect(ttl).toBeLessThanOrEqual(31 * 86400);
    } finally {
      await redis.quit();
    }
  });
});
