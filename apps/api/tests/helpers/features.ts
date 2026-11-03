import type { PrismaClient } from '../../src/lib/prisma.js';
import { FEATURE_FLAG_KEYS, type FeatureFlag } from '../../src/modules/settings/feature-flags.js';

/** Turns a P2 feature on or off for the whole test database. */
export async function setFeature(
  prisma: PrismaClient,
  flag: FeatureFlag,
  enabled: boolean,
): Promise<void> {
  const key = FEATURE_FLAG_KEYS[flag];
  await prisma.siteSetting.upsert({
    where: { key },
    create: { key, value: enabled },
    update: { value: enabled },
  });
}

/** Back to the defaults (every flag off). */
export async function resetFeatures(prisma: PrismaClient): Promise<void> {
  await prisma.siteSetting.deleteMany({ where: { key: { in: Object.values(FEATURE_FLAG_KEYS) } } });
}
