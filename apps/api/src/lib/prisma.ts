import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../generated/prisma/client.js';
import type { Env } from '../config/env.js';

export function createPrismaClient(
  env: Pick<Env, 'DATABASE_URL' | 'DATABASE_CONNECTION_LIMIT'>,
): PrismaClient {
  const url = new URL(env.DATABASE_URL);
  const adapter = new PrismaMariaDb({
    host: url.hostname,
    port: url.port ? Number(url.port) : 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.replace(/^\//, ''),
    connectionLimit: env.DATABASE_CONNECTION_LIMIT,
  });
  return new PrismaClient({ adapter });
}

export type { PrismaClient };
