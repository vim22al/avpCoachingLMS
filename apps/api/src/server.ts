import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from './app.js';
import { parseEnv } from './config/env.js';
import { loadEnvFile } from './config/load-env.js';
import { createLogger } from './config/logger.js';
import { createPrismaClient } from './lib/prisma.js';
import { createEmailProvider } from './providers/email/index.js';
import { createPaymentGateway } from './providers/payment/index.js';
import { createStorageProvider } from './providers/storage/index.js';
import { createVideoProvider } from './providers/video/index.js';
import { settleBackgroundTasks } from './utils/background-tasks.js';

loadEnvFile();
const env = parseEnv(process.env);
const logger = createLogger(env);

// A wrong path would only show up as 500s on every page, so it stops the start instead.
if (env.WEB_DIST_DIR && !existsSync(resolve(env.WEB_DIST_DIR, 'index.html'))) {
  logger.fatal(
    { webDistDir: resolve(env.WEB_DIST_DIR) },
    'WEB_DIST_DIR has no index.html: build the web app (npm run build) or fix the path',
  );
  process.exit(1);
}

const prisma = createPrismaClient(env);

const app = createApp({
  env,
  logger,
  prisma,
  emailProvider: createEmailProvider(env, logger),
  storage: createStorageProvider(env),
  videoProvider: createVideoProvider(env),
  paymentGateway: createPaymentGateway(env),
  checkDatabase: async () => {
    await prisma.$queryRaw`SELECT 1`;
  },
});

const server = app.listen(env.PORT, (error) => {
  if (error) {
    logger.fatal({ err: error }, 'Failed to start API server');
    process.exit(1);
  }
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'API server listening');
  if (env.NODE_ENV === 'production' && env.RAZORPAY_KEY_ID?.startsWith('rzp_test_')) {
    // Allowed only by RAZORPAY_ALLOW_TEST_KEYS=true (env.ts): a trial run before launch.
    logger.warn('Razorpay test-mode keys in production: payments move no real money');
  }
});

let shuttingDown = false;
/**
 * Stops taking requests, lets background tasks finish and exits. `exitCode` 1 after a crash, so
 * a supervisor such as systemd with Restart=on-failure starts the API again.
 */
function shutdown(signal: string, exitCode = 0): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down');
  const forceExit = setTimeout(() => process.exit(1), 10_000);
  forceExit.unref();
  server.close(() => {
    // Let queued emails (forgot-password, device-reset) finish before the database goes away.
    settleBackgroundTasks()
      .then(() => prisma.$disconnect())
      .catch((err: unknown) => logger.error({ err }, 'Error disconnecting from database'))
      .finally(() => process.exit(exitCode));
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  shutdown('unhandledRejection', 1);
});
