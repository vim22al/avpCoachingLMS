import type { AdminCoupon, CouponType, CreateCoupon, UpdateCouponRequest } from '@avp/shared';
import { createCouponRequestSchema, formatPaise } from '@avp/shared';
import { fromDateTimeLocal, toDateTimeLocal } from '../../lib/dates';
import { zodFieldErrors, type FieldErrors } from '../../lib/form-errors';
import { paiseToRupees, rupeesToPaise } from '../../lib/money';

/** The coupon dialog's fields, as typed (rupees, local date-times). */
export interface CouponFormValues {
  code: string;
  type: CouponType;
  percentOff: string;
  amountOff: string;
  maxDiscount: string;
  minOrder: string;
  startsAt: string;
  expiresAt: string;
  maxRedemptions: string;
  perUserLimit: string;
  appliesToAllCourses: boolean;
  courseIds: string[];
  isActive: boolean;
}

export const EMPTY_COUPON: CouponFormValues = {
  code: '',
  type: 'PERCENT',
  percentOff: '',
  amountOff: '',
  maxDiscount: '',
  minOrder: '',
  startsAt: '',
  expiresAt: '',
  maxRedemptions: '',
  perUserLimit: '1',
  appliesToAllCourses: true,
  courseIds: [],
  isActive: true,
};

export function couponToForm(coupon: AdminCoupon): CouponFormValues {
  return {
    code: coupon.code,
    type: coupon.type,
    percentOff: coupon.percentOff === null ? '' : String(coupon.percentOff),
    amountOff: paiseToRupees(coupon.amountOffPaise),
    maxDiscount: paiseToRupees(coupon.maxDiscountPaise),
    minOrder: coupon.minOrderPaise === 0 ? '' : paiseToRupees(coupon.minOrderPaise),
    startsAt: toDateTimeLocal(coupon.startsAt),
    expiresAt: toDateTimeLocal(coupon.expiresAt),
    maxRedemptions: coupon.maxRedemptions === null ? '' : String(coupon.maxRedemptions),
    perUserLimit: String(coupon.perUserLimit),
    appliesToAllCourses: coupon.appliesToAllCourses,
    courseIds: coupon.courses.map((course) => course.id),
    isActive: coupon.isActive,
  };
}

const WHOLE = /^\d+$/;

/** null for an empty field, the number for whole digits, NaN otherwise (the schema names it). */
function wholeNumber(text: string): number | null {
  const value = text.trim();
  if (value === '') return null;
  return WHOLE.test(value) ? Number(value) : Number.NaN;
}

export type CouponParseResult =
  { ok: true; coupon: CreateCoupon } | { ok: false; errors: FieldErrors };

/** Converts the form to a coupon, checked with the shared schema (the server checks again). */
export function parseCouponForm(values: CouponFormValues): CouponParseResult {
  const errors: FieldErrors = {};
  const money = (text: string, field: string): number | null => {
    const parsed = rupeesToPaise(text);
    if (!parsed.ok) {
      errors[field] = parsed.message;
      return null;
    }
    return parsed.paise;
  };
  const percent = values.type === 'PERCENT';
  const input = {
    code: values.code,
    type: values.type,
    percentOff: percent ? wholeNumber(values.percentOff) : null,
    amountOffPaise: percent ? null : money(values.amountOff, 'amountOffPaise'),
    maxDiscountPaise: percent ? money(values.maxDiscount, 'maxDiscountPaise') : null,
    minOrderPaise: money(values.minOrder, 'minOrderPaise') ?? 0,
    startsAt: fromDateTimeLocal(values.startsAt),
    expiresAt: fromDateTimeLocal(values.expiresAt),
    maxRedemptions: wholeNumber(values.maxRedemptions),
    perUserLimit: wholeNumber(values.perUserLimit) ?? 1,
    appliesToAllCourses: values.appliesToAllCourses,
    courseIds: values.appliesToAllCourses ? [] : values.courseIds,
    isActive: values.isActive,
  };
  const parsed = createCouponRequestSchema.safeParse(input);
  if (!parsed.success || Object.keys(errors).length > 0) {
    return {
      ok: false,
      errors: { ...(parsed.success ? {} : zodFieldErrors(parsed.error)), ...errors },
    };
  }
  return { ok: true, coupon: parsed.data };
}

const sameIds = (a: string[], b: string[]) => [...a].sort().join(',') === [...b].sort().join(',');

const sameInstant = (a: string | null, b: string | null) =>
  a === b || (a !== null && b !== null && new Date(a).getTime() === new Date(b).getTime());

/** Only the fields that changed, for PATCH /admin/coupons/:id. */
export function couponChanges(coupon: AdminCoupon, next: CreateCoupon): UpdateCouponRequest {
  const changes: UpdateCouponRequest = {};
  if (next.code !== coupon.code) changes.code = next.code;
  if (next.type !== coupon.type) changes.type = next.type;
  if (next.percentOff !== coupon.percentOff) changes.percentOff = next.percentOff;
  if (next.amountOffPaise !== coupon.amountOffPaise) changes.amountOffPaise = next.amountOffPaise;
  if (next.maxDiscountPaise !== coupon.maxDiscountPaise) {
    changes.maxDiscountPaise = next.maxDiscountPaise;
  }
  if (next.minOrderPaise !== coupon.minOrderPaise) changes.minOrderPaise = next.minOrderPaise;
  if (!sameInstant(next.startsAt, coupon.startsAt)) changes.startsAt = next.startsAt;
  if (!sameInstant(next.expiresAt, coupon.expiresAt)) changes.expiresAt = next.expiresAt;
  if (next.maxRedemptions !== coupon.maxRedemptions) changes.maxRedemptions = next.maxRedemptions;
  if (next.perUserLimit !== coupon.perUserLimit) changes.perUserLimit = next.perUserLimit;
  if (next.appliesToAllCourses !== coupon.appliesToAllCourses) {
    changes.appliesToAllCourses = next.appliesToAllCourses;
  }
  const currentIds = coupon.courses.map((course) => course.id);
  if (!next.appliesToAllCourses && !sameIds(next.courseIds, currentIds)) {
    changes.courseIds = next.courseIds;
  }
  if (next.isActive !== coupon.isActive) changes.isActive = next.isActive;
  return changes;
}

/** "20% off (up to ₹500)" or "₹200 off". */
export function discountLabel(coupon: AdminCoupon): string {
  if (coupon.type === 'PERCENT') {
    const cap = coupon.maxDiscountPaise ? ` (up to ${formatPaise(coupon.maxDiscountPaise)})` : '';
    return `${coupon.percentOff ?? 0}% off${cap}`;
  }
  return `${formatPaise(coupon.amountOffPaise ?? 0)} off`;
}

/** Uses so far: paid orders plus orders still awaiting payment. */
export function usageCount(coupon: AdminCoupon): number {
  return coupon.confirmedCount + coupon.reservedCount;
}
