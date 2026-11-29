import type { Logger } from 'pino';
import type { LoginRequest, RegisterRequest } from '@avp/shared';
import type { Env } from '../../config/env.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { lockUserRow, runTransaction } from '../../lib/transaction.js';
import { AppError } from '../../utils/app-error.js';
import { recordAudit } from '../audit/audit.service.js';
import type { EmailService } from '../email/email.service.js';
import {
  sessionUserSelect,
  type AuthContext,
  type RequestMeta,
  type SessionUser,
} from './auth-context.js';
import { deviceLabelFromUserAgent } from './device-label.js';
import {
  deviceKeyHash,
  findActiveDevices,
  getDeviceLimit,
  toDeviceLimitDevices,
} from './device.service.js';
import { hashPassword, verifyPassword } from './password.js';
import { createSession, revokeSession, type NewSession } from './session.service.js';
import { generateToken, hashToken, isWellFormedToken } from './tokens.js';
import {
  createEmailVerificationToken,
  issueEmailVerificationToken,
} from './verification.service.js';

export interface AuthServiceDeps {
  prisma: PrismaClient;
  emailService: EmailService;
  logger: Logger;
  env: Pick<Env, 'APP_URL'>;
}

export interface LoginContext {
  meta: RequestMeta;
  /** Raw `did` cookie, if the browser sent one. */
  deviceToken: string | undefined;
  /** The session this browser is currently signed in with, which the new one replaces. */
  currentSessionId: string | null;
}

export interface LoginResult {
  user: SessionUser;
  session: NewSession;
  /** Set when the browser needs a (new) `did` cookie. */
  newDeviceToken: string | null;
}

const INVALID_TOKEN_MESSAGE = 'This link is invalid or has expired.';

// Verifying against a throwaway hash for unknown emails makes them take as long as a wrong
// password for a real account (docs/SECURITY.md §2). Computed once, on first use.
let dummyPasswordHash: Promise<string> | undefined;
function getDummyPasswordHash(): Promise<string> {
  dummyPasswordHash ??= hashPassword(generateToken());
  return dummyPasswordHash;
}

export function createAuthService({ prisma, emailService, logger, env }: AuthServiceDeps) {
  const appUrl = env.APP_URL.replace(/\/$/, '');

  // The token goes in the link's fragment (#token=…), which browsers never send to a server,
  // so it cannot reach access logs. No name in this email: the address is not proven yet, and
  // the name is whatever the registrant typed (it must not carry text to someone else's inbox).
  async function sendVerificationEmail(
    user: Pick<SessionUser, 'id' | 'email'>,
    token: string,
  ): Promise<boolean> {
    return emailService.send({
      template: 'auth.verify-email',
      to: user.email,
      userId: user.id,
      data: { link: `${appUrl}/verify-email#token=${token}` },
    });
  }

  return {
    /** Creates a STUDENT account and emails a verification link. Does not sign in. */
    async register(input: RegisterRequest, meta: RequestMeta): Promise<SessionUser> {
      const conflict = new AppError(
        409,
        'CONFLICT',
        'An account with this email is already registered. Log in or reset your password.',
      );
      // Owner decision D8: an explicit "already registered" error (rate limits curb enumeration).
      if (await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } })) {
        throw conflict;
      }
      const passwordHash = await hashPassword(input.password);

      let created: { user: SessionUser; token: string };
      try {
        created = await runTransaction(prisma, async (tx) => {
          const user = await tx.user.create({
            data: {
              email: input.email,
              name: input.name,
              passwordHash,
              role: 'STUDENT',
              status: 'ACTIVE',
            },
            select: sessionUserSelect,
          });
          // A brand-new user has no older tokens, so nothing to delete (and no locks to race on).
          const token = await createEmailVerificationToken(tx, user.id);
          await recordAudit(tx, {
            actorUserId: user.id,
            action: 'user.register',
            entityType: 'User',
            entityId: user.id,
            meta,
          });
          return { user, token };
        });
      } catch (err) {
        // A concurrent registration of the same email loses the unique-constraint race.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw conflict;
        }
        throw err;
      }

      logger.info({ event: 'user.register', userId: created.user.id }, 'User registered');
      await sendVerificationEmail(created.user, created.token);
      return created.user;
    },

    async login(input: LoginRequest, ctx: LoginContext): Promise<LoginResult> {
      const found = await prisma.user.findUnique({
        where: { email: input.email },
        select: { ...sessionUserSelect, passwordHash: true },
      });
      const passwordOk = await verifyPassword(
        found?.passwordHash ?? (await getDummyPasswordHash()),
        input.password,
      );
      if (!found || !passwordOk) {
        logger.warn(
          { event: 'auth.login_failed', userId: found?.id ?? null, ip: ctx.meta.ip },
          'Login failed',
        );
        if (found) {
          await recordAudit(prisma, {
            actorUserId: found.id,
            action: 'auth.login_failed',
            entityType: 'User',
            entityId: found.id,
            metadata: { reason: 'INVALID_PASSWORD' },
            meta: ctx.meta,
          });
        }
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
      }
      const { passwordHash: _passwordHash, ...user } = found;

      // Only revealed after a correct password, so it tells an attacker nothing new.
      if (user.status !== 'ACTIVE') {
        logger.warn(
          { event: 'auth.login_blocked', userId: user.id },
          'Suspended user tried to log in',
        );
        await recordAudit(prisma, {
          actorUserId: user.id,
          action: 'auth.login_blocked',
          entityType: 'User',
          entityId: user.id,
          metadata: { reason: 'ACCOUNT_SUSPENDED' },
          meta: ctx.meta,
        });
        throw new AppError(403, 'ACCOUNT_SUSPENDED', 'This account has been suspended.');
      }

      const deviceToken = isWellFormedToken(ctx.deviceToken) ? ctx.deviceToken : generateToken();
      const keyHash = deviceKeyHash(deviceToken, user.id);
      const label = deviceLabelFromUserAgent(ctx.meta.userAgent ?? undefined);

      const outcome = await runTransaction(prisma, async (tx) => {
        // The user row is locked first: logins of one user run one at a time, so the device
        // count below and the device/session written after it are a single atomic step, and
        // the child inserts cannot deadlock with the lastLoginAt update.
        await lockUserRow(tx, user.id);
        // The password was verified before this transaction (Argon2 takes a moment). A password
        // reset or change that committed meanwhile revoked every session, and a session made
        // now would outlive it; the same goes for a suspension. So both are read again under
        // the lock (those changes update the user row, so they wait for it or went first).
        const current = await tx.user.findUnique({
          where: { id: user.id },
          select: { passwordHash: true, status: true },
        });
        if (!current || current.passwordHash !== found.passwordHash) {
          throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
        }
        if (current.status !== 'ACTIVE') {
          throw new AppError(403, 'ACCOUNT_SUSPENDED', 'This account has been suspended.');
        }
        const existingDevice = await tx.userDevice.findUnique({
          where: { keyHash },
          select: { id: true },
        });

        // Device limit (docs/SECURITY.md §3), for every role: an admin who hits it recovers
        // the same way as a student (device-reset email, or signing out elsewhere).
        const limit = await getDeviceLimit(tx);
        const activeDevices = await findActiveDevices(tx, user.id);
        const deviceIsActive =
          existingDevice !== null &&
          activeDevices.some((device) => device.id === existingDevice.id);
        if (!deviceIsActive && activeDevices.length >= limit) {
          return { blocked: true as const, limit, activeDevices };
        }

        // A fresh session on every login; the browser's previous one is retired.
        if (ctx.currentSessionId) {
          await revokeSession(tx, ctx.currentSessionId, 'LOGIN_REPLACED');
        }
        const now = new Date();
        const device = existingDevice
          ? await tx.userDevice.update({
              where: { id: existingDevice.id },
              data: { revokedAt: null, lastSeenAt: now, label },
              select: { id: true },
            })
          : await tx.userDevice.create({
              data: { userId: user.id, keyHash, label, firstSeenAt: now, lastSeenAt: now },
              select: { id: true },
            });
        // One live session per device: the device cookie copied into other browsers does not
        // give them a seat each (docs/SECURITY.md §3). The new session replaces any other.
        await tx.userSession.updateMany({
          where: { deviceId: device.id, revokedAt: null },
          data: { revokedAt: now, revokedReason: 'LOGIN_REPLACED' },
        });
        const created = await createSession(tx, {
          userId: user.id,
          role: user.role,
          deviceId: device.id,
          meta: ctx.meta,
        });
        await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: now } });
        await recordAudit(tx, {
          actorUserId: user.id,
          action: 'auth.login',
          entityType: 'UserSession',
          entityId: created.id,
          metadata: { deviceId: device.id, newDevice: existingDevice === null },
          meta: ctx.meta,
        });
        return { blocked: false as const, session: created };
      });

      if (outcome.blocked) {
        const { limit, activeDevices } = outcome;
        logger.warn({ event: 'auth.device_limit', userId: user.id, limit }, 'Device limit reached');
        await recordAudit(prisma, {
          actorUserId: user.id,
          action: 'auth.login_blocked',
          entityType: 'User',
          entityId: user.id,
          metadata: { reason: 'DEVICE_LIMIT_REACHED', limit },
          meta: ctx.meta,
        });
        throw new AppError(
          403,
          'DEVICE_LIMIT_REACHED',
          `You are already signed in on ${limit} device${limit === 1 ? '' : 's'}. ` +
            'Sign out on one of them, or ask for a "sign out of all devices" email.',
          undefined,
          { devices: toDeviceLimitDevices(activeDevices) },
        );
      }
      const { session } = outcome;

      logger.info({ event: 'auth.login', userId: user.id, sessionId: session.id }, 'Logged in');
      return {
        user,
        session,
        newDeviceToken: deviceToken === ctx.deviceToken ? null : deviceToken,
      };
    },

    async logout(auth: AuthContext, meta: RequestMeta): Promise<void> {
      await revokeSession(prisma, auth.session.id, 'LOGOUT');
      await recordAudit(prisma, {
        actorUserId: auth.user.id,
        action: 'auth.logout',
        entityType: 'UserSession',
        entityId: auth.session.id,
        meta,
      });
      logger.info({ event: 'auth.logout', userId: auth.user.id }, 'Logged out');
    },

    /** Consumes a verification token (single-use, 24 h) and marks the email verified. */
    async verifyEmail(token: string, meta: RequestMeta): Promise<void> {
      const invalid = new AppError(400, 'INVALID_TOKEN', INVALID_TOKEN_MESSAGE);
      const record = await prisma.emailVerificationToken.findUnique({
        where: { tokenHash: hashToken(token) },
        select: { id: true, userId: true, expiresAt: true, usedAt: true },
      });
      const now = new Date();
      if (!record || record.usedAt !== null || record.expiresAt <= now) throw invalid;

      await runTransaction(prisma, async (tx) => {
        await lockUserRow(tx, record.userId);
        // Conditional update: of two concurrent uses, only one can claim the token.
        const claimed = await tx.emailVerificationToken.updateMany({
          where: { id: record.id, usedAt: null },
          data: { usedAt: now },
        });
        if (claimed.count === 0) throw invalid;
        await tx.user.updateMany({
          where: { id: record.userId, emailVerifiedAt: null },
          data: { emailVerifiedAt: now },
        });
        await tx.emailVerificationToken.deleteMany({
          where: { userId: record.userId, usedAt: null },
        });
        await recordAudit(tx, {
          actorUserId: record.userId,
          action: 'user.email_verified',
          entityType: 'User',
          entityId: record.userId,
          meta,
        });
      });
      logger.info({ event: 'user.email_verified', userId: record.userId }, 'Email verified');
    },

    /** Emails a new verification link (older links stop working). No-op if already verified. */
    async resendVerification(user: SessionUser): Promise<void> {
      if (user.emailVerifiedAt !== null) return;
      const token = await runTransaction(prisma, (tx) => issueEmailVerificationToken(tx, user.id));
      await sendVerificationEmail(user, token);
    },

    /**
     * Admin action (docs/API.md §8): emails a new verification link to an unverified account.
     * Already verified → 409. Returns whether the email provider accepted the message.
     */
    async adminResendVerification(
      userId: string,
      actorUserId: string,
      meta: RequestMeta,
    ): Promise<boolean> {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, emailVerifiedAt: true },
      });
      if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
      if (user.emailVerifiedAt !== null) {
        throw new AppError(409, 'ILLEGAL_STATE', 'This email address is already confirmed.');
      }
      const token = await runTransaction(prisma, async (tx) => {
        const issued = await issueEmailVerificationToken(tx, user.id);
        await recordAudit(tx, {
          actorUserId,
          action: 'auth.verification_resent',
          entityType: 'User',
          entityId: user.id,
          metadata: { byAdmin: true },
          meta,
        });
        return issued;
      });
      return sendVerificationEmail(user, token);
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
