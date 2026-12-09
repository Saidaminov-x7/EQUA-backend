import {
  collectDefaultMetrics,
  Counter,
  Histogram,
  Registry,
} from '@prometheus-io/client';
import type { FastifyRequest } from 'fastify';

const serviceName = 'backend';
const release = process.env.SENTRY_RELEASE
  || process.env.RAILWAY_GIT_COMMIT_SHA
  || process.env.GIT_COMMIT_SHA
  || 'unknown';

export const metricsRegistry = new Registry();
metricsRegistry.setDefaultLabels({
  service: serviceName,
  environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'unknown',
  release,
});

collectDefaultMetrics({ register: metricsRegistry, prefix: 'equa_' });

const requestCount = new Counter({
  name: 'equa_http_requests_total',
  help: 'HTTP requests completed by this API process.',
  labelNames: ['method', 'route', 'status_code'] as const,
  registers: [metricsRegistry],
});

const requestDuration = new Histogram({
  name: 'equa_http_request_duration_seconds',
  help: 'HTTP response duration in seconds for this API process.',
  labelNames: ['method', 'route', 'status_code'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [metricsRegistry],
});

const requestStarts = new WeakMap<FastifyRequest, number>();

export function startRequestMetric(request: FastifyRequest): void {
  requestStarts.set(request, performance.now());
}

export function recordRequestMetric(request: FastifyRequest, statusCode: number): void {
  const startedAt = requestStarts.get(request);
  requestStarts.delete(request);

  const labels = {
    method: request.method,
    // Fastify's route template prevents user IDs and query values becoming labels.
    route: request.routeOptions.url || 'unmatched',
    status_code: String(statusCode),
  };
  requestCount.inc(labels);

  if (startedAt !== undefined) {
    requestDuration.observe(labels, Math.max(0, performance.now() - startedAt) / 1000);
  }
}

export async function getRequestMetricsSnapshot() {
  return metricsRegistry.getMetricsAsJSON();
}

export function resetRequestMetricsForTest(): void {
  requestCount.reset();
  requestDuration.reset();
}
