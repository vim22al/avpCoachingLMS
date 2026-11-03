import { MAX_REPORT_RANGE_DAYS } from '@avp/shared';
import { validationError } from '../modules/courses/course-helpers.js';

// Time zone choice for admin reports (PRD A10): timestamps are stored in UTC and calendar days
// are India Standard Time. IST is a fixed UTC+05:30 with no daylight saving, so a day boundary
// is plain arithmetic: 00:00 IST = 18:30 UTC of the previous day. Ranges are half-open
// [from, to). A date-only `to` includes that whole IST day.

const IST_OFFSET_MS = (5 * 60 + 30) * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** 00:00 IST of the given calendar date, as a UTC instant. */
export function istDayStart(date: string): Date {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) - IST_OFFSET_MS);
}

/** 00:00 IST of the day containing `instant`. */
export function istStartOfDay(instant: Date): Date {
  const shifted = instant.getTime() + IST_OFFSET_MS;
  return new Date(shifted - (((shifted % DAY_MS) + DAY_MS) % DAY_MS) - IST_OFFSET_MS);
}

function parseBound(value: string, kind: 'from' | 'to'): Date {
  if (DATE_ONLY.test(value)) {
    const start = istDayStart(value);
    return kind === 'from' ? start : new Date(start.getTime() + DAY_MS);
  }
  return new Date(value);
}

export interface ReportRange {
  from: Date;
  to: Date;
}

/**
 * Resolves `?from&to` (validated by `rangeBoundSchema`). Missing bounds default to the last
 * `defaultDays` IST days including today: [00:00 IST (defaultDays − 1) days ago, now).
 */
export function resolveReportRange(
  query: { from?: string | undefined; to?: string | undefined },
  now = new Date(),
  defaultDays = 30,
): ReportRange {
  const to = query.to ? parseBound(query.to, 'to') : now;
  const from = query.from
    ? parseBound(query.from, 'from')
    : new Date(istStartOfDay(to).getTime() - (defaultDays - 1) * DAY_MS);
  if (from.getTime() >= to.getTime()) throw validationError('from', 'Start must be before end');
  if (to.getTime() - from.getTime() > MAX_REPORT_RANGE_DAYS * DAY_MS) {
    throw validationError('from', `The range can be at most ${MAX_REPORT_RANGE_DAYS} days`);
  }
  return { from, to };
}

/** Optional bounds for filters: each given bound resolved like a report range bound. */
export function resolveOptionalBounds(query: {
  from?: string | undefined;
  to?: string | undefined;
}): { from?: Date; to?: Date } {
  const from = query.from ? parseBound(query.from, 'from') : undefined;
  const to = query.to ? parseBound(query.to, 'to') : undefined;
  if (from && to && from.getTime() >= to.getTime()) {
    throw validationError('from', 'Start must be before end');
  }
  return { ...(from ? { from } : {}), ...(to ? { to } : {}) };
}
