import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';

const enabled = process.env.RUN_TESTCONTAINERS === '1';
const suite = enabled ? describe : describe.skip;

suite('isolated PostgreSQL and Redis containers', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let prisma: PrismaClient;
  let redis: Redis;

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([
      new PostgreSqlContainer('postgres:16-alpine').start(),
      new RedisContainer('redis:7-alpine').start(),
    ]);
    prisma = new PrismaClient({ datasources: { db: { url: postgres.getConnectionUri() } } });
    redis = new Redis(redisContainer.getConnectionUrl());
    await Promise.all([prisma.$connect(), redis.ping()]);
  }, 120_000);

  afterAll(async () => {
    await Promise.allSettled([prisma?.$disconnect(), redis?.quit()]);
    await Promise.allSettled([postgres?.stop(), redisContainer?.stop()]);
  }, 30_000);

  it('connects only to temporary containerized PostgreSQL and Redis instances', async () => {
    const rows = await prisma.$queryRaw<Array<{ ok: number }>>`SELECT 1 AS ok`;
    await redis.set('equa:testcontainers:probe', 'ok', 'EX', 10);

    expect(rows[0]?.ok).toBe(1);
    expect(await redis.get('equa:testcontainers:probe')).toBe('ok');
  });
});

if (!enabled) {
  console.info('Testcontainers suite skipped. Run with RUN_TESTCONTAINERS=1 and a working Docker daemon.');
}
