import { randomBytes } from 'node:crypto';
import type { Role } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import type { Db } from '../audit/audit.service.js';
import { sessionUserSelect, type AuthContext, type RequestMeta } from './auth-context.js';
import { generateToken, hashToken, isWellFormedToken } from './tokens.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Idle (sliding) and absolute lifetimes per role (docs/SECURITY.md §2). */
export const SESSION_LIFETIMES: Record<Role, { idleMs: number; absoluteMs: number }> = {
  STUDENT: { idleMs: 7 * DAY_MS, absoluteMs: 30 * DAY_MS },
  ADMIN: { idleMs: 12 * HOUR_MS, absoluteMs: 7 * DAY_MS },
};

/** lastSeenAt / idle expiry are written at most this often per session. */
export const SESSION_TOUCH_INTERVAL_MS = 60_000;

const USER_AGENT_MAX_LENGTH = 255;
const IP_MAX_LENGTH = 45;

export type SessionRevokeReason =
  | 'LOGOUT'
  | 'LOGIN_REPLACED'
  | 'USER_REVOKED'
  | 'DEVICE_REVOKED'
  | 'DEVICE_RESET'
  | 'ADMIN_REVOKED'
  | 'PASSWORD_CHANGED'
  | 'PASSWORD_RESET'
  | 'SUSPENDED';

/** Where-clause fragment for sessions that can still authenticate. */
export function liveSessionWhere(now: Date) {
  return { revokedAt: null, expiresAt: { gt: now }, idleExpiresAt: { gt: now } };
}

export interface NewSession {
  /** Raw token for the cookie. Only its SHA-256 is stored. */
  token: string;
  id: string;
  expiresAt: Date;
}

export async function createSession(
  db: Db,
  input: { userId: string; role: Role; deviceId: string | null; meta: RequestMeta },
): Promise<NewSession> {
  const token = generateToken();
  const now = new Date();
  const lifetime = SESSION_LIFETIMES[input.role];
  const expiresAt = new Date(now.getTime() + lifetime.absoluteMs);
  const session = await db.userSession.create({
    data: {
      userId: input.userId,
      deviceId: input.deviceId,
      tokenHash: hashToken(token),
      csrfSecret: randomBytes(32).toString('hex'),
      ipAddress: input.meta.ip?.slice(0, IP_MAX_LENGTH) ?? null,
      userAgent: input.meta.userAgent?.slice(0, USER_AGENT_MAX_LENGTH) ?? null,
      createdAt: now,
      lastSeenAt: now,
      idleExpiresAt: new Date(now.getTime() + lifetime.idleMs),
      expiresAt,
    },
    select: { id: true },
  });
  return { token, id: session.id, expiresAt };
}

export type SessionLookup =
  { status: 'none' } | { status: 'rejected' } | { status: 'valid'; auth: AuthContext };

/**
 * Resolves a session cookie value. Unknown, revoked and expired sessions, and sessions of
 * suspended users, are all 'rejected' (the caller treats the request as anonymous).
 * Sliding expiry is refreshed at most once per SESSION_TOUCH_INTERVAL_MS.
 */
export async function resolveSession(
  prisma: PrismaClient,
  token: string | undefined,
): Promise<SessionLookup> {
  if (token === undefined || token === '') return { status: 'none' };
  if (!isWellFormedToken(token)) return { status: 'rejected' };

  const session = await prisma.userSession.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      csrfSecret: true,
      deviceId: true,
      lastSeenAt: true,
      idleExpiresAt: true,
      expiresAt: true,
      revokedAt: true,
      user: { select: sessionUserSelect },
    },
  });
  const now = new Date();
  if (
    !session ||
    session.revokedAt !== null ||
    session.expiresAt <= now ||
    session.idleExpiresAt <= now
  ) {
    return { status: 'rejected' };
  }
  if (session.user.status !== 'ACTIVE') {
    // Suspension revokes sessions; this catches any that slipped through.
    await revokeSession(prisma, session.id, 'SUSPENDED');
    return { status: 'rejected' };
  }

  if (now.getTime() - session.lastSeenAt.getTime() >= SESSION_TOUCH_INTERVAL_MS) {
    const idleExpiresAt = new Date(
      Math.min(
        now.getTime() + SESSION_LIFETIMES[session.user.role].idleMs,
        session.expiresAt.getTime(),
      ),
    );
    await prisma.userSession.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { lastSeenAt: now, idleExpiresAt },
    });
    if (session.deviceId) {
      await prisma.userDevice.updateMany({
        where: { id: session.deviceId },
        data: { lastSeenAt: now },
      });
    }
  }

  return {
    status: 'valid',
    auth: {
      user: session.user,
      session: {
        id: session.id,
        csrfSecret: session.csrfSecret,
        deviceId: session.deviceId,
        expiresAt: session.expiresAt,
      },
    },
  };
}

/** Revokes one session. Returns false if it was already revoked or does not exist. */
export async function revokeSession(
  db: Db,
  sessionId: string,
  reason: SessionRevokeReason,
): Promise<boolean> {
  const result = await db.userSession.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
  return result.count > 0;
}

/** Revokes every live session of a user, optionally keeping one (e.g. the current session). */
export async function revokeUserSessions(
  db: Db,
  userId: string,
  reason: SessionRevokeReason,
  options: { exceptSessionId?: string } = {},
): Promise<number> {
  const result = await db.userSession.updateMany({
    where: {
      userId,
      revokedAt: null,
      ...(options.exceptSessionId ? { id: { not: options.exceptSessionId } } : {}),
    },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
  return result.count;
}

/** Revokes a device and all of its sessions (device-limit management). */
export async function revokeDevice(
  db: Db,
  deviceId: string,
  reason: SessionRevokeReason,
): Promise<number> {
  const now = new Date();
  await db.userDevice.updateMany({
    where: { id: deviceId, revokedAt: null },
    data: { revokedAt: now },
  });
  const result = await db.userSession.updateMany({
    where: { deviceId, revokedAt: null },
    data: { revokedAt: now, revokedReason: reason },
  });
  return result.count;
}

/** Revokes every device of a user and all their sessions ("sign out everywhere"). */
export async function revokeUserDevices(
  db: Db,
  userId: string,
  reason: SessionRevokeReason,
): Promise<number> {
  await db.userDevice.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return revokeUserSessions(db, userId, reason);
}
