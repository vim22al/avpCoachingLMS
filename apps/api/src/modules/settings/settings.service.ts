import {
  adminSettingsSchema,
  SETTINGS_DEFAULTS,
  type AdminSettings,
  type UpdateAdminSettingsRequest,
} from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import { recordAudit, type Db } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { DEVICE_LIMIT_SETTING_KEY } from '../auth/device.service.js';
import { COMPLETION_THRESHOLD_SETTING_KEY } from '../learning/learning.service.js';
import { FEATURE_FLAG_KEYS } from './feature-flags.js';

// Platform settings (docs/API.md §8 GET/PATCH /admin/settings). Each value is one SiteSetting
// row; the keys below are read directly by the features they control (device limit at login,
// completion threshold in progress crediting, refund default in payments). None of them is
// ever part of the public GET /site.

export const REFUND_REVOKE_SETTING_KEY = 'refunds.revokeEnrollmentOnFullRefund';

const KEYS = {
  deviceLimit: DEVICE_LIMIT_SETTING_KEY,
  completionThresholdPercent: COMPLETION_THRESHOLD_SETTING_KEY,
  revokeEnrollmentOnFullRefund: REFUND_REVOKE_SETTING_KEY,
  ...FEATURE_FLAG_KEYS,
} as const;

/** Every SiteSetting key that is a platform setting (never public). */
export const PLATFORM_SETTING_KEYS: readonly string[] = Object.values(KEYS);

/** SiteSetting 'refunds.revokeEnrollmentOnFullRefund' (boolean), default true (D6). */
export async function getRevokeOnFullRefund(db: Db): Promise<boolean> {
  const row = await db.siteSetting.findUnique({
    where: { key: REFUND_REVOKE_SETTING_KEY },
    select: { value: true },
  });
  return typeof row?.value === 'boolean'
    ? row.value
    : SETTINGS_DEFAULTS.revokeEnrollmentOnFullRefund;
}

export async function readSettings(db: Db): Promise<AdminSettings> {
  const rows = await db.siteSetting.findMany({
    where: { key: { in: [...PLATFORM_SETTING_KEYS] } },
    select: { key: true, value: true },
  });
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  const pick = <T>(key: string, fallback: T, valid: (value: unknown) => value is T): T => {
    const value = stored.get(key);
    return valid(value) ? value : fallback;
  };
  const isBool = (value: unknown): value is boolean => typeof value === 'boolean';
  const isInt = (value: unknown): value is number => Number.isInteger(value);
  const candidate: AdminSettings = {
    deviceLimit: pick(KEYS.deviceLimit, SETTINGS_DEFAULTS.deviceLimit, isInt),
    completionThresholdPercent: pick(
      KEYS.completionThresholdPercent,
      SETTINGS_DEFAULTS.completionThresholdPercent,
      isInt,
    ),
    revokeEnrollmentOnFullRefund: pick(
      KEYS.revokeEnrollmentOnFullRefund,
      SETTINGS_DEFAULTS.revokeEnrollmentOnFullRefund,
      isBool,
    ),
    features: {
      quizzes: pick(KEYS.quizzes, SETTINGS_DEFAULTS.features.quizzes, isBool),
      certificates: pick(KEYS.certificates, SETTINGS_DEFAULTS.features.certificates, isBool),
      assignments: pick(KEYS.assignments, SETTINGS_DEFAULTS.features.assignments, isBool),
    },
  };
  // Out-of-range stored numbers fall back to the defaults, as their readers do.
  const parsed = adminSettingsSchema.safeParse(candidate);
  if (parsed.success) return parsed.data;
  const fixed = { ...candidate };
  for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if (field === 'deviceLimit' || field === 'completionThresholdPercent') {
      fixed[field] = SETTINGS_DEFAULTS[field];
    }
  }
  return fixed;
}

export function createSettingsService({ prisma }: { prisma: PrismaClient }) {
  return {
    get: () => readSettings(prisma),

    /** PATCH /admin/settings — writes only the fields sent; audit-logged with old → new. */
    async update(
      auth: AuthContext,
      input: UpdateAdminSettingsRequest,
      meta: RequestMeta,
    ): Promise<AdminSettings> {
      const writes: [string, Prisma.InputJsonValue][] = [];
      if (input.deviceLimit !== undefined) writes.push([KEYS.deviceLimit, input.deviceLimit]);
      if (input.completionThresholdPercent !== undefined) {
        writes.push([KEYS.completionThresholdPercent, input.completionThresholdPercent]);
      }
      if (input.revokeEnrollmentOnFullRefund !== undefined) {
        writes.push([KEYS.revokeEnrollmentOnFullRefund, input.revokeEnrollmentOnFullRefund]);
      }
      for (const flag of ['quizzes', 'certificates', 'assignments'] as const) {
        const value = input.features?.[flag];
        if (value !== undefined) writes.push([KEYS[flag], value]);
      }
      return runTransaction(prisma, async (tx) => {
        const before = await readSettings(tx);
        for (const [key, value] of writes) {
          await tx.siteSetting.upsert({
            where: { key },
            create: { key, value, updatedById: auth.user.id },
            update: { value, updatedById: auth.user.id },
          });
        }
        const after = await readSettings(tx);
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'settings.update',
          entityType: 'SiteSetting',
          metadata: { keys: writes.map(([key]) => key), before, after },
          meta,
        });
        return after;
      });
    },
  };
}

export type SettingsService = ReturnType<typeof createSettingsService>;
