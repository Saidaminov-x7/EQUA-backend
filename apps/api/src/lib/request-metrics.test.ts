import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getRequestMetricsSnapshot,
  recordRequestMetric,
  resetRequestMetricsForTest,
  startRequestMetric,
} from './request-metrics';

describe('request metrics', () => {
  afterEach(() => resetRequestMetricsForTest());

  it('uses route templates and status labels without recording request IDs', async () => {
    const app = Fastify();
    app.addHook('onRequest', async (request) => startRequestMetric(request));
    app.addHook('onResponse', async (request, reply) => recordRequestMetric(request, reply.statusCode));
    app.get('/users/:id', async () => ({ ok: true }));
    await app.ready();

    const response = await app.inject({ method: 'GET', url: '/users/private-user-id' });
    const metrics = await getRequestMetricsSnapshot();
    const requestMetric = metrics.find((metric) => metric.name === 'equa_http_requests_total');

    expect(response.statusCode).toBe(200);
    expect(requestMetric?.values).toEqual(expect.arrayContaining([
      expect.objectContaining({
        labels: expect.objectContaining({ method: 'GET', route: '/users/:id', status_code: '200' }),
        value: 1,
      }),
    ]));
    expect(JSON.stringify(requestMetric)).not.toContain('private-user-id');
    await app.close();
  });
});
