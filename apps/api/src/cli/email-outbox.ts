// The `email-outbox` job (docs/ARCHITECTURE.md §8): sends queued notifications (enrollment
// confirmations, expiry reminders, announcements, and retries of failed purchase/support
// emails). A failed send is retried with backoff (2, 4, 8, 16 minutes); after 5 attempts the
// row is FAILED. Rows are claimed one by one, so overlapping runs never send an email twice.
// Idempotent; run it from cron every 1–5 minutes, from apps/api:
//   development:  npm run jobs:email-outbox
//   production:   npm run jobs:email-outbox:dist   (after `npm run build`)
import { parseEnv } from '../config/env.js';
import { loadEnvFile } from '../config/load-env.js';
import { createLogger } from '../config/logger.js';
import { createPrismaClient } from '../lib/prisma.js';
import { runOutbox } from '../modules/email/outbox-job.js';
import { createEmailService } from '../modules/email/email.service.js';
import { createEmailProvider } from '../providers/email/index.js';

loadEnvFile();
const env = parseEnv(process.env);
const logger = createLogger(env);
const prisma = createPrismaClient(env);

try {
  const emailService = createEmailService({
    prisma,
    provider: createEmailProvider(env, logger),
    logger,
    env,
  });
  const result = await runOutbox(emailService);
  logger.info(result, 'email-outbox finished');
  process.exitCode = 0;
} catch (err) {
  logger.error({ err }, 'email-outbox failed');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
