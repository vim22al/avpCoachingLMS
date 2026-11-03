import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import { createApp, type AppDeps } from '../../src/app.js';
import { parseEnv, type Env } from '../../src/config/env.js';
import { createLogger } from '../../src/config/logger.js';
import { createPrismaClient, type PrismaClient } from '../../src/lib/prisma.js';
import { MemoryEmailProvider } from '../../src/providers/email/memory-email-provider.js';
import { MockPaymentGateway } from '../../src/providers/payment/mock-payment-gateway.js';
import { LocalDiskStorage } from '../../src/providers/storage/local-disk-storage.js';
import { MockVideoProvider } from '../../src/providers/video/mock-video-provider.js';
import { TEST_DATABASE_URL } from './test-database.js';

export const TEST_ENV_SOURCE = {
  NODE_ENV: 'test',
  APP_URL: 'http://localhost:5173',
  DATABASE_URL: TEST_DATABASE_URL,
  SESSION_SECRET: 'test-session-secret-0123456789abcdefghijklmnop',
  // Limits are off by default so tests can repeat requests; rate-limit tests turn them on.
  RATE_LIMIT_ENABLED: 'false',
};

/** The Origin a browser on APP_URL sends; required on unsafe requests by the CSRF check. */
export const TEST_ORIGIN = 'http://localhost:5173';

/** Uploaded files from tests go to the OS temp folder, never into the repository. */
export const TEST_STORAGE_DIR = join(tmpdir(), 'avp-lms-test-storage');

let sharedPrisma: PrismaClient | undefined;

/** One Prisma client per test file, pointed at lms_test. Disconnect it in afterAll. */
export function getTestPrisma(): PrismaClient {
  sharedPrisma ??= createPrismaClient({
    DATABASE_URL: TEST_DATABASE_URL,
    DATABASE_CONNECTION_LIMIT: 3,
  });
  return sharedPrisma;
}

export async function disconnectTestPrisma(): Promise<void> {
  await sharedPrisma?.$disconnect();
  sharedPrisma = undefined;
}

export interface TestApp {
  app: Express;
  emails: MemoryEmailProvider;
  prisma: PrismaClient;
  storage: LocalDiskStorage;
  video: MockVideoProvider;
  payments: MockPaymentGateway;
}

export function buildTestAppWithDeps(
  overrides: {
    env?: Partial<Record<keyof Env, string>>;
    checkDatabase?: AppDeps['checkDatabase'];
  } = {},
): TestApp {
  const env = parseEnv({ ...TEST_ENV_SOURCE, ...overrides.env });
  const emails = new MemoryEmailProvider();
  const prisma = getTestPrisma();
  const storage = new LocalDiskStorage(TEST_STORAGE_DIR);
  const video = new MockVideoProvider();
  const payments = new MockPaymentGateway();
  const app = createApp({
    env,
    logger: createLogger(env),
    prisma,
    emailProvider: emails,
    storage,
    videoProvider: video,
    paymentGateway: payments,
    checkDatabase: overrides.checkDatabase ?? (() => Promise.resolve()),
  });
  return { app, emails, prisma, storage, video, payments };
}

export function buildTestApp(overrides: Parameters<typeof buildTestAppWithDeps>[0] = {}): Express {
  return buildTestAppWithDeps(overrides).app;
}
