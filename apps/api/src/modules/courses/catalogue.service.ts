import {
  buildPaginationMeta,
  courseSlugSchema,
  type PaginatedResponse,
  type PublicCategory,
  type PublicCourseCard,
  type PublicCourseDetail,
  type PublicCourseListQuery,
  type PublicCourseSort,
} from '@avp/shared';
import { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import type { StorageProvider } from '../../providers/storage/index.js';
import { notFound } from './course-helpers.js';
import {
  publicCourseCardSelect,
  publicCourseDetailSelect,
  publicDetailWhere,
  publicListWhere,
  toPublicCourseCard,
  toPublicCourseDetail,
} from './public-projection.js';

// Public catalogue (docs/API.md §4). Read-only and identical for every visitor.

export interface CatalogueServiceDeps {
  prisma: PrismaClient;
  storage: StorageProvider;
}

// Sorts that need computed values (effective price, enrollment count) cannot be expressed in a
// Prisma orderBy, so the page of ids is selected with SQL and the rows are then loaded through
// the explicit public select. Every ORDER BY ends with unique columns, so pages are stable.
const SORT_SQL: Record<PublicCourseSort, Prisma.Sql> = {
  newest: Prisma.sql`c.publishedAt DESC, c.id DESC`,
  // The price a buyer pays: the sale price when set, otherwise the list price.
  price: Prisma.sql`COALESCE(c.salePricePaise, c.pricePaise) ASC, c.publishedAt DESC, c.id DESC`,
  '-price': Prisma.sql`COALESCE(c.salePricePaise, c.pricePaise) DESC, c.publishedAt DESC, c.id DESC`,
  // Every enrollment ever created (any status): how many students chose the course.
  popular: Prisma.sql`(SELECT COUNT(*) FROM enrollments e WHERE e.courseId = c.id) DESC,
    c.publishedAt DESC, c.id DESC`,
};

/** `text` as a LIKE pattern matching it anywhere, with LIKE wildcards taken literally. */
export function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

function listFilterSql(query: PublicCourseListQuery): Prisma.Sql {
  const conditions: Prisma.Sql[] = [
    Prisma.sql`c.status = ${publicListWhere.status}`,
    Prisma.sql`c.visibility = ${publicListWhere.visibility}`,
  ];
  if (query.q) {
    const pattern = containsPattern(query.q);
    conditions.push(Prisma.sql`(c.title LIKE ${pattern} OR c.shortDescription LIKE ${pattern})`);
  }
  if (query.category) {
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM course_category_assignments a
      JOIN course_categories k ON k.id = a.categoryId
      WHERE a.courseId = c.id AND k.slug = ${query.category})`);
  }
  return Prisma.join(conditions, ' AND ');
}

export function createCatalogueService({ prisma, storage }: CatalogueServiceDeps) {
  return {
    /** GET /courses: listed, published courses (UNLISTED, DRAFT and ARCHIVED never appear). */
    async listCourses(query: PublicCourseListQuery): Promise<PaginatedResponse<PublicCourseCard>> {
      const where = listFilterSql(query);
      const [countRows, idRows] = await Promise.all([
        prisma.$queryRaw<{ total: bigint | number }[]>`
          SELECT COUNT(*) AS total FROM courses c WHERE ${where}`,
        prisma.$queryRaw<{ id: string }[]>`
          SELECT c.id FROM courses c WHERE ${where}
          ORDER BY ${SORT_SQL[query.sort]}
          LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
      ]);
      const total = Number(countRows[0]?.total ?? 0);
      const ids = idRows.map((row) => row.id);
      const rows =
        ids.length === 0
          ? []
          : await prisma.course.findMany({
              // The status filter is repeated so a course unpublished in between is never shown.
              where: { id: { in: ids }, ...publicListWhere },
              select: publicCourseCardSelect,
            });
      const byId = new Map(rows.map((row) => [row.id, row]));
      return {
        data: ids.flatMap((id) => {
          const row = byId.get(id);
          return row ? [toPublicCourseCard(storage, row)] : [];
        }),
        meta: buildPaginationMeta(query, total),
      };
    },

    /** GET /courses/:slug: a published course, listed or unlisted; anything else is 404. */
    async getCourse(slug: string): Promise<PublicCourseDetail> {
      const parsed = courseSlugSchema.safeParse(slug);
      if (!parsed.success) throw notFound('Course');
      const row = await prisma.course.findFirst({
        where: { slug: parsed.data, ...publicDetailWhere },
        select: publicCourseDetailSelect,
      });
      if (!row) throw notFound('Course');
      return toPublicCourseDetail(storage, row);
    },

    /** GET /categories: categories with at least one listed course, in admin order. */
    async listCategories(): Promise<PublicCategory[]> {
      const rows = await prisma.courseCategory.findMany({
        where: { courses: { some: { course: publicListWhere } } },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, slug: true },
      });
      return rows.map((row) => ({ id: row.id, name: row.name, slug: row.slug }));
    },
  };
}

export type CatalogueService = ReturnType<typeof createCatalogueService>;
