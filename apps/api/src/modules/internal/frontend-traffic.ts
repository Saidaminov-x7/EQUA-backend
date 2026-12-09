import { timingSafeEqual } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { recordFrontendTrafficClaim } from '../../lib/crawler-telemetry';

const claimSchema = z.enum([
  'OAI_SEARCH', 'GPT', 'CHATGPT_USER', 'GOOGLE', 'BING', 'CLAUDE_SEARCH',
  'CLAUDE_USER', 'PERPLEXITY_SEARCH', 'PERPLEXITY_USER', 'OTHER_BOT', 'UNCLASSIFIED',
]);
const bodySchema = z.object({ claim: claimSchema }).strict();

function tokenMatches(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const providedBytes = Buffer.from(provided);
  const expectedBytes = Buffer.from(expected);
  return providedBytes.length === expectedBytes.length && timingSafeEqual(providedBytes, expectedBytes);
}

export const frontendTrafficModule: FastifyPluginAsync<{ token?: string }> = async (server, options) => {
  server.post('/frontend-traffic', {
    bodyLimit: 512,
    config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const expectedToken = options.token?.trim();
    if (!expectedToken || !/^[a-f0-9]{64}$/i.test(expectedToken)) return reply.status(404).send({ message: 'Not found.' });
    const headerValue = request.headers['x-equa-frontend-telemetry-token'];
    if (!tokenMatches(typeof headerValue === 'string' ? headerValue : undefined, expectedToken)) {
      return reply.status(401).send({ message: 'Unauthorized.' });
    }

    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: 'Invalid frontend traffic event.' });

    try {
      await recordFrontendTrafficClaim(server.redis, parsed.data.claim);
      return reply.status(204).send();
    } catch {
      request.log.warn({ event: 'frontend_traffic_telemetry_unavailable' }, 'Frontend traffic telemetry may be incomplete');
      return reply.status(503).send({ message: 'Frontend traffic telemetry is temporarily unavailable.' });
    }
  });
};
