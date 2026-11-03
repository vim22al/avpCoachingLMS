import {
  buildPaginationMeta,
  type createTestimonialRequestSchema,
  MAX_TESTIMONIALS,
  type updateTestimonialRequestSchema,
  type AdminTestimonial,
  type AdminTestimonialListQuery,
  type AdminTestimonialListResponse,
  type PublicTestimonial,
  type PublicTestimonialQuery,
  type ReorderTestimonialsRequest,
} from '@avp/shared';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import type { StorageProvider } from '../../providers/storage/index.js';
import { AppError } from '../../utils/app-error.js';
import { recordAudit } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { isExactPermutation, notFound, validationError } from '../courses/course-helpers.js';
import { thumbnailFields } from '../courses/course-media.js';
import { publicListWhere } from '../courses/public-projection.js';

// Testimonials (docs/API.md §4 GET /testimonials, §8 CRUD /admin/testimonials). Quotes are plain
// text (rendered escaped). Order is `position` (0…n−1, contiguous after every write); a
// testimonial may point at a course, shown publicly only while that course is listed.

const select = {
  id: true,
  authorName: true,
  authorTitle: true,
  quote: true,
  avatarKey: true,
  rating: true,
  isPublished: true,
  position: true,
  createdAt: true,
  updatedAt: true,
  course: { select: { id: true, title: true, slug: true, status: true, visibility: true } },
} as const satisfies Prisma.TestimonialSelect;

type Row = Prisma.TestimonialGetPayload<{ select: typeof select }>;

const ORDER: Prisma.TestimonialOrderByWithRelationInput[] = [
  { position: 'asc' },
  { createdAt: 'asc' },
  { id: 'asc' },
];
/** Most testimonials GET /testimonials returns. */
const PUBLIC_LIMIT = 50;

export function createTestimonialService({
  prisma,
  storage,
}: {
  prisma: PrismaClient;
  storage: StorageProvider;
}) {
  function toAdmin(row: Row): AdminTestimonial {
    return {
      id: row.id,
      authorName: row.authorName,
      authorTitle: row.authorTitle,
      quote: row.quote,
      avatarKey: row.avatarKey,
      avatarUrl: thumbnailFields(storage, row.avatarKey).thumbnailUrl,
      rating: row.rating,
      course: row.course
        ? { id: row.course.id, title: row.course.title, slug: row.course.slug }
        : null,
      isPublished: row.isPublished,
      position: row.position,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async function load(id: string): Promise<AdminTestimonial> {
    const row = await prisma.testimonial.findUnique({ where: { id }, select });
    if (!row) throw notFound('Testimonial');
    return toAdmin(row);
  }

  async function assertCourse(tx: Prisma.TransactionClient, courseId: string | null | undefined) {
    if (!courseId) return;
    const course = await tx.course.findUnique({ where: { id: courseId }, select: { id: true } });
    if (!course) throw validationError('courseId', 'Course not found');
  }

  /** Rewrites positions 0…n−1 in the given order. */
  async function writePositions(tx: Prisma.TransactionClient, ids: string[]) {
    for (const [position, id] of ids.entries()) {
      await tx.testimonial.update({ where: { id }, data: { position } });
    }
  }

  async function orderedIds(tx: Prisma.TransactionClient): Promise<string[]> {
    const rows = await tx.testimonial.findMany({ orderBy: ORDER, select: { id: true } });
    return rows.map((row) => row.id);
  }

  /** Serialises testimonial writes (positions stay contiguous under concurrent edits). */
  async function lockAll(tx: Prisma.TransactionClient) {
    await tx.$queryRaw`SELECT id FROM testimonials ORDER BY id FOR UPDATE`;
  }

  return {
    /** GET /testimonials — published, in admin order. With `courseId`: that course's only. */
    async listPublic(query: PublicTestimonialQuery): Promise<PublicTestimonial[]> {
      const rows = await prisma.testimonial.findMany({
        where: { isPublished: true, ...(query.courseId ? { courseId: query.courseId } : {}) },
        orderBy: ORDER,
        take: PUBLIC_LIMIT,
        select,
      });
      return rows.map((row) => {
        const avatar = thumbnailFields(storage, row.avatarKey);
        const listed =
          row.course?.status === publicListWhere.status &&
          row.course.visibility === publicListWhere.visibility;
        return {
          id: row.id,
          authorName: row.authorName,
          authorTitle: row.authorTitle,
          quote: row.quote,
          rating: row.rating,
          avatarUrl: avatar.thumbnailUrl,
          avatarSrcSet: avatar.thumbnailSrcSet,
          course:
            row.course && listed
              ? { id: row.course.id, slug: row.course.slug, title: row.course.title }
              : null,
        };
      });
    },

    /** GET /admin/testimonials */
    async adminList(query: AdminTestimonialListQuery): Promise<AdminTestimonialListResponse> {
      const where: Prisma.TestimonialWhereInput = {
        ...(query.courseId ? { courseId: query.courseId } : {}),
        ...(query.isPublished === undefined ? {} : { isPublished: query.isPublished }),
      };
      const [total, rows] = await Promise.all([
        prisma.testimonial.count({ where }),
        prisma.testimonial.findMany({
          where,
          orderBy: ORDER,
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select,
        }),
      ]);
      return { data: rows.map(toAdmin), meta: buildPaginationMeta(query, total) };
    },

    get: load,

    /** POST /admin/testimonials — appended at the end. */
    async create(
      auth: AuthContext,
      input: z.output<typeof createTestimonialRequestSchema>,
      meta: RequestMeta,
    ): Promise<AdminTestimonial> {
      const id = await runTransaction(prisma, async (tx) => {
        await lockAll(tx);
        const count = await tx.testimonial.count();
        if (count >= MAX_TESTIMONIALS) {
          throw new AppError(409, 'ILLEGAL_STATE', `At most ${MAX_TESTIMONIALS} testimonials.`);
        }
        await assertCourse(tx, input.courseId);
        const row = await tx.testimonial.create({
          data: {
            authorName: input.authorName,
            authorTitle: input.authorTitle ?? null,
            quote: input.quote,
            avatarKey: input.avatarKey ?? null,
            rating: input.rating ?? null,
            courseId: input.courseId ?? null,
            isPublished: input.isPublished ?? false,
            position: count,
          },
          select: { id: true },
        });
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'testimonial.create',
          entityType: 'Testimonial',
          entityId: row.id,
          meta,
        });
        return row.id;
      });
      return load(id);
    },

    /** PATCH /admin/testimonials/:testimonialId */
    async update(
      auth: AuthContext,
      id: string,
      input: z.output<typeof updateTestimonialRequestSchema>,
      meta: RequestMeta,
    ): Promise<AdminTestimonial> {
      await runTransaction(prisma, async (tx) => {
        const existing = await tx.testimonial.findUnique({ where: { id }, select: { id: true } });
        if (!existing) throw notFound('Testimonial');
        await assertCourse(tx, input.courseId);
        await tx.testimonial.update({
          where: { id },
          data: {
            ...(input.authorName !== undefined ? { authorName: input.authorName } : {}),
            ...(input.authorTitle !== undefined ? { authorTitle: input.authorTitle } : {}),
            ...(input.quote !== undefined ? { quote: input.quote } : {}),
            ...(input.avatarKey !== undefined ? { avatarKey: input.avatarKey } : {}),
            ...(input.rating !== undefined ? { rating: input.rating } : {}),
            ...(input.courseId !== undefined ? { courseId: input.courseId } : {}),
            ...(input.isPublished !== undefined ? { isPublished: input.isPublished } : {}),
          },
        });
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'testimonial.update',
          entityType: 'Testimonial',
          entityId: id,
          metadata: { fields: Object.keys(input) },
          meta,
        });
      });
      return load(id);
    },

    /** DELETE /admin/testimonials/:testimonialId — the rest close the gap. */
    async remove(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
      await runTransaction(prisma, async (tx) => {
        await lockAll(tx);
        const existing = await tx.testimonial.findUnique({ where: { id }, select: { id: true } });
        if (!existing) throw notFound('Testimonial');
        await tx.testimonial.delete({ where: { id } });
        await writePositions(tx, await orderedIds(tx));
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'testimonial.delete',
          entityType: 'Testimonial',
          entityId: id,
          meta,
        });
      });
    },

    /** PUT /admin/testimonials/order — must list every testimonial exactly once. */
    async reorder(
      auth: AuthContext,
      input: ReorderTestimonialsRequest,
      meta: RequestMeta,
    ): Promise<AdminTestimonial[]> {
      await runTransaction(prisma, async (tx) => {
        await lockAll(tx);
        if (!isExactPermutation(input.testimonialIds, await orderedIds(tx))) {
          throw validationError('testimonialIds', 'List every testimonial exactly once');
        }
        await writePositions(tx, input.testimonialIds);
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'testimonial.reorder',
          entityType: 'Testimonial',
          metadata: { count: input.testimonialIds.length },
          meta,
        });
      });
      const rows = await prisma.testimonial.findMany({ orderBy: ORDER, select });
      return rows.map(toAdmin);
    },
  };
}

export type TestimonialService = ReturnType<typeof createTestimonialService>;
