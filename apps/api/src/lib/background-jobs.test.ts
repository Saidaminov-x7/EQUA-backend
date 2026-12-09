import { describe, expect, it } from 'vitest';
import { createBackgroundJobId, defaultBackgroundJobOptions } from './background-jobs';

describe('background job safety defaults', () => {
  it('hashes idempotency keys instead of putting raw identifiers in queue job ids', () => {
    const jobId = createBackgroundJobId('notification', 'private-event-identifier');
    expect(jobId).toMatch(/^notification:[a-f0-9]{64}$/);
    expect(jobId).not.toContain('private-event-identifier');
    expect(createBackgroundJobId('notification', 'private-event-identifier')).toBe(jobId);
  });

  it('sets bounded retries, exponential backoff, and bounded retention', () => {
    expect(defaultBackgroundJobOptions).toMatchObject({
      attempts: 3,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: { count: 1_000 },
      removeOnFail: { count: 5_000 },
    });
  });

  it('rejects empty or unbounded idempotency keys', () => {
    expect(() => createBackgroundJobId('notification', ' ')).toThrow('Invalid idempotency key');
    expect(() => createBackgroundJobId('notification', 'x'.repeat(257))).toThrow('Invalid idempotency key');
  });
});
