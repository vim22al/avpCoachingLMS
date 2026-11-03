// The `expiry-reminders` job (docs/ARCHITECTURE.md §8, PRD §4.15): queues the reminder emails
// for enrollments ending within 7 days (one 7-day and one 1-day reminder per enrollment and end
// date, never repeated). The `email-outbox` job sends them. Idempotent; run it from cron daily
// (or hourly, for 1-day reminders closer to a day ahead), from apps/api:
//   development:  npm run jobs:expiry-reminders
//   production:   npm run jobs:expiry-reminders:dist   (after `npm run build`)
import { parseEnv } from '../config/env.js';
import { loadEnvFile } from '../config/load-env.js';
import { createLogger } from '../config/logger.js';
import { createPrismaClient } from '../lib/prisma.js';
import { createNotificationService } from '../modules/notifications/notifications.service.js';

loadEnvFile();
const env = parseEnv(process.env);
const logger = createLogger(env);
const prisma = createPrismaClient(env);

try {
  const result = await createNotificationService({ prisma, logger }).queueExpiryReminders();
  logger.info(result, 'expiry-reminders finished');
  process.exitCode = 0;
} catch (err) {
  logger.error({ err }, 'expiry-reminders failed');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
