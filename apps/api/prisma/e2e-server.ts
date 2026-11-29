// END-TO-END TESTS ONLY. Started by apps/web/playwright.config.ts (`npm run e2e:server`).
// Brings the e2e database up to date (created on first run, never wiped: the tests use unique
// names), adds the default settings and the e2e admin when missing, then runs the API and copies
// its log to E2E_LOG_FILE so the tests can read the dev emails (verification links). To start
// from an empty database, drop lms_e2e by hand.
import { execSync, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { loadEnvFile } from '../src/config/load-env.js';
import { createPrismaClient } from '../src/lib/prisma.js';
import { createAdmin } from '../src/modules/auth/create-admin.service.js';

loadEnvFile();

// The admin the e2e tests log in with (apps/web/e2e/env.ts). Only ever exists in lms_e2e.
const E2E_ADMIN = {
  email: 'e2e-admin@example.com',
  name: 'E2E Admin',
  password: 'e2e admin correct horse',
};

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (process.env.NODE_ENV === 'production')
  fail('Refusing to run e2e setup with NODE_ENV=production.');
const databaseUrl = process.env.DATABASE_URL ?? '';
// Test data piles up in this database: never point it at anything but a database named *_e2e.
if (!/_e2e$/.test(new URL(databaseUrl || 'mysql://x/').pathname)) {
  fail('e2e setup needs DATABASE_URL to point at a database whose name ends in _e2e.');
}
const logFile = process.env.E2E_LOG_FILE ?? fail('E2E_LOG_FILE is not set.');

execSync('npx prisma migrate deploy', { stdio: 'inherit' });
execSync('npx prisma db seed', { stdio: 'inherit' });

const prisma = createPrismaClient({ DATABASE_URL: databaseUrl, DATABASE_CONNECTION_LIMIT: 2 });
try {
  // Left from an earlier run otherwise.
  const existing = await prisma.user.findUnique({ where: { email: E2E_ADMIN.email } });
  if (!existing) await createAdmin(prisma, E2E_ADMIN);
  // Every test logs in with a fresh browser (a new device each time) on two viewports.
  await prisma.siteSetting.update({ where: { key: 'auth.deviceLimit' }, data: { value: 20 } });
} finally {
  await prisma.$disconnect();
}

mkdirSync(dirname(logFile), { recursive: true });
const log = createWriteStream(logFile, { flags: 'w' });
const server = spawn('npx tsx src/server.ts', { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
// Errors stay on stderr, so Playwright shows why the API did not start (env validation, a
// database login) instead of only "webServer exited early".
for (const [stream, out] of [
  [server.stdout, process.stdout],
  [server.stderr, process.stderr],
] as const) {
  stream.on('data', (chunk: Buffer) => {
    log.write(chunk);
    out.write(chunk);
  });
}
server.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.kill(signal));
}
