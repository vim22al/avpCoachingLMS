import { courseSlugSchema } from '@avp/shared';

/** The checkout page of a course, by its slug. */
export function checkoutPath(courseSlug: string): string {
  return `/checkout/${encodeURIComponent(courseSlug)}`;
}

/**
 * The order status page (payment success / failure). The order itself carries `courseSlug` for
 * the retry link; `courseSlug` here is only a fallback for servers that don't send it.
 */
export function orderStatusPath(orderId: string, courseSlug?: string): string {
  const base = `/checkout/orders/${encodeURIComponent(orderId)}`;
  return courseSlug && courseSlugSchema.safeParse(courseSlug).success
    ? `${base}?course=${encodeURIComponent(courseSlug)}`
    : base;
}
