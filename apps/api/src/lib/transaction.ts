import { Prisma } from '../generated/prisma/client.js';
import type { PrismaClient } from './prisma.js';

const MAX_ATTEMPTS = 3;

// Prisma's defaults are 2 s to get a connection and start, 5 s for the whole transaction.
// Writes that queue on a row lock (logins of one user, curriculum edits of one course) hold a
// pooled connection while they wait, so a burst of them on a small pool can need longer than
// 2 s just to start. Past these limits the request fails with 503 SERVICE_BUSY (never a 500).
export const TRANSACTION_MAX_WAIT_MS = 10_000;
export const TRANSACTION_TIMEOUT_MS = 15_000;

function isWriteConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034';
}

/**
 * Runs an interactive transaction at READ COMMITTED, retrying it (a few times, with a short
 * jittered pause) when MySQL reports a deadlock or write conflict (Prisma P2034).
 *
 * READ COMMITTED: InnoDB takes no gap locks, so concurrent `deleteMany` + `create` on token
 * tables of different users cannot deadlock, and every read sees the latest committed rows
 * (needed after `lockUserRow`). The callback must only touch the database through `tx`, so a
 * retry repeats the whole unit of work. `timeoutMs` raises the time limit for the rare
 * transaction that waits on an outside service (never below TRANSACTION_TIMEOUT_MS).
 */
export async function runTransaction<T>(
  prisma: PrismaClient,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  options: { timeoutMs?: number } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: TRANSACTION_MAX_WAIT_MS,
        timeout: Math.max(options.timeoutMs ?? 0, TRANSACTION_TIMEOUT_MS),
      });
    } catch (err) {
      if (!isWriteConflict(err) || attempt >= MAX_ATTEMPTS) throw err;
      await new Promise((resolve) => setTimeout(resolve, 10 + Math.random() * 40 * attempt));
    }
  }
}

/**
 * Locks the user's row until the transaction ends (`SELECT … FOR UPDATE`). Taking it first
 * serialises account-level writes of one user (logins, token issue/claim) and avoids deadlocks
 * where two transactions hold shared foreign-key locks on the user row from child inserts and
 * then both try to update it. Returns false if the user does not exist.
 */
export async function lockUserRow(tx: Prisma.TransactionClient, userId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
  return rows.length > 0;
}

// Prisma codes for a busy database: P2024 connection pool timeout, P2028 transaction could not
// start in time / ran past its timeout, P2034 deadlock or write conflict (after the retries
// above), P2037 too many connections.
const BUSY_PRISMA_CODES = new Set(['P2024', 'P2028', 'P2034', 'P2037']);
// MySQL / MariaDB-driver codes passed through the driver adapter: pool timeout (45028), lock
// wait timeout (1205), deadlock (1213), too many connections (1040, 1203).
const BUSY_DRIVER_CODES = new Set(['45028', '1205', '1213', '1040', '1203']);

/**
 * True for errors that mean "the database is momentarily overloaded", not "the request is
 * wrong" or "the code is broken". The error handler answers these with 503 SERVICE_BUSY and a
 * Retry-After header; nothing was committed (the transaction rolled back or never started).
 */
export function isDatabaseBusyError(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (BUSY_PRISMA_CODES.has(err.code)) return true;
  const adapterError = (
    err.meta as { driverAdapterError?: { cause?: { originalCode?: unknown } } } | undefined
  )?.driverAdapterError;
  const code = adapterError?.cause?.originalCode;
  return typeof code === 'string' && BUSY_DRIVER_CODES.has(code);
}
