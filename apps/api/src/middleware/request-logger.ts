import { randomUUID } from 'node:crypto';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import { redactUrl } from '../utils/redact-url.js';

const SAFE_REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Structured request logging. Reuses a well-formed incoming X-Request-Id (from a proxy),
 * otherwise generates one, and echoes it back so clients can quote it in support requests.
 * `serializeError` is the app logger's `err` serializer (config/logger.ts): pino-http's child
 * logger, which `req.log` is, would otherwise replace it with pino's default.
 */
export function requestLogger(logger: Logger, serializeError: (err: unknown) => unknown) {
  return pinoHttp({
    logger,
    genReqId(req, res) {
      const incoming = req.headers['x-request-id'];
      const id =
        typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
      res.setHeader('X-Request-Id', id);
      return id;
    },
    customLogLevel(_req, res, err) {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    autoLogging: {
      ignore: (req) => req.url?.startsWith('/api/v1/health') ?? false,
    },
    serializers: {
      req: (req: { id: unknown; method: string; url: string }) => ({
        id: req.id,
        method: req.method,
        url: redactUrl(req.url),
      }),
      err: serializeError,
    },
  });
}
