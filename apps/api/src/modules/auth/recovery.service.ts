import type { Logger } from 'pino';
import type { Env } from '../../config/env.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import { AppError } from '../../utils/app-error.js';
import { recordAudit } from '../audit/audit.service.js';
import type { EmailService } from '../email/email.service.js';
import type { RequestMeta } from './auth-context.js';
import { hashPassword } from './password.js';
import { claimResetToken, issueResetToken } from './reset-tokens.js';
import { revokeUserDevices, revokeUserSessions } from './session.service.js';

export interface RecoveryServiceDeps {
  prisma: PrismaClient;
  emailService: EmailService;
  logger: Logger;
  env: Pick<Env, 'APP_URL'>;
}

const INVALID_TOKEN_MESSAGE = 'This link is invalid or has expired.';

/**
 * Account recovery by email (docs/API.md §3): forgot/reset password and the "sign out of all
 * devices" link that gets a student past DEVICE_LIMIT_REACHED. The two request methods never
 * reveal whether an account exists; routes run them in the background and always answer 204.
 */
export function createRecoveryService({ prisma, emailService, logger, env }: RecoveryServiceDeps) {
  const appUrl = env.APP_URL.replace(/\/$/, '');
  // Tokens go in the link's fragment (#token=…): browsers never send it, so it cannot reach
  // server, proxy or CDN access logs.

  /** The ACTIVE account with this (normalised) email, or null. Suspended users get no links. */
  async function findActiveUser(email: string) {
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, name: true, status: true },
    });
    return user?.status === 'ACTIVE' ? user : null;
  }

  type Recipient = { id: string; email: string; name: string };
  type LinkKind = 'passwordReset' | 'deviceReset';
  const LINKS = {
    passwordReset: {
      action: 'auth.password_reset_requested',
      template: 'auth.password-reset',
      path: '/reset-password',
    },
    deviceReset: {
      action: 'auth.device_reset_requested',
      template: 'auth.device-reset',
      path: '/device-reset',
    },
  } as const;

  /**
   * Issues a one-time link for `user` (retiring older ones), audit-logs the request (actor =
   * the admin who triggered it, or null for the self-service form) and emails it.
   */
  async function sendLink(
    kind: LinkKind,
    user: Recipient,
    actorUserId: string | null,
    meta: RequestMeta,
  ): Promise<boolean> {
    const link = LINKS[kind];
    const token = await runTransaction(prisma, async (tx) => {
      const issued = await issueResetToken(tx, kind, user.id);
      await recordAudit(tx, {
        actorUserId,
        action: link.action,
        entityType: 'User',
        entityId: user.id,
        ...(actorUserId ? { metadata: { byAdmin: true } } : {}),
        meta,
      });
      return issued;
    });
    logger.info(
      { event: link.action, userId: user.id, byAdmin: actorUserId !== null },
      'Link sent',
    );
    return emailService.send({
      template: link.template,
      to: user.email,
      userId: user.id,
      data: { name: user.name, link: `${appUrl}${link.path}#token=${token}` },
    });
  }

  /** The ACTIVE account with this id; a suspended or unknown account is refused. */
  async function activeUserById(userId: string): Promise<Recipient> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, name: true, status: true },
    });
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
    if (user.status !== 'ACTIVE') {
      throw new AppError(409, 'ILLEGAL_STATE', 'Reactivate this account first.');
    }
    return user;
  }

  return {
    /**
     * Admin action (docs/API.md §8): emails the user a password-reset link. The admin never
     * sees or sets the password. Returns whether the email provider accepted the message.
     */
    async adminSendPasswordReset(
      userId: string,
      actorUserId: string,
      meta: RequestMeta,
    ): Promise<boolean> {
      return sendLink('passwordReset', await activeUserById(userId), actorUserId, meta);
    },

    /** Admin action: emails the user a one-time "sign out of all devices" link. */
    async adminSendDeviceReset(
      userId: string,
      actorUserId: string,
      meta: RequestMeta,
    ): Promise<boolean> {
      return sendLink('deviceReset', await activeUserById(userId), actorUserId, meta);
    },

    /** Emails a password-reset link (30 min, single-use) if the email belongs to an account. */
    async requestPasswordReset(email: string, meta: RequestMeta): Promise<void> {
      const user = await findActiveUser(email);
      if (!user) {
        logger.info({ event: 'auth.password_reset_requested', known: false }, 'Reset requested');
        return;
      }
      await sendLink('passwordReset', user, null, meta);
    },

    /**
     * Sets a new password from a reset link and revokes every session of the user (all
     * devices are signed out). Clicking the emailed link also proves the address, so an
     * unverified email becomes verified. Returns the user id.
     */
    async resetPassword(token: string, password: string, meta: RequestMeta): Promise<string> {
      // Hash before the transaction: Argon2 is slow and must not hold row locks.
      const passwordHash = await hashPassword(password);
      const now = new Date();
      const result = await runTransaction(prisma, async (tx) => {
        const claimed = await claimResetToken(tx, 'passwordReset', token);
        if (!claimed) throw new AppError(400, 'INVALID_TOKEN', INVALID_TOKEN_MESSAGE);
        const user = await tx.user.update({
          where: { id: claimed.userId },
          data: { passwordHash },
          select: { id: true, email: true, name: true, emailVerifiedAt: true },
        });
        if (user.emailVerifiedAt === null) {
          await tx.user.update({ where: { id: user.id }, data: { emailVerifiedAt: now } });
        }
        const revokedSessions = await revokeUserSessions(tx, user.id, 'PASSWORD_RESET');
        await recordAudit(tx, {
          actorUserId: user.id,
          action: 'auth.password_reset',
          entityType: 'User',
          entityId: user.id,
          metadata: { revokedSessions },
          meta,
        });
        return { user, revokedSessions };
      });

      logger.info(
        {
          event: 'auth.password_reset',
          userId: result.user.id,
          revokedSessions: result.revokedSessions,
        },
        'Password reset',
      );
      await emailService.send({
        template: 'auth.password-changed',
        to: result.user.email,
        userId: result.user.id,
        data: { name: result.user.name },
      });
      return result.user.id;
    },

    /** Emails a one-time "sign out of all devices" link if the email belongs to an account. */
    async requestDeviceReset(email: string, meta: RequestMeta): Promise<void> {
      const user = await findActiveUser(email);
      if (!user) {
        logger.info(
          { event: 'auth.device_reset_requested', known: false },
          'Device reset requested',
        );
        return;
      }
      await sendLink('deviceReset', user, null, meta);
    },

    /**
     * Consumes a device-reset link: every device and session of the user is revoked, so the
     * next login (on any device) is within the device limit. Returns the user id.
     */
    async confirmDeviceReset(token: string, meta: RequestMeta): Promise<string> {
      const result = await runTransaction(prisma, async (tx) => {
        const claimed = await claimResetToken(tx, 'deviceReset', token);
        if (!claimed) throw new AppError(400, 'INVALID_TOKEN', INVALID_TOKEN_MESSAGE);
        const revokedSessions = await revokeUserDevices(tx, claimed.userId, 'DEVICE_RESET');
        await recordAudit(tx, {
          actorUserId: claimed.userId,
          action: 'auth.device_reset',
          entityType: 'User',
          entityId: claimed.userId,
          metadata: { revokedSessions },
          meta,
        });
        return { userId: claimed.userId, revokedSessions };
      });
      logger.info(
        {
          event: 'auth.device_reset',
          userId: result.userId,
          revokedSessions: result.revokedSessions,
        },
        'All devices signed out',
      );
      return result.userId;
    },
  };
}

export type RecoveryService = ReturnType<typeof createRecoveryService>;
