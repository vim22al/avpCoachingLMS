import type { Request } from 'express';
import { idSchema } from '@avp/shared';
import { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../utils/app-error.js';

export const notFound = (what: string) => new AppError(404, 'NOT_FOUND', `${what} not found.`);

/** A route id parameter; anything that is not a UUID behaves like an unknown id (404). */
export function paramId(req: Request, name: string, what: string): string {
  const value = (req.params as Record<string, string | undefined>)[name];
  const parsed = idSchema.safeParse(value);
  if (!parsed.success) throw notFound(what);
  return parsed.data;
}

export function validationError(path: string, message: string): AppError {
  return new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ path, message }]);
}

export function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

/** "Intro to C++ & Go!" → "intro-to-c-go"; never empty (falls back to `fallback`). */
export function slugify(text: string, maxLength: number, fallback: string): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/, '');
  return slug.length >= 2 ? slug : fallback;
}

/**
 * The first free slug among `base`, `base-2`, `base-3`, … (kept within `maxLength`).
 * `taken` lists existing slugs that start with the base.
 */
export function firstFreeSlug(base: string, taken: Iterable<string>, maxLength: number): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, maxLength - suffix.length).replace(/-+$/, '')}${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
}

/**
 * Locks the course row until the transaction ends. Every curriculum write takes it first, so
 * concurrent edits of one course (append, reorder, move, delete) are serialised and positions
 * stay contiguous. Returns false if the course does not exist.
 */
export async function lockCourseRow(
  tx: Prisma.TransactionClient,
  courseId: string,
): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM courses WHERE id = ${courseId} FOR UPDATE`;
  return rows.length > 0;
}

/** True when `ids` is exactly `expected` in some order (no missing, extra or repeated ids). */
export function isExactPermutation(ids: readonly string[], expected: readonly string[]): boolean {
  if (ids.length !== expected.length) return false;
  const expectedSet = new Set(expected);
  const seen = new Set<string>();
  for (const id of ids) {
    if (!expectedSet.has(id) || seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

export const toIso = (date: Date | null): string | null => (date ? date.toISOString() : null);
