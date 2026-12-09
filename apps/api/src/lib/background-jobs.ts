import { createHash } from 'node:crypto';
import { Queue, type JobsOptions } from 'bullmq';
import Redis from 'ioredis';

export const backgroundJobNames = {
  imageProcessing: 'image-processing',
  notification: 'notification',
} as const;

export type BackgroundJobName = typeof backgroundJobNames[keyof typeof backgroundJobNames];

export const defaultBackgroundJobOptions: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { count: 1_000 },
  removeOnFail: { count: 5_000 },
};

export function createBackgroundJobId(name: BackgroundJobName, idempotencyKey: string): string {
  if (!idempotencyKey.trim() || idempotencyKey.length > 256) throw new Error('Invalid idempotency key');
  const fingerprint = createHash('sha256').update(`${name}:${idempotencyKey}`).digest('hex');
  return `${name}:${fingerprint}`;
}

export function createBackgroundQueue(name: BackgroundJobName, redisUrl: string): Queue {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: true });
  return new Queue(name, { connection, defaultJobOptions: defaultBackgroundJobOptions });
}
