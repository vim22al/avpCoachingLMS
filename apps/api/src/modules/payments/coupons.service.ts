import {
  buildPaginationMeta,
  couponProblems,
  type AdminCoupon,
  type AdminCouponListQuery,
  type AdminCouponListResponse,
  type CreateCoupon,
  type UpdateCouponRequest,
} from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import { AppError } from '../../utils/app-error.js';
import { recordAudit, type Db } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { isUniqueViolation, notFound, toIso } from '../courses/course-helpers.js';
import { couponDiscountPaise, couponIneligibility, type CouponRule } from './payment-rules.js';

// Coupons (docs/PRD.md §4.11, API.md §8): admin CRUD, and the server-side evaluation used by
// checkout. Uses are counted as RESERVED + CONFIRMED redemptions; checkout counts them while
// holding the coupon's row lock, so concurrent orders can never exceed a limit.

type Tx = Prisma.TransactionClient;

const couponSelect = {
  id: true,
  code: true,
  type: true,
  percentOff: true,
  amountOffPaise: true,
  maxDiscountPaise: true,
  minOrderPaise: true,
  startsAt: true,
  expiresAt: true,
  maxRedemptions: true,
  perUserLimit: true,
  appliesToAllCourses: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  courses: { select: { course: { select: { id: true, title: true } } } },
} as const satisfies Prisma.CouponSelect;

type CouponRow = Prisma.CouponGetPayload<{ select: typeof couponSelect }>;

const couponNotFound = () => notFound('Coupon');
export const invalidCoupon = (message: string) => new AppError(400, 'INVALID_COUPON', message);

/** Redemption counts that use up a coupon. */
const IN_USE = ['RESERVED', 'CONFIRMED'] as const;

interface RedemptionCounts {
  reserved: number;
  confirmed: number;
  /** Every redemption, released ones included (any one locks the code). */
  any: number;
}
const NO_REDEMPTIONS: RedemptionCounts = { reserved: 0, confirmed: 0, any: 0 };

function toAdminCoupon(row: CouponRow, counts: RedemptionCounts): AdminCoupon {
  return {
    id: row.id,
    code: row.code,
    type: row.type,
    percentOff: row.percentOff,
    amountOffPaise: row.amountOffPaise,
    maxDiscountPaise: row.maxDiscountPaise,
    minOrderPaise: row.minOrderPaise,
    startsAt: toIso(row.startsAt),
    expiresAt: toIso(row.expiresAt),
    maxRedemptions: row.maxRedemptions,
    perUserLimit: row.perUserLimit,
    appliesToAllCourses: row.appliesToAllCourses,
    courses: row.courses
      .map((link) => ({ id: link.course.id, title: link.course.title }))
      .sort((a, b) => a.title.localeCompare(b.title)),
    isActive: row.isActive,
    confirmedCount: counts.confirmed,
    reservedCount: counts.reserved,
    // Same rule as update(): the code cannot change once any redemption exists.
    codeLocked: counts.any > 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function redemptionCounts(
  db: Db,
  couponIds: string[],
): Promise<Map<string, RedemptionCounts>> {
  const counts = new Map(couponIds.map((id) => [id, { ...NO_REDEMPTIONS }]));
  if (couponIds.length === 0) return counts;
  const groups = await db.couponRedemption.groupBy({
    by: ['couponId', 'status'],
    where: { couponId: { in: couponIds } },
    _count: { _all: true },
  });
  for (const group of groups) {
    const entry = counts.get(group.couponId);
    if (!entry) continue;
    entry.any += group._count._all;
    if (group.status === 'RESERVED') entry.reserved = group._count._all;
    else if (group.status === 'CONFIRMED') entry.confirmed = group._count._all;
  }
  return counts;
}

export interface CouponEvaluation {
  couponId: string;
  code: string;
  type: 'PERCENT' | 'FIXED';
  percentOff: number | null;
  discountPaise: number;
}

/**
 * Checks a code for one student, course and price, and returns the discount; throws
 * 400 INVALID_COUPON with the reason otherwise. With `lock`, the coupon row is locked first
 * (`SELECT … FOR UPDATE`) so the use counts stay true until the caller's transaction ends.
 */
export async function evaluateCoupon(
  db: Db,
  input: {
    code: string;
    userId: string;
    courseId: string;
    subtotalPaise: number;
    now: Date;
    lock: boolean;
  },
): Promise<CouponEvaluation> {
  if (input.lock) {
    await db.$queryRaw`SELECT id FROM coupons WHERE code = ${input.code} FOR UPDATE`;
  }
  const coupon = await db.coupon.findUnique({
    where: { code: input.code },
    include: { courses: { select: { courseId: true } } },
  });
  if (!coupon) throw invalidCoupon('This coupon code is not valid.');
  const [total, byUser] = await Promise.all([
    db.couponRedemption.count({ where: { couponId: coupon.id, status: { in: [...IN_USE] } } }),
    db.couponRedemption.count({
      where: { couponId: coupon.id, userId: input.userId, status: { in: [...IN_USE] } },
    }),
  ]);
  const rule: CouponRule = coupon;
  const problem = couponIneligibility(
    rule,
    {
      courseId: input.courseId,
      couponCourseIds: coupon.courses.map((link) => link.courseId),
      subtotalPaise: input.subtotalPaise,
      now: input.now,
    },
    { total, byUser },
  );
  if (problem) throw invalidCoupon(problem);
  return {
    couponId: coupon.id,
    code: coupon.code,
    type: coupon.type,
    percentOff: coupon.percentOff,
    discountPaise: couponDiscountPaise(rule, input.subtotalPaise),
  };
}

/** Marks an order's reservation CONFIRMED (payment captured) and counts the use. */
export async function confirmRedemption(
  tx: Tx,
  orderId: string,
): Promise<'confirmed' | 'late' | 'none'> {
  const redemption = await tx.couponRedemption.findUnique({
    where: { orderId },
    select: { id: true, status: true, couponId: true },
  });
  if (!redemption || redemption.status === 'CONFIRMED') return 'none';
  await tx.couponRedemption.update({
    where: { id: redemption.id },
    data: { status: 'CONFIRMED' },
  });
  await tx.coupon.update({
    where: { id: redemption.couponId },
    data: { redeemedCount: { increment: 1 } },
  });
  // A RELEASED reservation means the order had failed or been cancelled before the money
  // arrived; the student paid the discounted price, so the use counts even past the limit.
  return redemption.status === 'RELEASED' ? 'late' : 'confirmed';
}

/** Gives a pending order's reservation back (order failed, cancelled or expired). */
export async function releaseRedemption(tx: Tx, orderId: string): Promise<void> {
  await tx.couponRedemption.updateMany({
    where: { orderId, status: 'RESERVED' },
    data: { status: 'RELEASED' },
  });
}

async function assertCoursesExist(db: Db, courseIds: string[]): Promise<void> {
  if (courseIds.length === 0) return;
  const unique = [...new Set(courseIds)];
  const found = await db.course.count({ where: { id: { in: unique } } });
  if (found !== unique.length) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { path: 'courseIds', message: 'One or more courses do not exist' },
    ]);
  }
}

function problemsError(problems: { path: string; message: string }[]): AppError {
  return new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', problems);
}

const duplicateCode = () =>
  new AppError(409, 'CONFLICT', 'A coupon with this code already exists.');

export function createCouponService({ prisma }: { prisma: PrismaClient }) {
  async function load(db: Db, id: string): Promise<AdminCoupon> {
    const row = await db.coupon.findUnique({ where: { id }, select: couponSelect });
    if (!row) throw couponNotFound();
    const counts = await redemptionCounts(db, [id]);
    return toAdminCoupon(row, counts.get(id) ?? NO_REDEMPTIONS);
  }

  return {
    /** GET /admin/coupons — newest first. */
    async list(query: AdminCouponListQuery): Promise<AdminCouponListResponse> {
      const where: Prisma.CouponWhereInput = {
        ...(query.q ? { code: { contains: query.q.toUpperCase() } } : {}),
        ...(query.active ? { isActive: query.active === 'true' } : {}),
      };
      const [total, rows] = await Promise.all([
        prisma.coupon.count({ where }),
        prisma.coupon.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select: couponSelect,
        }),
      ]);
      const counts = await redemptionCounts(
        prisma,
        rows.map((row) => row.id),
      );
      return {
        data: rows.map((row) => toAdminCoupon(row, counts.get(row.id) ?? NO_REDEMPTIONS)),
        meta: buildPaginationMeta(query, total),
      };
    },

    get: (id: string) => load(prisma, id),

    /** POST /admin/coupons */
    async create(auth: AuthContext, input: CreateCoupon, meta: RequestMeta): Promise<AdminCoupon> {
      const courseIds = input.appliesToAllCourses ? [] : [...new Set(input.courseIds)];
      const id = await runTransaction(prisma, async (tx) => {
        await assertCoursesExist(tx, courseIds);
        let row: { id: string };
        try {
          row = await tx.coupon.create({
            data: {
              code: input.code,
              type: input.type,
              percentOff: input.percentOff,
              amountOffPaise: input.amountOffPaise,
              maxDiscountPaise: input.maxDiscountPaise,
              minOrderPaise: input.minOrderPaise,
              startsAt: input.startsAt ? new Date(input.startsAt) : null,
              expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
              maxRedemptions: input.maxRedemptions,
              perUserLimit: input.perUserLimit,
              appliesToAllCourses: input.appliesToAllCourses,
              isActive: input.isActive,
              courses: { create: courseIds.map((courseId) => ({ courseId })) },
            },
            select: { id: true },
          });
        } catch (err) {
          if (isUniqueViolation(err)) throw duplicateCode();
          throw err;
        }
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'coupon.create',
          entityType: 'Coupon',
          entityId: row.id,
          metadata: { code: input.code, type: input.type },
          meta,
        });
        return row.id;
      });
      return load(prisma, id);
    },

    /**
     * PATCH /admin/coupons/:couponId — changes apply to future orders only (reserved and
     * confirmed uses keep their discount). The code is fixed once anyone has used it.
     */
    async update(
      auth: AuthContext,
      id: string,
      input: UpdateCouponRequest,
      meta: RequestMeta,
    ): Promise<AdminCoupon> {
      await runTransaction(prisma, async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM coupons WHERE id = ${id} FOR UPDATE`;
        if (locked.length === 0) throw couponNotFound();
        const current = await tx.coupon.findUniqueOrThrow({
          where: { id },
          include: {
            courses: { select: { courseId: true } },
            _count: { select: { redemptions: true } },
          },
        });
        const merged = {
          type: input.type ?? current.type,
          percentOff: input.percentOff !== undefined ? input.percentOff : current.percentOff,
          amountOffPaise:
            input.amountOffPaise !== undefined ? input.amountOffPaise : current.amountOffPaise,
          maxDiscountPaise:
            input.maxDiscountPaise !== undefined
              ? input.maxDiscountPaise
              : current.maxDiscountPaise,
          startsAt: input.startsAt !== undefined ? input.startsAt : toIso(current.startsAt),
          expiresAt: input.expiresAt !== undefined ? input.expiresAt : toIso(current.expiresAt),
          appliesToAllCourses: input.appliesToAllCourses ?? current.appliesToAllCourses,
          courseIds: input.courseIds ?? current.courses.map((link) => link.courseId),
        };
        const problems = couponProblems(merged);
        if (problems.length > 0) throw problemsError(problems);
        if (
          input.code !== undefined &&
          input.code !== current.code &&
          current._count.redemptions > 0
        ) {
          throw new AppError(
            409,
            'ILLEGAL_STATE',
            'The code of a coupon that has been used cannot change. Create a new coupon instead.',
          );
        }
        const courseIds = merged.appliesToAllCourses ? [] : [...new Set(merged.courseIds)];
        const coursesChanged =
          input.courseIds !== undefined || input.appliesToAllCourses !== undefined;
        if (coursesChanged) await assertCoursesExist(tx, courseIds);
        try {
          await tx.coupon.update({
            where: { id },
            data: {
              ...(input.code !== undefined ? { code: input.code } : {}),
              type: merged.type,
              percentOff: merged.percentOff,
              amountOffPaise: merged.amountOffPaise,
              maxDiscountPaise: merged.maxDiscountPaise,
              startsAt: merged.startsAt ? new Date(merged.startsAt) : null,
              expiresAt: merged.expiresAt ? new Date(merged.expiresAt) : null,
              appliesToAllCourses: merged.appliesToAllCourses,
              ...(input.minOrderPaise !== undefined ? { minOrderPaise: input.minOrderPaise } : {}),
              ...(input.maxRedemptions !== undefined
                ? { maxRedemptions: input.maxRedemptions }
                : {}),
              ...(input.perUserLimit !== undefined ? { perUserLimit: input.perUserLimit } : {}),
              ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
            },
          });
        } catch (err) {
          if (isUniqueViolation(err)) throw duplicateCode();
          throw err;
        }
        if (coursesChanged) {
          await tx.couponCourse.deleteMany({ where: { couponId: id } });
          if (courseIds.length > 0) {
            await tx.couponCourse.createMany({
              data: courseIds.map((courseId) => ({ couponId: id, courseId })),
            });
          }
        }
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'coupon.update',
          entityType: 'Coupon',
          entityId: id,
          metadata: { code: input.code ?? current.code, fields: Object.keys(input) },
          meta,
        });
      });
      return load(prisma, id);
    },

    /** DELETE /admin/coupons/:couponId — only a coupon nobody has used; otherwise disable it. */
    async remove(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
      await runTransaction(prisma, async (tx) => {
        const coupon = await tx.coupon.findUnique({
          where: { id },
          select: { code: true, _count: { select: { redemptions: true, orders: true } } },
        });
        if (!coupon) throw couponNotFound();
        if (coupon._count.redemptions > 0 || coupon._count.orders > 0) {
          throw new AppError(
            409,
            'HAS_FINANCIAL_HISTORY',
            'This coupon has been used. Disable it instead of deleting it.',
          );
        }
        await tx.coupon.delete({ where: { id } });
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'coupon.delete',
          entityType: 'Coupon',
          entityId: id,
          metadata: { code: coupon.code },
          meta,
        });
      });
    },
  };
}

export type CouponService = ReturnType<typeof createCouponService>;
