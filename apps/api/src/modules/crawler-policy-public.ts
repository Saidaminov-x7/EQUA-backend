import type { FastifyPluginAsync } from 'fastify';

/** Read-only, minimized policy consumed by the storefront robots.txt handler. */
export const crawlerPolicyPublicModule: FastifyPluginAsync = async (server) => {
  server.get('/robots-policy', async (request, reply) => {
    try {
      const policy = await server.prisma.securityPolicyState.findUnique({
        where: { id: 'singleton' },
        select: { publicCrawlerDiscoveryEnabled: true },
      });
      if (!policy) return reply.status(503).send({ message: 'Crawler policy is not initialized.' });

      reply.header('Cache-Control', 'public, max-age=0, s-maxage=30, stale-while-revalidate=60');
      return { publicCrawlerDiscoveryEnabled: policy.publicCrawlerDiscoveryEnabled };
    } catch (error) {
      request.log.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Public crawler policy lookup failed');
      return reply.status(503).send({ message: 'Crawler policy is temporarily unavailable.' });
    }
  });
};
