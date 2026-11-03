import type { RequestHandler } from 'express';
import type { PrismaClient } from '../lib/prisma.js';
import type { AuthCookies } from '../modules/auth/cookies.js';
import { resolveSession } from '../modules/auth/session.service.js';

/**
 * Loads the session for every API request and sets `req.auth` (null when anonymous).
 * A cookie that does not resolve to a live session is cleared and the request continues
 * anonymously; guards decide whether that is acceptable.
 */
export function sessionLoader(prisma: PrismaClient, cookies: AuthCookies): RequestHandler {
  return async (req, res, next) => {
    req.auth = null;
    const lookup = await resolveSession(prisma, cookies.read(req, 'session'));
    if (lookup.status === 'valid') {
      req.auth = lookup.auth;
      // Authenticated responses differ per user and must never be cached by shared caches.
      res.vary('Cookie');
    } else if (lookup.status === 'rejected') {
      req.sessionRejected = true;
      cookies.clear(res, 'session');
    }
    next();
  };
}
