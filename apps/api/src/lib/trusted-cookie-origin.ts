import { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import { isTrustedCookieOrigin } from './cors-origins';

interface TrustedCookieOriginGuardOptions {
  allowSameOriginGetWithoutOrigin?: boolean;
}

export function createTrustedCookieOriginGuard(
  allowedOrigins: ReadonlySet<string>,
  options: TrustedCookieOriginGuardOptions = {},
): preHandlerHookHandler {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const origin = request.headers.origin;
    const sameOriginBrowserGetWithoutOrigin = !origin
      && options.allowSameOriginGetWithoutOrigin
      && request.method === 'GET'
      && request.headers['sec-fetch-site'] === 'same-origin';

    if (!isTrustedCookieOrigin(origin, allowedOrigins) && !sameOriginBrowserGetWithoutOrigin) {
      return reply.status(403).send({ message: 'Untrusted request origin' });
    }
  };
}
