import express, { type RequestHandler } from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../modules/auth/auth-context.js';
import { optionalAuth, requireAuth, requireRole, requireVerified } from './auth-guards.js';
import { errorHandler } from './error-handler.js';

type Identity = 'anonymous' | 'expired' | 'unverified' | 'student' | 'admin' | 'suspended';

function authFor(identity: Identity): AuthContext | null {
  if (identity === 'anonymous' || identity === 'expired') return null;
  return {
    user: {
      id: 'user-1',
      email: 'user@example.test',
      name: 'User',
      role: identity === 'admin' ? 'ADMIN' : 'STUDENT',
      status: identity === 'suspended' ? 'SUSPENDED' : 'ACTIVE',
      emailVerifiedAt: identity === 'unverified' ? null : new Date(),
    },
    session: { id: 's-1', csrfSecret: 'x', deviceId: null, expiresAt: new Date() },
  };
}

function appWith(guard: RequestHandler) {
  const app = express();
  app.use((req, _res, next) => {
    const identity = (req.get('x-identity') ?? 'anonymous') as Identity;
    req.log = pino({ level: 'silent' });
    req.auth = authFor(identity);
    req.sessionRejected = identity === 'expired';
    next();
  });
  app.get('/', guard, (_req, res) => {
    res.json({ ok: true });
  });
  app.use(errorHandler);
  return app;
}

async function outcome(guard: RequestHandler, identity: Identity) {
  const res = await request(appWith(guard)).get('/').set('x-identity', identity);
  return res.status === 200 ? 200 : `${res.status} ${res.body.error.code}`;
}

describe('auth guards', () => {
  it.each<[Identity, number | string]>([
    ['anonymous', '401 UNAUTHENTICATED'],
    ['expired', '401 SESSION_EXPIRED'],
    ['suspended', '403 ACCOUNT_SUSPENDED'],
    ['unverified', 200],
    ['student', 200],
  ])('requireAuth: %s → %s', async (identity, expected) => {
    expect(await outcome(requireAuth, identity)).toBe(expected);
  });

  it.each<[Identity, number | string]>([
    ['anonymous', '401 UNAUTHENTICATED'],
    ['unverified', '403 EMAIL_NOT_VERIFIED'],
    ['student', 200],
  ])('requireVerified: %s → %s', async (identity, expected) => {
    expect(await outcome(requireVerified, identity)).toBe(expected);
  });

  it.each<[Identity, number | string]>([
    ['anonymous', '401 UNAUTHENTICATED'],
    ['student', '403 FORBIDDEN'],
    ['suspended', '403 ACCOUNT_SUSPENDED'],
    ['admin', 200],
  ])("requireRole('ADMIN'): %s → %s", async (identity, expected) => {
    expect(await outcome(requireRole('ADMIN'), identity)).toBe(expected);
  });

  it('optionalAuth lets everyone through', async () => {
    expect(await outcome(optionalAuth, 'anonymous')).toBe(200);
    expect(await outcome(optionalAuth, 'student')).toBe(200);
  });
});
