import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit, type RateLimitInfo } from 'express-rate-limit';
import { emailSchema } from '@avp/shared';
import { requestIdOf, sendError } from './error-handler.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export interface RateLimitConfig {
  /** False only in automated tests (env.RATE_LIMIT_ENABLED); production refuses to disable. */
  enabled: boolean;
}

export interface RateLimitRule {
  /** Short name used in logs, e.g. `login:ip`. */
  name: string;
  windowMs: number;
  limit: number;
  /** Bucket key; returning undefined skips this limiter (e.g. no usable email in the body). */
  key: (req: Request) => string | undefined;
}

const passThrough: RequestHandler = (_req, _res, next) => {
  next();
};

export function clientIpKey(req: Request): string {
  // ipKeyGenerator groups IPv6 addresses by /56 so one host cannot rotate through its range.
  return ipKeyGenerator(req.ip ?? 'unknown');
}

/** The normalised `email` from the JSON body, if present and valid. */
export function bodyEmailKey(req: Request): string | undefined {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null || !('email' in body)) return undefined;
  const parsed = emailSchema.safeParse(body.email);
  return parsed.success ? parsed.data : undefined;
}

/**
 * One express-rate-limit instance (in-memory store, docs/SECURITY.md §11). Exceeding the limit
 * returns 429 RATE_LIMITED in the standard error envelope with a Retry-After header.
 */
export function createRateLimiter(config: RateLimitConfig, rule: RateLimitRule): RequestHandler {
  if (!config.enabled) return passThrough;
  return rateLimit({
    windowMs: rule.windowMs,
    limit: rule.limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    identifier: rule.name,
    skip: (req) => rule.key(req) === undefined,
    keyGenerator: (req) => rule.key(req) ?? '',
    handler: (req, res, _next, options) => {
      // express-rate-limit stores its counters on the request under `rateLimit`.
      const info = (req as Request & { rateLimit?: RateLimitInfo }).rateLimit;
      const resetTime = info?.resetTime;
      const retryAfterSeconds = resetTime
        ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
        : Math.ceil(options.windowMs / 1000);
      res.setHeader('Retry-After', String(retryAfterSeconds));
      req.log.warn({ limiter: rule.name, ip: req.ip }, 'Rate limit exceeded');
      sendError(
        res,
        requestIdOf(req),
        429,
        'RATE_LIMITED',
        'Too many requests. Please wait a little and try again.',
      );
    },
  });
}

/** Several limiters applied in order (e.g. per-email and per-IP buckets for the same route). */
export function createRateLimiters(
  config: RateLimitConfig,
  rules: RateLimitRule[],
): RequestHandler[] {
  return rules.map((rule) => createRateLimiter(config, rule));
}

// ─────────────── Rules from docs/SECURITY.md §11 ───────────────

/** Global API limit: 300 / min per IP. */
export function globalApiLimiter(config: RateLimitConfig): RequestHandler {
  return createRateLimiter(config, {
    name: 'api:ip',
    windowMs: MINUTE,
    limit: 300,
    key: clientIpKey,
  });
}

/** Login: 5 / 15 min per IP+email and 50 / 15 min per IP. */
export function loginLimiters(config: RateLimitConfig): RequestHandler[] {
  return createRateLimiters(config, [
    {
      name: 'login:ip-email',
      windowMs: 15 * MINUTE,
      limit: 5,
      key: (req) => {
        const email = bodyEmailKey(req);
        return email ? `${clientIpKey(req)}|${email}` : undefined;
      },
    },
    { name: 'login:ip', windowMs: 15 * MINUTE, limit: 50, key: clientIpKey },
  ]);
}

/** Register: 5 / hour per IP. */
export function registerLimiter(config: RateLimitConfig): RequestHandler {
  return createRateLimiter(config, {
    name: 'register:ip',
    windowMs: HOUR,
    limit: 5,
    key: clientIpKey,
  });
}

/**
 * Email-sending actions (forgot-password, device-reset, resend-verification, reset-password):
 * 3 / hour per email and 10 / hour per IP. `emailKey` defaults to the body's `email`; routes
 * without one (resend-verification uses the session user) pass their own.
 */
export function emailActionLimiters(
  config: RateLimitConfig,
  action: string,
  emailKey: (req: Request) => string | undefined = bodyEmailKey,
): RequestHandler[] {
  return createRateLimiters(config, [
    { name: `${action}:email`, windowMs: HOUR, limit: 3, key: emailKey },
    { name: `${action}:ip`, windowMs: HOUR, limit: 10, key: clientIpKey },
  ]);
}

/** Checkout order creation: 10 / 10 min per signed-in user (Phase 8). */
export function perUserLimiter(
  config: RateLimitConfig,
  name: string,
  limit = 10,
  windowMs = 10 * MINUTE,
): RequestHandler {
  return createRateLimiter(config, {
    name,
    windowMs,
    limit,
    key: (req) => (req.auth ? `user:${req.auth.user.id}` : undefined),
  });
}

/** Public forms such as contact / leads: 5 / hour per IP (Phase 9). */
export function publicFormLimiter(config: RateLimitConfig, name: string): RequestHandler {
  return createRateLimiter(config, { name, windowMs: HOUR, limit: 5, key: clientIpKey });
}

/** Video playback tokens: 60 / min per IP (a player asks again only when its token runs out). */
export function playbackLimiter(config: RateLimitConfig): RequestHandler {
  return createRateLimiter(config, {
    name: 'playback:ip',
    windowMs: MINUTE,
    limit: 60,
    key: clientIpKey,
  });
}
