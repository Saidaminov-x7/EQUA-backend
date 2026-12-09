import { describe, expect, it, vi } from 'vitest';
import type { Redis } from 'ioredis';
import { createCrawlerTelemetryRecorder, frontendTelemetryKey, recordFrontendTrafficClaim, recordCrawlerTelemetry, sanitizeTelemetryCounts, telemetryKey } from './crawler-telemetry';

describe('API crawler telemetry', () => {
  it('returns only valid bounded known counters', () => {
    expect(sanitizeTelemetryCounts({ total: '42', GPT: '-1', OAI_SEARCH: '3', secret: 'sensitive', BING: '9999999999999999' })).toEqual({ total: '42', OAI_SEARCH: '3' });
  });
  it('stores only a bounded claim, day and rate-limit flag with retention', async () => {
    const redis = { eval: vi.fn().mockResolvedValue(1) } as unknown as Redis;
    await recordCrawlerTelemetry(redis, 'OAI-SearchBot/1.0 private-token', 429, new Date('2026-11-20T12:00:00Z'));
    expect(redis.eval).toHaveBeenCalledWith(expect.stringContaining("redis.call('EXPIRE'"), 1, telemetryKey('2026-11-20'), 'OAI_SEARCH', '1', String(31 * 86400));
    expect(JSON.stringify(vi.mocked(redis.eval).mock.calls)).not.toContain('private-token');
  });

  it('counts unclassified clients without recording their header', async () => {
    const redis = { eval: vi.fn().mockResolvedValue(1) } as unknown as Redis;
    await recordCrawlerTelemetry(redis, 'private-user-agent', 200, new Date('2026-11-20T00:00:00Z'));
    expect(redis.eval).toHaveBeenCalledWith(expect.any(String), 1, telemetryKey('2026-11-20'), 'UNCLASSIFIED', '0', expect.any(String));
    expect(JSON.stringify(vi.mocked(redis.eval).mock.calls)).not.toContain('private-user-agent');
  });

  it('drops telemetry while Redis is unavailable without blocking or flooding warnings', () => {
    const redis = { status: 'reconnecting', eval: vi.fn() } as unknown as Redis;
    const warning = vi.fn();
    const record = createCrawlerTelemetryRecorder(redis, warning);
    record('GPTBot', 200);
    record('GPTBot', 200);
    expect(redis.eval).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledTimes(1);
  });

  it('bounds pending writes instead of queueing unbounded work', () => {
    const redis = { status: 'ready', eval: vi.fn(() => new Promise(() => {})) } as unknown as Redis;
    const warning = vi.fn();
    const record = createCrawlerTelemetryRecorder(redis, warning, 1);
    record('GPTBot', 200);
    record('GPTBot', 429);
    expect(redis.eval).toHaveBeenCalledTimes(1);
    expect(warning).toHaveBeenCalledTimes(1);
  });

  it('stores frontend claims as bounded daily aggregates without accepting raw user agents', async () => {
    const evalSpy = vi.fn().mockResolvedValue(1);
    const redis = { eval: evalSpy } as never;
    await recordFrontendTrafficClaim(redis, 'GPT', new Date('2026-11-20T12:00:00.000Z'));
    expect(evalSpy).toHaveBeenCalledWith(expect.stringContaining("redis.call('EXPIRE'"), 1, frontendTelemetryKey('2026-11-20'), 'GPT', '0', String(31 * 86400));
  });
});
