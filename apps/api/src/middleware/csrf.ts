import type { Request, RequestHandler } from 'express';
import { PROGRESS_BEACON_CSRF_FIELD } from '@avp/shared';
import { AppError } from '../utils/app-error.js';
import type { AuthCookies } from '../modules/auth/cookies.js';
import {
  anonymousCsrfToken,
  csrfTokenMatches,
  isValidAnonCsrfCookie,
  sessionCsrfToken,
} from '../modules/auth/csrf.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Signature-verified webhook routes are exempt (docs/API.md §1). Paths are relative to /api/v1.
const EXEMPT_PREFIXES = ['/webhooks/'];

export interface CsrfOptions {
  secret: string;
  cookies: AuthCookies;
  /** Exact origins allowed to send unsafe requests (APP_URL + CORS_ALLOWED_ORIGINS). */
  allowedOrigins: readonly string[];
  /**
   * POST paths (relative to /api/v1) that `navigator.sendBeacon` calls. A beacon cannot set
   * headers, so these may carry the token inside a `text/plain` JSON body instead (see below).
   */
  beaconPaths?: readonly RegExp[];
}

/**
 * The CSRF token of a sendBeacon request: a POST to a listed beacon path whose body is
 * `text/plain` JSON (parsed to a string by the route's text parser) with the token in
 * `csrfToken`. On success the body is replaced by the parsed object without the token.
 *
 * Why this is as safe as the header: the token is the same session-bound secret, compared in
 * constant time, and the Origin check above still applies. A cross-site page can make a
 * browser send a text/plain POST, but it cannot read the token (same-origin policy) and the
 * SameSite=Lax session cookie is not sent on cross-site POSTs. The exception is limited to
 * exact paths that only record progress.
 */
function beaconToken(req: Request, beaconPaths: readonly RegExp[]): string | undefined {
  if (req.method !== 'POST' || !beaconPaths.some((pattern) => pattern.test(req.path))) {
    return undefined;
  }
  if (!req.is('text/plain') || typeof req.body !== 'string') return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(req.body);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
  const { [PROGRESS_BEACON_CSRF_FIELD]: token, ...rest } = parsed as Record<string, unknown>;
  if (typeof token !== 'string') return undefined;
  req.body = rest;
  return token;
}

function requestOrigin(origin: string | undefined, referer: string | undefined): string | null {
  // `Origin: null` (sandboxed frames, some redirects) never matches the allow-list.
  if (origin) return origin;
  if (referer) {
    try {
      return new URL(referer).origin;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Rejects unsafe requests (POST/PUT/PATCH/DELETE) unless they come from an allowed Origin
 * (Referer as fallback) and carry a valid X-CSRF-Token: the session's token when signed in,
 * otherwise the anonymous token bound to the `acsrf` cookie. Runs after the session loader.
 */
export function csrfProtection({
  secret,
  cookies,
  allowedOrigins,
  beaconPaths = [],
}: CsrfOptions): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method) || EXEMPT_PREFIXES.some((p) => req.path.startsWith(p))) {
      next();
      return;
    }

    const origin = requestOrigin(req.get('origin'), req.get('referer'));
    if (!origin || !allowed.has(origin)) {
      req.log.warn({ origin, path: req.path }, 'CSRF origin check failed');
      next(new AppError(403, 'CSRF_INVALID', 'Request origin not allowed'));
      return;
    }

    const provided = req.get('x-csrf-token') ?? beaconToken(req, beaconPaths);
    let expected: string | null = null;
    if (req.auth) {
      expected = sessionCsrfToken(secret, req.auth.session);
    } else {
      const anonCookie = cookies.read(req, 'anonCsrf');
      if (isValidAnonCsrfCookie(anonCookie)) expected = anonymousCsrfToken(secret, anonCookie);
    }
    if (expected === null || !csrfTokenMatches(expected, provided)) {
      if (req.sessionRejected) {
        // The browser's session just expired (or was revoked), so its session-bound token can
        // no longer match. Still a rejection, but tell the client the real reason.
        next(
          new AppError(401, 'SESSION_EXPIRED', 'Your session has expired. Please log in again.'),
        );
        return;
      }
      req.log.warn({ path: req.path, signedIn: Boolean(req.auth) }, 'CSRF token check failed');
      next(
        new AppError(
          403,
          'CSRF_INVALID',
          'Security token missing or expired. Refresh and try again.',
        ),
      );
      return;
    }
    next();
  };
}
