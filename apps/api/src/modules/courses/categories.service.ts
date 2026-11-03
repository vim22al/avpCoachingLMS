import {
  CATEGORY_SLUG_MAX_LENGTH,
  type AdminCategory,
  type CreateCategoryRequest,
  type ReorderCategoriesRequest,
  type UpdateCategoryRequest,
} from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import { AppError } from '../../utils/app-error.js';
import { recordAudit } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import {
  firstFreeSlug,
  isExactPermutation,
  isUniqueViolation,
  notFound,
  slugify,
  validationError,
} from './course-helpers.js';

const categorySelect = {
  id: true,
  name: true,
  slug: true,
  position: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { courses: true } },
} as const satisfies Prisma.CourseCategorySelect;

type CategoryRow = Prisma.CourseCategoryGetPayload<{ select: typeof categorySelect }>;

function toAdminCategory(row: CategoryRow): AdminCategory {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    position: row.position,
    courseCount: row._count.courses,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const slugTaken = () =>
  new AppError(409, 'CONFLICT', 'Another category already uses this slug.', [
    { path: 'slug', message: 'This slug is already in use' },
  ]);

/** Rewrites category positions to 0..n-1 in the given order. */
async function writePositions(tx: Prisma.TransactionClient, ids: string[]): Promise<void> {
  for (const [position, id] of ids.entries()) {
    await tx.courseCategory.update({ where: { id }, data: { position } });
  }
}

/** Admin category management (docs/API.md §8). Categories in use cannot be deleted. */
export function createCategoryService({ prisma }: { prisma: PrismaClient }) {
  async function load(id: string): Promise<AdminCategory> {
    const row = await prisma.courseCategory.findUnique({ where: { id }, select: categorySelect });
    if (!row) throw notFound('Category');
    return toAdminCategory(row);
  }

  async function list(): Promise<AdminCategory[]> {
    const rows = await prisma.courseCategory.findMany({
      select: categorySelect,
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
    });
    return rows.map(toAdminCategory);
  }

  return {
    list,
    get: load,

    async create(
      auth: AuthContext,
      input: CreateCategoryRequest,
      meta: RequestMeta,
    ): Promise<AdminCategory> {
      try {
        const id = await runTransaction(prisma, async (tx) => {
          let slug = input.slug;
          if (slug === undefined) {
            const base = slugify(input.name, CATEGORY_SLUG_MAX_LENGTH, 'category');
            const taken = await tx.courseCategory.findMany({
              where: { slug: { startsWith: base } },
              select: { slug: true },
            });
            slug = firstFreeSlug(
              base,
              taken.map((row) => row.slug),
              CATEGORY_SLUG_MAX_LENGTH,
            );
          }
          // Locks the existing rows (as `reorder` does) so concurrent creates and reorders run
          // one after the other, then reads the last position afresh: READ COMMITTED sees rows
          // committed while this transaction waited for the lock, which the locking scan itself
          // may have passed. (Only the very first category of an empty table, with no row to
          // lock, could tie; ordering then falls back to the name.)
          await tx.$queryRaw`SELECT id FROM course_categories FOR UPDATE`;
          const last = await tx.courseCategory.aggregate({ _max: { position: true } });
          const position = (last._max.position ?? -1) + 1;
          const category = await tx.courseCategory.create({
            data: { name: input.name, slug, position },
            select: { id: true },
          });
          await recordAudit(tx, {
            actorUserId: auth.user.id,
            action: 'category.create',
            entityType: 'CourseCategory',
            entityId: category.id,
            metadata: { slug },
            meta,
          });
          return category.id;
        });
        return await load(id);
      } catch (err) {
        if (isUniqueViolation(err)) throw slugTaken();
        throw err;
      }
    },

    async update(
      auth: AuthContext,
      id: string,
      input: UpdateCategoryRequest,
      meta: RequestMeta,
    ): Promise<AdminCategory> {
      try {
        await runTransaction(prisma, async (tx) => {
          const existing = await tx.courseCategory.findUnique({ where: { id } });
          if (!existing) throw notFound('Category');
          await tx.courseCategory.update({ where: { id }, data: input });
          await recordAudit(tx, {
            actorUserId: auth.user.id,
            action: 'category.update',
            entityType: 'CourseCategory',
            entityId: id,
            metadata: { fields: Object.keys(input) },
            meta,
          });
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw slugTaken();
        throw err;
      }
      return load(id);
    },

    /** Deletes an unused category; one assigned to any course → 409 CONFLICT. */
    async remove(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
      await runTransaction(prisma, async (tx) => {
        const existing = await tx.courseCategory.findUnique({
          where: { id },
          select: categorySelect,
        });
        if (!existing) throw notFound('Category');
        if (existing._count.courses > 0) {
          throw new AppError(
            409,
            'CONFLICT',
            `This category is used by ${existing._count.courses} course(s). Remove it from those courses first.`,
          );
        }
        await tx.courseCategory.delete({ where: { id } });
        const remaining = await tx.courseCategory.findMany({
          select: { id: true },
          orderBy: [{ position: 'asc' }, { name: 'asc' }],
        });
        await writePositions(
          tx,
          remaining.map((row) => row.id),
        );
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'category.delete',
          entityType: 'CourseCategory',
          entityId: id,
          metadata: { slug: existing.slug },
          meta,
        });
      });
    },

    /** Sets the display order; the body must list every category exactly once. */
    async reorder(
      auth: AuthContext,
      input: ReorderCategoriesRequest,
      meta: RequestMeta,
    ): Promise<AdminCategory[]> {
      await runTransaction(prisma, async (tx) => {
        // Locks every category row so concurrent reorders apply one after the other.
        const current = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM course_categories FOR UPDATE`;
        if (
          !isExactPermutation(
            input.categoryIds,
            current.map((row) => row.id),
          )
        ) {
          throw validationError('categoryIds', 'List every category exactly once');
        }
        await writePositions(tx, input.categoryIds);
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'category.reorder',
          entityType: 'CourseCategory',
          meta,
        });
      });
      return list();
    },
  };
}

export type CategoryService = ReturnType<typeof createCategoryService>;
