import { Router } from 'express';
import type { Logger } from 'pino';
import {
  deviceResetConfirmSchema,
  deviceResetRequestSchema,
  forgotPasswordRequestSchema,
  loginRequestSchema,
  registerRequestSchema,
  resetPasswordRequestSchema,
  verifyEmailRequestSchema,
  type CsrfResponse,
  type MeResponse,
  type UserResponse,
} from '@avp/shared';
import { authOf, optionalAuth, requireAuth } from '../../middleware/auth-guards.js';
import {
  emailActionLimiters,
  loginLimiters,
  recoveryRequestLimiters,
  registerLimiter,
  type RateLimitConfig,
} from '../../middleware/rate-limit.js';
import { runInBackground } from '../../utils/background-tasks.js';
import { requestMeta } from '../../utils/request-meta.js';
import { toAuthUser } from './auth-context.js';
import type { AuthService } from './auth.service.js';
import type { AuthCookies } from './cookies.js';
import {
  anonymousCsrfToken,
  isValidAnonCsrfCookie,
  newAnonCsrfCookieValue,
  sessionCsrfToken,
} from './csrf.js';
import type { RecoveryService } from './recovery.service.js';

export interface AuthRouterDeps {
  authService: AuthService;
  recoveryService: RecoveryService;
  cookies: AuthCookies;
  logger: Logger;
  csrfSecret: string;
  rateLimit: RateLimitConfig;
}

/** /api/v1/auth — docs/API.md §3. Responses use the `{ data }` envelope. */
export function createAuthRouter({
  authService,
  recoveryService,
  cookies,
  logger,
  csrfSecret,
  rateLimit,
}: AuthRouterDeps): Router {
  const router = Router();

  // Signed in: the session's token. Anonymous: a token bound to the `acsrf` cookie, which is
  // (re)issued here. Call again after login and logout, because the token changes.
  router.get('/csrf', optionalAuth, (req, res) => {
    let csrfToken: string;
    if (req.auth) {
      csrfToken = sessionCsrfToken(csrfSecret, req.auth.session);
    } else {
      let anonCookie = cookies.read(req, 'anonCsrf');
      if (!isValidAnonCsrfCookie(anonCookie)) {
        anonCookie = newAnonCsrfCookieValue();
        cookies.setAnonCsrf(res, anonCookie);
      }
      csrfToken = anonymousCsrfToken(csrfSecret, anonCookie);
    }
    const body: { data: CsrfResponse } = { data: { csrfToken } };
    res.json(body);
  });

  router.post('/register', registerLimiter(rateLimit), async (req, res) => {
    const input = registerRequestSchema.parse(req.body);
    const user = await authService.register(input, requestMeta(req));
    const body: { data: UserResponse } = { data: { user: toAuthUser(user) } };
    res.status(201).json(body);
  });

  router.post('/login', ...loginLimiters(rateLimit), async (req, res) => {
    const input = loginRequestSchema.parse(req.body);
    const result = await authService.login(input, {
      meta: requestMeta(req),
      deviceToken: cookies.read(req, 'device'),
      currentSessionId: req.auth?.session.id ?? null,
    });
    cookies.setSession(res, result.session.token, result.session.expiresAt);
    if (result.newDeviceToken) cookies.setDevice(res, result.newDeviceToken);
    const body: { data: UserResponse } = { data: { user: toAuthUser(result.user) } };
    res.json(body);
  });

  router.post('/logout', requireAuth, async (req, res) => {
    await authService.logout(authOf(req), requestMeta(req));
    cookies.clear(res, 'session');
    res.status(204).end();
  });

  router.get('/me', optionalAuth, (req, res) => {
    const body: { data: MeResponse } = {
      data: { user: req.auth ? toAuthUser(req.auth.user) : null },
    };
    res.json(body);
  });

  router.post('/verify-email', async (req, res) => {
    const { token } = verifyEmailRequestSchema.parse(req.body);
    await authService.verifyEmail(token, requestMeta(req));
    res.status(204).end();
  });

  router.post(
    '/resend-verification',
    requireAuth,
    ...emailActionLimiters(rateLimit, 'resend-verification', (req) => req.auth?.user.email),
    async (req, res) => {
      await authService.resendVerification(authOf(req).user);
      res.status(204).end();
    },
  );

  // Always 204, answered before any lookup runs, so neither the status nor the response time
  // reveals whether the email has an account. The email (if any) is sent in the background.
  // An address over its hourly quota also gets 204, and nothing is sent (rate-limit.ts).
  router.post(
    '/forgot-password',
    ...recoveryRequestLimiters(rateLimit, 'forgot-password'),
    (req, res) => {
      const { email } = forgotPasswordRequestSchema.parse(req.body);
      const meta = requestMeta(req);
      runInBackground(logger, 'auth.forgot-password', () =>
        recoveryService.requestPasswordReset(email, meta),
      );
      res.status(204).end();
    },
  );

  // Per IP only: the body carries a token, not an email.
  router.post(
    '/reset-password',
    ...emailActionLimiters(rateLimit, 'reset-password', () => undefined),
    async (req, res) => {
      const { token, password } = resetPasswordRequestSchema.parse(req.body);
      const userId = await recoveryService.resetPassword(token, password, requestMeta(req));
      // Every session of the user is revoked, including this browser's if it was signed in.
      if (req.auth?.user.id === userId) cookies.clear(res, 'session');
      res.status(204).end();
    },
  );

  // Same no-enumeration and quota rules as /forgot-password.
  router.post(
    '/device-reset/request',
    ...recoveryRequestLimiters(rateLimit, 'device-reset'),
    (req, res) => {
      const { email } = deviceResetRequestSchema.parse(req.body);
      const meta = requestMeta(req);
      runInBackground(logger, 'auth.device-reset', () =>
        recoveryService.requestDeviceReset(email, meta),
      );
      res.status(204).end();
    },
  );

  router.post('/device-reset/confirm', async (req, res) => {
    const { token } = deviceResetConfirmSchema.parse(req.body);
    const userId = await recoveryService.confirmDeviceReset(token, requestMeta(req));
    if (req.auth?.user.id === userId) cookies.clear(res, 'session');
    res.status(204).end();
  });

  return router;
}
