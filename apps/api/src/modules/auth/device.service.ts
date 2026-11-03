import type { DeviceLimitDevice } from '@avp/shared';
import type { Db } from '../audit/audit.service.js';
import { liveSessionWhere } from './session.service.js';
import { hashToken } from './tokens.js';

export const DEVICE_LIMIT_SETTING_KEY = 'auth.deviceLimit';
export const DEFAULT_DEVICE_LIMIT = 2;
const MAX_DEVICE_LIMIT = 20;

/** SiteSetting 'auth.deviceLimit' (integer 1–20); anything missing or invalid means the default. */
export async function getDeviceLimit(db: Db): Promise<number> {
  const setting = await db.siteSetting.findUnique({
    where: { key: DEVICE_LIMIT_SETTING_KEY },
    select: { value: true },
  });
  const value = setting?.value;
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_DEVICE_LIMIT
    ? value
    : DEFAULT_DEVICE_LIMIT;
}

/**
 * Device keys are stored per user: SHA-256 of `<did cookie>:<userId>`. One browser keeps a
 * single `did` cookie, yet two accounts used on it get separate UserDevice rows (keyHash is
 * globally unique) and a key seen for one user says nothing about another.
 */
export function deviceKeyHash(deviceToken: string, userId: string): string {
  return hashToken(`${deviceToken}:${userId}`);
}

export interface ActiveDevice {
  id: string;
  label: string;
  lastSeenAt: Date;
}

/** A user's devices that are not revoked and have at least one live session. */
export async function findActiveDevices(db: Db, userId: string): Promise<ActiveDevice[]> {
  return db.userDevice.findMany({
    where: { userId, revokedAt: null, sessions: { some: liveSessionWhere(new Date()) } },
    orderBy: { lastSeenAt: 'desc' },
    select: { id: true, label: true, lastSeenAt: true },
  });
}

export function toDeviceLimitDevices(devices: ActiveDevice[]): DeviceLimitDevice[] {
  return devices.map((device) => ({
    label: device.label,
    lastSeenAt: device.lastSeenAt.toISOString(),
  }));
}
