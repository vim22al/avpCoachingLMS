import { z } from 'zod';
import type { PaginationMeta } from './pagination.js';
import { paginationQuerySchema } from './pagination.js';
import { idSchema } from './courses.js';

// Coupons (docs/PRD.md §4.11, API.md §8 "coupons"). Prices and discounts are always computed on
// the server; the browser only ever sends a code.

export const COUPON_TYPES = ['PERCENT', 'FIXED'] as const;
export type CouponType = (typeof COUPON_TYPES)[number];

export const REDEMPTION_STATUSES = ['RESERVED', 'CONFIRMED', 'RELEASED'] as const;
export type RedemptionStatus = (typeof REDEMPTION_STATUSES)[number];

export const COUPON_CODE_MIN_LENGTH = 3;
export const COUPON_CODE_MAX_LENGTH = 40;
/** Largest amount a coupon can name (₹1 crore); far above any course price. */
export const COUPON_MAX_PAISE = 1_000_000_000;

/**
 * A coupon code as typed: trimmed and upper-cased, letters, digits, `-` and `_` only. Codes are
 * compared in this normalised form, so "welcome10" and "WELCOME10" are the same coupon.
 */
export const couponCodeSchema = z
  .string('Enter a coupon code')
  .trim()
  .toUpperCase()
  .min(COUPON_CODE_MIN_LENGTH, `Codes have at least ${COUPON_CODE_MIN_LENGTH} characters`)
  .max(COUPON_CODE_MAX_LENGTH, `Codes have at most ${COUPON_CODE_MAX_LENGTH} characters`)
  .regex(/^[A-Z0-9_-]+$/, 'Use letters, digits, - and _ only');

const paiseSchema = (label: string) =>
  z
    .number(`${label} must be a number`)
    .int(`${label} must be whole paise`)
    .min(1, `${label} must be at least 1 paise`)
    .max(COUPON_MAX_PAISE, `${label} is too large`);

const instantSchema = z.iso.datetime({ offset: true, message: 'Use an ISO date and time' });

const couponFields = {
  code: couponCodeSchema,
  type: z.enum(COUPON_TYPES),
  /** PERCENT coupons only: 1–100. */
  percentOff: z.number().int().min(1, 'At least 1%').max(100, 'At most 100%').nullable(),
  /** FIXED coupons only. */
  amountOffPaise: paiseSchema('Discount').nullable(),
  /** Optional cap for PERCENT coupons. */
  maxDiscountPaise: paiseSchema('Maximum discount').nullable(),
  /** The price (after any sale price) must be at least this for the coupon to apply. */
  minOrderPaise: z.number().int().min(0).max(COUPON_MAX_PAISE),
  startsAt: instantSchema.nullable(),
  expiresAt: instantSchema.nullable(),
  /** Total uses across all students (reserved + confirmed); null = unlimited. */
  maxRedemptions: z.number().int().min(1).max(1_000_000).nullable(),
  perUserLimit: z.number().int().min(1).max(1000),
  appliesToAllCourses: z.boolean(),
  /** Courses the coupon is limited to when `appliesToAllCourses` is false. */
  courseIds: z.array(idSchema).max(200, 'At most 200 courses'),
  isActive: z.boolean(),
};

type CouponShape = {
  type?: CouponType;
  percentOff?: number | null;
  amountOffPaise?: number | null;
  maxDiscountPaise?: number | null;
  startsAt?: string | null;
  expiresAt?: string | null;
  appliesToAllCourses?: boolean;
  courseIds?: string[];
};

/** Cross-field rules shared by create and (on the merged result) update. */
export function couponProblems(coupon: CouponShape): { path: string; message: string }[] {
  const problems: { path: string; message: string }[] = [];
  if (coupon.type === 'PERCENT') {
    if (coupon.percentOff == null) {
      problems.push({ path: 'percentOff', message: 'Enter the percentage off' });
    }
    if (coupon.amountOffPaise != null) {
      problems.push({ path: 'amountOffPaise', message: 'Percentage coupons have no fixed amount' });
    }
  }
  if (coupon.type === 'FIXED') {
    if (coupon.amountOffPaise == null) {
      problems.push({ path: 'amountOffPaise', message: 'Enter the amount off' });
    }
    if (coupon.percentOff != null) {
      problems.push({ path: 'percentOff', message: 'Fixed coupons have no percentage' });
    }
    if (coupon.maxDiscountPaise != null) {
      problems.push({ path: 'maxDiscountPaise', message: 'Only percentage coupons have a cap' });
    }
  }
  if (
    coupon.startsAt &&
    coupon.expiresAt &&
    new Date(coupon.expiresAt).getTime() <= new Date(coupon.startsAt).getTime()
  ) {
    problems.push({ path: 'expiresAt', message: 'The end must be after the start' });
  }
  if (coupon.appliesToAllCourses === false && coupon.courseIds?.length === 0) {
    problems.push({ path: 'courseIds', message: 'Choose at least one course' });
  }
  return problems;
}

function refineCoupon(coupon: CouponShape, ctx: z.RefinementCtx): void {
  for (const problem of couponProblems(coupon)) {
    ctx.addIssue({ code: 'custom', path: [problem.path], message: problem.message });
  }
}

/** POST /admin/coupons */
export const createCouponRequestSchema = z
  .object({
    ...couponFields,
    percentOff: couponFields.percentOff.default(null),
    amountOffPaise: couponFields.amountOffPaise.default(null),
    maxDiscountPaise: couponFields.maxDiscountPaise.default(null),
    minOrderPaise: couponFields.minOrderPaise.default(0),
    startsAt: couponFields.startsAt.default(null),
    expiresAt: couponFields.expiresAt.default(null),
    maxRedemptions: couponFields.maxRedemptions.default(null),
    perUserLimit: couponFields.perUserLimit.default(1),
    appliesToAllCourses: couponFields.appliesToAllCourses.default(true),
    courseIds: couponFields.courseIds.default([]),
    isActive: couponFields.isActive.default(true),
  })
  .strict()
  .superRefine(refineCoupon);
export type CreateCouponRequest = z.input<typeof createCouponRequestSchema>;
export type CreateCoupon = z.output<typeof createCouponRequestSchema>;

/**
 * PATCH /admin/coupons/:couponId — only the fields that change. The server re-checks the
 * cross-field rules on the merged coupon. The code can change only while nobody has used it.
 */
export const updateCouponRequestSchema = z
  .object(couponFields)
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: 'Nothing to update' });
export type UpdateCouponRequest = z.infer<typeof updateCouponRequestSchema>;

/** GET /admin/coupons */
export const adminCouponListQuerySchema = paginationQuerySchema
  .extend({
    q: z
      .string()
      .trim()
      .max(40)
      .optional()
      .transform((value) => value || undefined),
    active: z.enum(['true', 'false']).optional(),
  })
  .strict();
export type AdminCouponListQuery = z.infer<typeof adminCouponListQuerySchema>;

export const adminCouponSchema = z.object({
  id: z.string(),
  code: z.string(),
  type: z.enum(COUPON_TYPES),
  percentOff: z.number().int().nullable(),
  amountOffPaise: z.number().int().nullable(),
  maxDiscountPaise: z.number().int().nullable(),
  minOrderPaise: z.number().int(),
  startsAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  maxRedemptions: z.number().int().nullable(),
  perUserLimit: z.number().int(),
  appliesToAllCourses: z.boolean(),
  courses: z.array(z.object({ id: z.string(), title: z.string() })),
  isActive: z.boolean(),
  /** Uses by paid orders. */
  confirmedCount: z.number().int(),
  /** Uses held by orders awaiting payment (count toward the limits). */
  reservedCount: z.number().int(),
  /**
   * True once the coupon has any redemption (even a released one): its code can no longer
   * change. Always sent; optional for older clients.
   */
  codeLocked: z.boolean().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminCoupon = z.infer<typeof adminCouponSchema>;

export interface AdminCouponListResponse {
  data: AdminCoupon[];
  meta: PaginationMeta;
}
