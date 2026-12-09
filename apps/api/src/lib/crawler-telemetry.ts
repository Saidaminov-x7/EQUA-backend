import type { Redis } from 'ioredis';
import { classifyCrawlerClaim, type CrawlerClaim } from './crawler-claim';

const RETENTION_SECONDS = 31 * 24 * 60 * 60;
const INCREMENT = `
redis.call('HINCRBY', KEYS[1], ARGV[1], 1)
redis.call('HINCRBY', KEYS[1], 'total', 1)
if ARGV[2] == '1' then redis.call('HINCRBY', KEYS[1], 'rateLimited', 1) end
if redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], ARGV[3]) end
return 1`;
const FIELDS = ['total', 'rateLimited', 'OAI_SEARCH', 'GPT', 'CHATGPT_USER', 'GOOGLE', 'BING', 'CLAUDE_SEARCH', 'CLAUDE_USER', 'PERPLEXITY_SEARCH', 'PERPLEXITY_USER', 'OTHER_BOT', 'UNCLASSIFIED'] as const;

export function telemetryKey(day: string): string { return `equa:security:api-traffic:v1:${day}`; }
export function frontendTelemetryKey(day: string): string { return `equa:security:frontend-traffic:v1:${day}`; }

export function sanitizeTelemetryCounts(counts: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const field of FIELDS) {
    const value = counts[field];
    if (value !== undefined && /^(0|[1-9]\d{0,15})$/.test(value) && Number.isSafeInteger(Number(value))) result[field] = value;
  }
  return result;
}

/** Aggregates API requests only; does not retain IPs, paths or user-agent strings. */
export async function recordCrawlerTelemetry(redis: Redis, userAgent: string | undefined, statusCode: number, now = new Date()): Promise<void> {
  const day = now.toISOString().slice(0, 10);
  const { claim } = classifyCrawlerClaim(userAgent);
  await redis.eval(INCREMENT, 1, telemetryKey(day), claim, statusCode === 429 ? '1' : '0', String(RETENTION_SECONDS));
}

/** Stores only a validated crawler claim from the authenticated frontend bridge. */
export async function recordFrontendTrafficClaim(redis: Redis, claim: CrawlerClaim, now = new Date()): Promise<void> {
  const day = now.toISOString().slice(0, 10);
  await redis.eval(INCREMENT, 1, frontendTelemetryKey(day), claim, '0', String(RETENTION_SECONDS));
}

/** Bound monitoring work and avoid delaying a response when Redis is unavailable. */
export function createCrawlerTelemetryRecorder(redis: Redis, onFailure: () => void, maxPending = 128) {
  let pending = 0;
  let lastWarning = 0;
  const warn = () => {
    const now = Date.now();
    if (now - lastWarning >= 60_000) { lastWarning = now; onFailure(); }
  };
  return (userAgent: string | undefined, statusCode: number): void => {
    if (redis.status !== 'ready' || pending >= maxPending) { warn(); return; }
    pending += 1;
    void recordCrawlerTelemetry(redis, userAgent, statusCode)
      .catch(warn)
      .finally(() => { pending -= 1; });
  };
}
