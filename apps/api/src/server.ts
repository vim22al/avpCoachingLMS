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
});

let shuttingDown = false;
function shutdown(signal: string): void {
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
      .finally(() => process.exit(0));
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  shutdown('unhandledRejection');
});
