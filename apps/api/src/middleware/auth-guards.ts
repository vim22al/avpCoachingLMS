import type { Request, RequestHandler } from 'express';
import type { Role } from '../generated/prisma/client.js';
import type { AuthContext } from '../modules/auth/auth-context.js';
import { AppError } from '../utils/app-error.js';
import { redactUrl } from '../utils/redact-url.js';

// Access levels from docs/API.md §1. The session loader has already rejected revoked/expired
// sessions and suspended users, so `req.auth` is always an ACTIVE user's live session.

function unauthenticated(req: Request): AppError {
  return req.sessionRejected
    ? new AppError(401, 'SESSION_EXPIRED', 'Your session has expired. Please log in again.')
    : new AppError(401, 'UNAUTHENTICATED', 'Please log in to continue.');
}

/** The auth context of a request that passed requireAuth (throws if a route forgot the guard). */
export function authOf(req: Request): AuthContext {
  if (!req.auth) throw new Error('authOf() called on a route without requireAuth');
  return req.auth;
}

/** `student`: any signed-in, ACTIVE user. */
export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.auth) {
    next(unauthenticated(req));
    return;
  }
  if (req.auth.user.status !== 'ACTIVE') {
    next(new AppError(403, 'ACCOUNT_SUSPENDED', 'This account has been suspended.'));
    return;
  }
  next();
};

/** `verified`: signed in with a confirmed email address (needed to buy, D7). */
export const requireVerified: RequestHandler = (req, res, next) => {
  requireAuth(req, res, (err?: unknown) => {
    if (err) {
      next(err);
      return;
    }
    if (req.auth?.user.emailVerifiedAt === null) {
      next(
        new AppError(403, 'EMAIL_NOT_VERIFIED', 'Please confirm your email address to continue.'),
      );
      return;
    }
    next();
  });
};

/** Signed in with the given role (checked against the database on every request). */
export function requireRole(role: Role): RequestHandler {
  return (req, res, next) => {
    requireAuth(req, res, (err?: unknown) => {
      if (err) {
        next(err);
        return;
      }
      if (req.auth?.user.role !== role) {
        req.log.warn(
          { userId: req.auth?.user.id, path: redactUrl(req.originalUrl) },
          'Role check denied',
        );
        next(new AppError(403, 'FORBIDDEN', 'You do not have access to this page.'));
        return;
      }
      next();
    });
  };
}

/** `optional`: works with or without a session. A no-op that documents intent on a route. */
export const optionalAuth: RequestHandler = (_req, _res, next) => {
  next();
};
