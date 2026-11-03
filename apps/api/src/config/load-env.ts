import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Loads apps/api/.env into process.env when the file exists.
 * Variables already set in the real environment take precedence, so production hosts
 * can inject secrets without any file on disk.
 */
export function loadEnvFile(path = resolve(process.cwd(), '.env')): void {
  if (existsSync(path)) {
    process.loadEnvFile(path);
  }
}
