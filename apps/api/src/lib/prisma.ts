import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../generated/prisma/client.js';
import type { Env } from '../config/env.js';

type DatabaseEnv = Pick<Env, 'DATABASE_URL' | 'DATABASE_CONNECTION_LIMIT'>;

/** The mariadb PoolConfig options set here. */
export interface MariadbPoolOptions {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  connectionLimit: number;
  allowPublicKeyRetrieval: boolean;
}

/** MySQL on this machine: no network between the API and the database to intercept. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The mariadb pool options for DATABASE_URL.
 *
 * MySQL 8 users sign in with caching_sha2_password. After every MySQL restart (or FLUSH
 * PRIVILEGES) the server's login cache is empty, and the first login over plain TCP must
 * encrypt the password with the server's RSA key. Without `allowPublicKeyRetrieval` the driver
 * refuses ("RSA public key is not available client side"), so after a reboot the API and the
 * cron jobs could not reach the database until some other client had signed in. The key is
 * only fetched from a MySQL on this machine; a database on another host needs TLS instead
 * (docs/DEPLOYMENT.md §4).
 */
export function mariadbPoolConfig(env: DatabaseEnv): MariadbPoolOptions {
  const url = new URL(env.DATABASE_URL);
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.replace(/^\//, ''),
    connectionLimit: env.DATABASE_CONNECTION_LIMIT,
    allowPublicKeyRetrieval: LOOPBACK_HOSTS.has(url.hostname.toLowerCase()),
  };
}

export function createPrismaClient(env: DatabaseEnv): PrismaClient {
  return new PrismaClient({ adapter: new PrismaMariaDb(mariadbPoolConfig(env)) });
}

export type { PrismaClient };
