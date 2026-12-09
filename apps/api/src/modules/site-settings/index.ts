import type { FastifyPluginAsync } from 'fastify';
import argon2 from 'argon2';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

const SETTINGS_CACHE = 'site:settings:public';
const THEME_CACHE = 'site:theme:public';

export const siteSettingsPublicModule: FastifyPluginAsync = async (server) => {
  server.get('/public', async (_request, reply) => {
    const cached = await server.redis.get(SETTINGS_CACHE);
    if (cached) { reply.header('X-Cache', 'HIT'); return JSON.parse(cached); }
    const row = await server.prisma.siteSettings.findUnique({ where: { id: 'singleton' }, select: {
      maintenanceMode: true, maintenanceMessage: true, maintenancePasswordEnabled: true,
      siteName: true, contactEmail: true, contactPhone: true, logoUrl: true,
    } });
    const settings = row ?? {
      maintenanceMode: false, maintenanceMessage: null, maintenancePasswordEnabled: false,
      siteName: 'EQUA', contactEmail: '', contactPhone: '', logoUrl: null,
    };
    await server.redis.set(SETTINGS_CACHE, JSON.stringify(settings), 'EX', 30);
    reply.header('X-Cache', 'MISS');
    return settings;
  });

  server.post('/public/check-bypass', async (request, reply) => {
    const body = z.object({ password: z.string().trim().min(1).max(100) }).strict().safeParse(request.body);
    if (!body.success) return reply.status(400).send({ message: 'Password is required' });
    const settings = await server.prisma.siteSettings.findUnique({ where: { id: 'singleton' }, select: { maintenanceBypassPassword: true, maintenancePasswordEnabled: true } });
    const hash = settings?.maintenanceBypassPassword;
    if (!settings?.maintenancePasswordEnabled || !hash) return reply.status(404).send({ allowed: false, message: 'No bypass password configured' });
    let valid = false;
    if (hash.startsWith('$argon2')) {
      try { valid = await argon2.verify(hash, body.data.password); } catch { valid = false; }
    } else {
      const actual = Buffer.from(body.data.password);
      const expected = Buffer.from(hash);
      valid = actual.length === expected.length && timingSafeEqual(actual, expected);
      if (valid) {
        const upgradedHash = await argon2.hash(hash);
        const updated = await server.prisma.siteSettings.updateMany({ where: { id: 'singleton', maintenanceBypassPassword: hash }, data: { maintenanceBypassPassword: upgradedHash } });
        valid = updated.count === 1;
      }
    }
    if (valid) return { allowed: true };
    return reply.status(401).send({ allowed: false, message: 'Invalid password' });
  });

  server.get('/public/theme', async (_request, reply) => {
    const cached = await server.redis.get(THEME_CACHE);
    if (cached) { reply.header('X-Cache', 'HIT'); return JSON.parse(cached); }
    const theme = await server.prisma.themeSettings.findUnique({ where: { id: 'singleton' } });
    const tokens = {
      primaryColor: theme?.primaryColor ?? '#8065f2', secondaryColor: theme?.secondaryColor ?? '#f47718',
      backgroundColor: theme?.backgroundColor ?? '#242424', textColor: theme?.textColor ?? '#f5f5f5',
      borderRadius: theme?.borderRadius ?? '17px', fontFamily: theme?.fontFamily ?? 'Inter, sans-serif',
    };
    await server.redis.set(THEME_CACHE, JSON.stringify(tokens), 'EX', 60);
    reply.header('X-Cache', 'MISS');
    return tokens;
  });
};
