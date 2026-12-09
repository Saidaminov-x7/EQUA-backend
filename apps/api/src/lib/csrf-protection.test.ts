import Fastify from 'fastify';
import { fastifyCookie } from '@fastify/cookie';
import { describe, expect, it } from 'vitest';
import { registerCookieCsrfProtection } from './csrf-protection';

describe('cookie-backed CSRF protection', () => {
  it('requires the generated token for cookie-authenticated mutations', async () => {
    const app = Fastify();
    await app.register(fastifyCookie);
    await registerCookieCsrfProtection(app);
    app.get('/auth/csrf', async (_request, reply) => ({ csrfToken: reply.generateCsrf() }));
    app.post('/auth/refresh', { preHandler: app.csrfProtection }, async () => ({ refreshed: true }));
    await app.ready();

    try {
      const issued = await app.inject({ method: 'GET', url: '/auth/csrf' });
      const cookie = issued.headers['set-cookie'];
      const cookieHeader = (Array.isArray(cookie) ? cookie[0] : cookie)?.split(';', 1)[0];
      const csrfToken = issued.json<{ csrfToken: string }>().csrfToken;

      expect(issued.statusCode).toBe(200);
      expect(cookieHeader).toContain('_csrf=');
      expect((await app.inject({ method: 'POST', url: '/auth/refresh', headers: { cookie: cookieHeader } })).statusCode).toBe(403);
      expect((await app.inject({ method: 'POST', url: '/auth/refresh', headers: { cookie: cookieHeader, 'csrf-token': 'invalid' } })).statusCode).toBe(403);
      expect((await app.inject({ method: 'POST', url: '/auth/refresh', headers: { cookie: cookieHeader, 'csrf-token': csrfToken } })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
