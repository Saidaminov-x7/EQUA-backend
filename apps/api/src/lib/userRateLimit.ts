// apps/api/src/lib/userRateLimit.ts

import { FastifyRequest, FastifyReply } from 'fastify';
import { Redis } from 'ioredis';

const INCREMENT_WITH_TTL = `
local current = redis.call('GET', KEYS[1])
if not current then
  redis.call('SET', KEYS[1], 1, 'EX', ARGV[1])
  return 1
end

local count = tonumber(current)
if not count then
  return redis.error_reply('Rate limit counter is not numeric')
end

if redis.call('TTL', KEYS[1]) == -1 then
  count = count + 1
  redis.call('SET', KEYS[1], count, 'EX', ARGV[1])
  return count
end

return redis.call('INCR', KEYS[1])
`;

export function createUserRateLimit(
  getRedis: (req: FastifyRequest) => Redis,
  opts: { keyPrefix: string; max: number; windowSec: number },
) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const identifier = request.user?.userId || request.ip || 'anonymous';
    const redis = getRedis(request);
    if (!redis) {
      return reply.status(503).send({
        statusCode: 503,
        error: 'Service Unavailable',
        message: 'Защита временно недоступна. Попробуйте позже.',
      });
    }

    const key = `ratelimit:${opts.keyPrefix}:${identifier}`;
    try {
      const count = Number(await redis.eval(INCREMENT_WITH_TTL, 1, key, opts.windowSec));
      if (count > opts.max) {
        reply.header('Retry-After', String(opts.windowSec));
        return reply.status(429).send({
          statusCode: 429,
          error: 'Too Many Requests',
          message: `Слишком много запросов. Попробуйте через ${opts.windowSec} секунд.`,
        });
      }
    } catch {
      // Do not let sensitive operations proceed when the shared quota cannot be checked.
      return reply.status(503).send({
        statusCode: 503,
        error: 'Service Unavailable',
        message: 'Защита временно недоступна. Попробуйте позже.',
      });
    }
  };
}

