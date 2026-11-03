import { execSync } from 'node:child_process';
import { TEST_DATABASE_URL } from './helpers/test-database.js';

/** Brings the test database schema up to date before any test file runs. */
export default function setup(): void {
  if (!/\/lms_test(\?|$)/.test(TEST_DATABASE_URL)) {
    throw new Error('TEST_DATABASE_URL must point at a database named lms_test.');
  }
  execSync('npx prisma migrate deploy', {
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'pipe',
  });
}
