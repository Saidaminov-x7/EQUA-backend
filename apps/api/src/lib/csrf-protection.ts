import type { FastifyInstance } from 'fastify';
import fastifyCsrfProtection from '@fastify/csrf-protection';
import { config } from '../config';

export function registerCookieCsrfProtection(server: FastifyInstance) {
  return server.register(fastifyCsrfProtection, {
    getToken: (request) => {
      const token = request.headers['csrf-token'];
      return typeof token === 'string' ? token : undefined;
    },
    cookieOpts: {
      httpOnly: true,
      secure: config.NODE_ENV === 'production',
      sameSite: config.NODE_ENV === 'production' ? 'none' : 'lax',
      path: '/',
      maxAge: 60 * 60,
    },
  });
}
