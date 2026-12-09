import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { crawlerPolicyPublicModule } from './crawler-policy-public';

const apps: ReturnType<typeof Fastify>[] = [];

async function makeApp(policy: { publicCrawlerDiscoveryEnabled: boolean } | null) {
  const app = Fastify();
  apps.push(app);
  app.decorate('prisma', {
    securityPolicyState: { findUnique: vi.fn(async () => policy) },
  } as never);
  await app.register(crawlerPolicyPublicModule, { prefix: '/public' });
  await app.ready();
  return app;
}

afterEach(async () => Promise.all(apps.splice(0).map((app) => app.close())));

describe('public robots policy endpoint', () => {
  it('returns only the effective crawler discovery flag with a bounded shared cache', async () => {
    const app = await makeApp({ publicCrawlerDiscoveryEnabled: true });
    const response = await app.inject({ method: 'GET', url: '/public/robots-policy' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ publicCrawlerDiscoveryEnabled: true });
    expect(response.headers['cache-control']).toContain('s-maxage=30');
    expect(JSON.stringify(response.json())).not.toMatch(/actor|user|audit|revision|secret/i);
  });

  it('does not invent a public policy when the registry row is missing', async () => {
    const app = await makeApp(null);
    const response = await app.inject({ method: 'GET', url: '/public/robots-policy' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ message: 'Crawler policy is not initialized.' });
  });
});
