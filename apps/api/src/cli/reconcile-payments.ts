// The `reconcile-payments` job (docs/ARCHITECTURE.md §8): asks the payment gateway about orders
// still PENDING after 15 minutes, AUTHORIZED payments and refunds still PENDING, and applies the
// answers through the same state machine as the verify endpoint and webhooks. A safety net for
// lost browser callbacks and webhooks; idempotent. It also cancels abandoned unpaid orders (as
// the daily cleanup does), which gives their coupon reservations back within about half an
// hour. Run it from cron every ~30 minutes, from apps/api:
//   development:  npm run jobs:reconcile-payments
//   production:   npm run jobs:reconcile-payments:dist   (after `npm run build`)
import { parseEnv } from '../config/env.js';
import { loadEnvFile } from '../config/load-env.js';
import { createLogger } from '../config/logger.js';
import { createPrismaClient } from '../lib/prisma.js';
import { createEmailService } from '../modules/email/email.service.js';
import { createPaymentService } from '../modules/payments/payments.service.js';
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
  const result = await payments.reconcile();
  // Also here (not only in the daily cleanup): an abandoned checkout holds its coupon
  // reservation, so a limited coupon looked used up for up to a day.
  const stale = await payments.cancelStaleOrders();
  logger.info(
    { ...result, staleCancelled: stale.cancelled, staleFailed: stale.failed },
    'reconcile-payments finished',
  );
  process.exitCode = result.failed > 0 || stale.failed > 0 ? 1 : 0;
} catch (err) {
  logger.error({ err }, 'reconcile-payments failed');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
