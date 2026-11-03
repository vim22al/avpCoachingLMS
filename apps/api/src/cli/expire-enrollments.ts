// The `expire-enrollments` job (docs/ARCHITECTURE.md §8): marks ACTIVE enrollments whose end
// date has passed as EXPIRED. Access checks already refuse them, so a late or missed run only
// delays the status change. Idempotent; run it from cron hourly, from apps/api:
//   development:  npm run jobs:expire-enrollments
//   production:   npm run jobs:expire-enrollments:dist   (after `npm run build`)
import { parseEnv } from '../config/env.js';
import { loadEnvFile } from '../config/load-env.js';
import { createLogger } from '../config/logger.js';
import { createPrismaClient } from '../lib/prisma.js';
import { createEnrollmentService } from '../modules/enrollments/enrollments.service.js';

loadEnvFile();
const env = parseEnv(process.env);
const logger = createLogger(env);
const prisma = createPrismaClient(env);

try {
  const result = await createEnrollmentService({ prisma, logger }).expireLapsed();
  logger.info(result, 'expire-enrollments finished');
  process.exitCode = 0;
} catch (err) {
  logger.error({ err }, 'expire-enrollments failed');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
