import { Router } from 'express';
import {
  changePasswordRequestSchema,
  updateProfileRequestSchema,
  type DeviceListItem,
  type ProfileResponse,
  type SessionListItem,
} from '@avp/shared';
import { authOf, requireAuth } from '../../middleware/auth-guards.js';
import { perUserLimiter, type RateLimitConfig } from '../../middleware/rate-limit.js';
import { requestMeta } from '../../utils/request-meta.js';
import type { AuthCookies } from '../auth/cookies.js';
import { paramId } from '../courses/course-helpers.js';
import type { AccountService } from './account.service.js';

export interface AccountRouterDeps {
  accountService: AccountService;
  cookies: AuthCookies;
  rateLimit: RateLimitConfig;
}

const MINUTE = 60_000;

/** /api/v1/me — the signed-in user's own account (docs/API.md §3). `student` access. */
export function createAccountRouter({
  accountService,
  cookies,
  rateLimit,
}: AccountRouterDeps): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/profile', async (req, res) => {
    const body: { data: ProfileResponse } = {
      data: { user: await accountService.getProfile(authOf(req)) },
    };
    res.json(body);
  });

  router.patch('/profile', async (req, res) => {
    const input = updateProfileRequestSchema.parse(req.body);
    const user = await accountService.updateProfile(authOf(req), input, requestMeta(req));
    const body: { data: ProfileResponse } = { data: { user } };
    res.json(body);
  });

  // Limits guessing of the current password from a hijacked session.
  router.post(
    '/password',
    perUserLimiter(rateLimit, 'change-password:user', 5, 15 * MINUTE),
    async (req, res) => {
      const input = changePasswordRequestSchema.parse(req.body);
      await accountService.changePassword(authOf(req), input, requestMeta(req));
      res.status(204).end();
    },
  );

  router.get('/sessions', async (req, res) => {
    const body: { data: SessionListItem[] } = {
      data: await accountService.listSessions(authOf(req)),
    };
    res.json(body);
  });

  router.delete('/sessions/:sessionId', async (req, res) => {
    const signedOut = await accountService.revokeOwnSession(
      authOf(req),
      paramId(req, 'sessionId', 'Session'),
      requestMeta(req),
    );
    if (signedOut) cookies.clear(res, 'session');
    res.status(204).end();
  });

  router.get('/devices', async (req, res) => {
    const body: { data: DeviceListItem[] } = {
      data: await accountService.listDevices(authOf(req)),
    };
    res.json(body);
  });

  router.delete('/devices/:deviceId', async (req, res) => {
    const signedOut = await accountService.revokeOwnDevice(
      authOf(req),
      paramId(req, 'deviceId', 'Device'),
      requestMeta(req),
    );
    if (signedOut) cookies.clear(res, 'session');
    res.status(204).end();
  });

  return router;
}
