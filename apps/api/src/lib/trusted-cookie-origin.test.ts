import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { createTrustedCookieOriginGuard } from './trusted-cookie-origin';

describe('cookie-authenticated route origin guard', () => {
  it.each(['/auth/refresh', '/auth/logout'])('rejects missing and hostile origins for %s', async (url) => {
    const app = Fastify();
    app.post(url, { preHandler: createTrustedCookieOriginGuard(new Set(['https://TODO_DOMAIN'])) }, async () => ({ ok: true }));
    await app.ready();
    const missing = await app.inject({ method: 'POST', url });
    const hostile = await app.inject({ method: 'POST', url, headers: { origin: 'https://attacker.example' } });
    const allowed = await app.inject({ method: 'POST', url, headers: { origin: 'https://TODO_DOMAIN' } });
    expect(missing.statusCode).toBe(403);
    expect(hostile.statusCode).toBe(403);
    expect(allowed.statusCode).toBe(200);
    await app.close();
  });

  it('allows a same-origin CSRF bootstrap GET when the browser omits Origin', async () => {
    const app = Fastify();
    app.get('/auth/csrf', {
      preHandler: createTrustedCookieOriginGuard(new Set(['https://TODO_DOMAIN']), {
        allowSameOriginGetWithoutOrigin: true,
      }),
    }, async () => ({ ok: true }));
    await app.ready();

    try {
      const result = await app.inject({
        method: 'GET',
        url: '/auth/csrf',
        headers: { cookie: '_csrf=existing', 'sec-fetch-site': 'same-origin' },
      });
      expect(result.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('still rejects cross-site or hostile-origin CSRF bootstrap requests', async () => {
    const app = Fastify();
    app.get('/auth/csrf', {
      preHandler: createTrustedCookieOriginGuard(new Set(['https://TODO_DOMAIN']), {
        allowSameOriginGetWithoutOrigin: true,
      }),
    }, async () => ({ ok: true }));
    await app.ready();

    try {
      const crossSite = await app.inject({
        method: 'GET',
        url: '/auth/csrf',
        headers: { cookie: '_csrf=existing', 'sec-fetch-site': 'cross-site' },
      });
      const hostile = await app.inject({
        method: 'GET',
        url: '/auth/csrf',
        headers: { origin: 'https://attacker.example', 'sec-fetch-site': 'same-origin' },
      });

      expect(crossSite.statusCode).toBe(403);
      expect(hostile.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });
});
