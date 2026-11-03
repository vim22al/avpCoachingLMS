import type { Logger } from 'pino';
import type {
  ChangePasswordRequest,
  DeviceListItem,
  ProfileUser,
  SessionListItem,
  UpdateProfileRequest,
} from '@avp/shared';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import { AppError } from '../../utils/app-error.js';
import { approximateIp } from '../../utils/ip-approx.js';
import { recordAudit } from '../audit/audit.service.js';
import {
  sessionUserSelect,
  toAuthUser,
  type AuthContext,
  type RequestMeta,
} from '../auth/auth-context.js';
import { deviceLabelFromUserAgent } from '../auth/device-label.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import {
  liveSessionWhere,
  revokeDevice,
  revokeSession,
  revokeUserSessions,
} from '../auth/session.service.js';
import type { EmailService } from '../email/email.service.js';

export interface AccountServiceDeps {
  prisma: PrismaClient;
  emailService: EmailService;
  logger: Logger;
}

const profileSelect = { ...sessionUserSelect, phone: true, announcementEmails: true } as const;

// Ownership is part of every lookup: another user's id behaves exactly like an unknown id.
const notFound = (what: string) => new AppError(404, 'NOT_FOUND', `${what} not found.`);

/** The signed-in user's own account: profile, password, sessions and devices (/me). */
export function createAccountService({ prisma, emailService, logger }: AccountServiceDeps) {
  async function loadProfile(userId: string): Promise<ProfileUser> {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: profileSelect,
    });
    return {
      ...toAuthUser(user),
      phone: user.phone,
      announcementEmails: user.announcementEmails,
    };
  }

  return {
    getProfile(auth: AuthContext): Promise<ProfileUser> {
      return loadProfile(auth.user.id);
    },

    async updateProfile(
      auth: AuthContext,
      input: UpdateProfileRequest,
      meta: RequestMeta,
    ): Promise<ProfileUser> {
      const data = {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.announcementEmails !== undefined
          ? { announcementEmails: input.announcementEmails }
          : {}),
      };
      await runTransaction(prisma, async (tx) => {
        await tx.user.update({ where: { id: auth.user.id }, data });
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'user.profile_update',
          entityType: 'User',
          entityId: auth.user.id,
          // Which fields changed, never their values.
          metadata: { fields: Object.keys(data) },
          meta,
        });
      });
      return loadProfile(auth.user.id);
    },

    /**
     * Changes the password after checking the current one. Every other session is revoked;
     * the current one stays signed in. Sends a "password changed" notice.
     */
    async changePassword(
      auth: AuthContext,
      input: ChangePasswordRequest,
      meta: RequestMeta,
    ): Promise<void> {
      const { passwordHash: currentHash } = await prisma.user.findUniqueOrThrow({
        where: { id: auth.user.id },
        select: { passwordHash: true },
      });
      if (!(await verifyPassword(currentHash, input.currentPassword))) {
        logger.warn(
          { event: 'auth.password_change_failed', userId: auth.user.id },
          'Wrong current password',
        );
        throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
          { path: 'currentPassword', message: 'Current password is incorrect' },
        ]);
      }
      const passwordHash = await hashPassword(input.newPassword);
      const revokedSessions = await runTransaction(prisma, async (tx) => {
        await tx.user.update({ where: { id: auth.user.id }, data: { passwordHash } });
        // A pending reset link could otherwise undo the change.
        await tx.passwordResetToken.deleteMany({ where: { userId: auth.user.id, usedAt: null } });
        const revoked = await revokeUserSessions(tx, auth.user.id, 'PASSWORD_CHANGED', {
          exceptSessionId: auth.session.id,
        });
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'auth.password_change',
          entityType: 'User',
          entityId: auth.user.id,
          metadata: { revokedSessions: revoked },
          meta,
        });
        return revoked;
      });
      logger.info(
        { event: 'auth.password_change', userId: auth.user.id, revokedSessions },
        'Password changed',
      );
      await emailService.send({
        template: 'auth.password-changed',
        to: auth.user.email,
        userId: auth.user.id,
        data: { name: auth.user.name },
      });
    },

    /** The user's live sessions, most recently used first. */
    async listSessions(auth: AuthContext): Promise<SessionListItem[]> {
      const sessions = await prisma.userSession.findMany({
        where: { userId: auth.user.id, ...liveSessionWhere(new Date()) },
        orderBy: { lastSeenAt: 'desc' },
        select: {
          id: true,
          ipAddress: true,
          userAgent: true,
          createdAt: true,
          lastSeenAt: true,
          device: { select: { label: true } },
        },
      });
      return sessions.map((session) => ({
        id: session.id,
        deviceLabel:
          session.device?.label ?? deviceLabelFromUserAgent(session.userAgent ?? undefined),
        ipApprox: approximateIp(session.ipAddress),
        createdAt: session.createdAt.toISOString(),
        lastSeenAt: session.lastSeenAt.toISOString(),
        current: session.id === auth.session.id,
      }));
    },

    /**
     * Revokes one of the user's own live sessions (404 for anyone else's, or one that is
     * already over). Returns true when it was the current session, i.e. the caller signed out.
     */
    async revokeOwnSession(
      auth: AuthContext,
      sessionId: string,
      meta: RequestMeta,
    ): Promise<boolean> {
      const session = await prisma.userSession.findFirst({
        where: { id: sessionId, userId: auth.user.id, ...liveSessionWhere(new Date()) },
        select: { id: true },
      });
      if (!session || !(await revokeSession(prisma, session.id, 'USER_REVOKED'))) {
        throw notFound('Session');
      }
      await recordAudit(prisma, {
        actorUserId: auth.user.id,
        action: 'session.revoke',
        entityType: 'UserSession',
        entityId: session.id,
        meta,
      });
      logger.info(
        { event: 'session.revoke', userId: auth.user.id, sessionId: session.id },
        'Session revoked',
      );
      return session.id === auth.session.id;
    },

    /** The user's signed-in devices (not revoked, with at least one live session). */
    async listDevices(auth: AuthContext): Promise<DeviceListItem[]> {
      const live = liveSessionWhere(new Date());
      const devices = await prisma.userDevice.findMany({
        where: { userId: auth.user.id, revokedAt: null, sessions: { some: live } },
        orderBy: { lastSeenAt: 'desc' },
        select: {
          id: true,
          label: true,
          firstSeenAt: true,
          lastSeenAt: true,
          _count: { select: { sessions: { where: live } } },
        },
      });
      return devices.map((device) => ({
        id: device.id,
        label: device.label,
        firstSeenAt: device.firstSeenAt.toISOString(),
        lastSeenAt: device.lastSeenAt.toISOString(),
        activeSessions: device._count.sessions,
        current: device.id === auth.session.deviceId,
      }));
    },

    /**
     * Revokes one of the user's own devices and all its sessions, freeing a device-limit slot
     * (404 for anyone else's device or one already revoked). Returns true when it was the
     * current device, i.e. the caller signed out.
     */
    async revokeOwnDevice(
      auth: AuthContext,
      deviceId: string,
      meta: RequestMeta,
    ): Promise<boolean> {
      const revokedSessions = await runTransaction(prisma, async (tx) => {
        const device = await tx.userDevice.findFirst({
          where: { id: deviceId, userId: auth.user.id, revokedAt: null },
          select: { id: true },
        });
        if (!device) throw notFound('Device');
        const revoked = await revokeDevice(tx, device.id, 'DEVICE_REVOKED');
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'device.revoke',
          entityType: 'UserDevice',
          entityId: device.id,
          metadata: { revokedSessions: revoked },
          meta,
        });
        return revoked;
      });
      logger.info(
        { event: 'device.revoke', userId: auth.user.id, deviceId, revokedSessions },
        'Device revoked',
      );
      return deviceId === auth.session.deviceId;
    },
  };
}

export type AccountService = ReturnType<typeof createAccountService>;
