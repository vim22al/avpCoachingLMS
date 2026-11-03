// The `cleanup` job (docs/ARCHITECTURE.md §8): checks pending orders older than 2 hours with the
// gateway one last time and CANCELS the unpaid ones (kept, never deleted; their coupon
// reservation is released), then deletes expired sessions and used/expired one-time tokens.
// Idempotent; run it from cron daily, from apps/api:
//   development:  npm run jobs:cleanup
//   production:   npm run jobs:cleanup:dist   (after `npm run build`)
import { parseEnv } from '../config/env.js';
import { loadEnvFile } from '../config/load-env.js';
import { createLogger } from '../config/logger.js';
import { createPrismaClient } from '../lib/prisma.js';
import { createEmailService } from '../modules/email/email.service.js';
import {
  createPaymentService,
  deleteExpiredAuthRecords,
} from '../modules/payments/payments.service.js';
import { createEmailProvider } from '../providers/email/index.js';
import { createPaymentGateway } from '../providers/payment/index.js';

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
  const payments = createPaymentService({
    prisma,
    gateway: createPaymentGateway(env),
    logger,
    emailService,
    env,
  });
  const orders = await payments.cancelStaleOrders();
  const auth = await deleteExpiredAuthRecords(prisma);
  logger.info({ orders, auth }, 'cleanup finished');
  process.exitCode = orders.failed > 0 ? 1 : 0;
} catch (err) {
  logger.error({ err }, 'cleanup failed');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
