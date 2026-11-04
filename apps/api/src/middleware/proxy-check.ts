import type { RequestHandler } from 'express';
import type { Logger } from 'pino';

/**
 * Mounted in production when TRUST_PROXY_HOPS=0. Express then trusts no proxy, so behind Nginx
 * every visitor would look like the proxy itself: one rate-limit bucket for the whole site and
 * the proxy's address on every session. A request carrying X-Forwarded-For shows that a proxy
 * is in front, so the first one logs a warning (once per process; requests are not changed).
 */
export function untrustedProxyWarning(logger: Logger): RequestHandler {
  let warned = false;
  return (req, _res, next) => {
    if (!warned && req.headers['x-forwarded-for'] !== undefined) {
      warned = true;
      logger.warn(
        { event: 'config.untrusted_proxy' },
        'A proxy forwards requests but TRUST_PROXY_HOPS=0, so every visitor shares the ' +
          "proxy's IP (rate limits, session records). Set TRUST_PROXY_HOPS to the number of " +
          'proxies in front of Node (Nginx = 1).',
      );
    }
    next();
  };
}
