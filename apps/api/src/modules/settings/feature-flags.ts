import type { RequestHandler } from 'express';
import { SETTINGS_DEFAULTS, type FeatureFlags } from '@avp/shared';
import { AppError } from '../../utils/app-error.js';
import type { Db } from '../audit/audit.service.js';

// P2 feature flags (docs/API.md §8 settings). Kept apart from settings.service.ts so features
// can read them without importing the settings module (which imports the learning module).

export const FEATURE_FLAG_KEYS = {
  quizzes: 'features.quizzes',
  certificates: 'features.certificates',
  assignments: 'features.assignments',
} as const satisfies Record<keyof FeatureFlags, string>;

export type FeatureFlag = keyof FeatureFlags;

/** The stored flags; a missing or non-boolean value means the default (off). */
export async function getFeatureFlags(db: Db): Promise<FeatureFlags> {
  const rows = await db.siteSetting.findMany({
    where: { key: { in: Object.values(FEATURE_FLAG_KEYS) } },
    select: { key: true, value: true },
  });
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  const read = (flag: FeatureFlag): boolean => {
    const value = stored.get(FEATURE_FLAG_KEYS[flag]);
    return typeof value === 'boolean' ? value : SETTINGS_DEFAULTS.features[flag];
  };
  return {
    quizzes: read('quizzes'),
    certificates: read('certificates'),
    assignments: read('assignments'),
  };
}

export async function isFeatureEnabled(db: Db, flag: FeatureFlag): Promise<boolean> {
  return (await getFeatureFlags(db))[flag];
}

/** A switched-off feature behaves as if its routes did not exist (404). */
export async function assertFeatureEnabled(db: Db, flag: FeatureFlag): Promise<void> {
  if (!(await isFeatureEnabled(db, flag))) {
    throw new AppError(404, 'NOT_FOUND', 'Not found.');
  }
}

/**
 * Route guard: answers 404 while the feature is off, before any other check, so a switched-off
 * feature looks the same to everyone (signed in or not).
 */
export function featureGate(ensureEnabled: () => Promise<void>): RequestHandler {
  return (_req, _res, next) => {
    ensureEnabled().then(() => next(), next);
  };
}
