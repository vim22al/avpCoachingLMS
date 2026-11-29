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
  /**
   * Over the limit, answer 204 No Content (what the route answers anyway) instead of 429, with
   * no RateLimit headers, so the caller cannot tell. For buckets that strangers can fill on
   * someone else's behalf, such as an email address's recovery requests.
   */
  silent?: boolean;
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

/** The signed-in user's bucket, or undefined for anonymous requests. */
export function signedInUserKey(req: Request): string | undefined {
  return req.auth ? `user:${req.auth.user.id}` : undefined;
}

/**
 * One express-rate-limit instance (in-memory store, docs/SECURITY.md §11). Exceeding the limit
 * returns 429 RATE_LIMITED in the standard error envelope with a Retry-After header (or, for a
 * `silent` rule, an empty 204).
 */
export function createRateLimiter(config: RateLimitConfig, rule: RateLimitRule): RequestHandler {
  if (!config.enabled) return passThrough;
  return rateLimit({
    windowMs: rule.windowMs,
    limit: rule.limit,
    standardHeaders: rule.silent ? false : 'draft-8',
    legacyHeaders: false,
    identifier: rule.name,
    skip: (req) => rule.key(req) === undefined,
    keyGenerator: (req) => rule.key(req) ?? '',
    handler: (req, res, _next, options) => {
      if (rule.silent) {
        req.log.warn({ limiter: rule.name, ip: req.ip }, 'Rate limit exceeded; answered 204');
        res.status(204).end();
        return;
      }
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

/**
 * Flood guard: 1 200 / min per IP over every API and media request. It runs before the session
 * is looked up, so a flood never reaches the database. Generous on purpose: a classroom, an
 * office or a mobile network can put many people behind one IP, and every student watching a
 * lesson reports progress every 15 s (a few hundred can watch at once from one IP).
 */
export function ipFloodLimiter(config: RateLimitConfig): RequestHandler {
  return createRateLimiter(config, {
    name: 'api:ip-flood',
    windowMs: MINUTE,
    limit: 1200,
    key: clientIpKey,
  });
}

/**
 * Global API limit, mounted after the session loader: 300 / min per signed-in user, so students
 * behind one IP do not share a bucket, and 300 / min per IP for anonymous requests.
 */
export function globalApiLimiters(config: RateLimitConfig): RequestHandler[] {
  return createRateLimiters(config, [
    { name: 'api:user', windowMs: MINUTE, limit: 300, key: signedInUserKey },
    {
      name: 'api:ip',
      windowMs: MINUTE,
      limit: 300,
      key: (req) => (req.auth ? undefined : clientIpKey(req)),
    },
  ]);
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
 * Email actions of a known caller: 3 / hour per email and 10 / hour per IP, both answered with
 * 429. resend-verification passes the session user's email; reset-password passes none (its
 * body carries a token), so it is limited per IP only.
 */
export function emailActionLimiters(
  config: RateLimitConfig,
  action: string,
  emailKey: (req: Request) => string | undefined,
): RequestHandler[] {
  return createRateLimiters(config, [
    { name: `${action}:email`, windowMs: HOUR, limit: 3, key: emailKey },
    { name: `${action}:ip`, windowMs: HOUR, limit: 10, key: clientIpKey },
  ]);
}

/**
 * Recovery requests that always answer 204 (forgot-password, device-reset): 10 / hour per IP
 * (429), then 3 / hour per email in the body. Anyone can use up an address's three requests, so
 * the email bucket is silent: over it the answer is the usual 204 and no email is sent. A real
 * owner who asks again still sees the normal reply, and the emails sent so far are valid.
 */
export function recoveryRequestLimiters(config: RateLimitConfig, action: string): RequestHandler[] {
  return createRateLimiters(config, [
    { name: `${action}:ip`, windowMs: HOUR, limit: 10, key: clientIpKey },
    { name: `${action}:email`, windowMs: HOUR, limit: 3, key: bodyEmailKey, silent: true },
  ]);
}

/** Checkout order creation: 10 / 10 min per signed-in user (Phase 8). */
export function perUserLimiter(
  config: RateLimitConfig,
  name: string,
  limit = 10,
  windowMs = 10 * MINUTE,
): RequestHandler {
  return createRateLimiter(config, { name, windowMs, limit, key: signedInUserKey });
}

/** Public forms such as contact / leads: 5 / hour per IP (Phase 9). */
export function publicFormLimiter(config: RateLimitConfig, name: string): RequestHandler {
  return createRateLimiter(config, { name, windowMs: HOUR, limit: 5, key: clientIpKey });
}

/**
 * Server-rendered pages (index.html with its SEO tags, which can cost a database query) and
 * /sitemap.xml: 300 / min per IP. The app navigates without asking the server, so people reach
 * this only on full page loads; static files (scripts, styles, images) are not counted.
 */
export function pageLimiter(config: RateLimitConfig): RequestHandler {
  return createRateLimiter(config, {
    name: 'pages:ip',
    windowMs: MINUTE,
    limit: 300,
    key: clientIpKey,
  });
}

/**
 * Video playback tokens: 60 / min per signed-in student, and per IP for anonymous preview
 * lessons (a player asks again only when its token runs out). Per student, so a class watching
 * from one Wi-Fi does not share a bucket; the per-IP flood guard still caps the whole address.
 */
export function playbackLimiter(config: RateLimitConfig): RequestHandler {
  return createRateLimiter(config, {
    name: 'playback',
    windowMs: MINUTE,
    limit: 60,
    key: (req) => signedInUserKey(req) ?? clientIpKey(req),
  });
}
