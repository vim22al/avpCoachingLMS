import type { ReportGroupBy, ReportPeriod } from '@avp/shared';
import { istDayStart } from './report-range.js';

// Time-series periods for admin reports, in IST calendar days (see report-range.ts): a day, an
// ISO week starting Monday, or a calendar month. SQL groups rows with the same arithmetic
// (`istBucketSql`), so a row lands in the period whose label it gets here.

const IST_OFFSET_MINUTES = 330;
const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60_000;
const DAY_MS = 86_400_000;

/** The IST calendar date (YYYY-MM-DD) of an instant. */
export function istDate(instant: Date): string {
  return new Date(instant.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** First day of the period containing the IST date. */
export function periodStart(date: string, groupBy: ReportGroupBy): string {
  switch (groupBy) {
    case 'day':
      return date;
    case 'week': {
      const weekday = (new Date(`${date}T00:00:00.000Z`).getUTCDay() + 6) % 7; // Monday = 0
      return addDays(date, -weekday);
    }
    case 'month':
      return `${date.slice(0, 7)}-01`;
  }
}

function nextPeriodStart(start: string, groupBy: ReportGroupBy): string {
  switch (groupBy) {
    case 'day':
      return addDays(start, 1);
    case 'week':
      return addDays(start, 7);
    case 'month': {
      const year = Number(start.slice(0, 4));
      const month = Number(start.slice(5, 7));
      return month === 12
        ? `${year + 1}-01-01`
        : `${year}-${String(month + 1).padStart(2, '0')}-01`;
    }
  }
}

/** Every period overlapping [from, to), with its part inside the range. */
export function reportPeriods(from: Date, to: Date, groupBy: ReportGroupBy): ReportPeriod[] {
  const periods: ReportPeriod[] = [];
  let start = periodStart(istDate(from), groupBy);
  while (istDayStart(start).getTime() < to.getTime()) {
    const next = nextPeriodStart(start, groupBy);
    const periodFrom = istDayStart(start);
    const periodTo = istDayStart(next);
    periods.push({
      period: start,
      from: new Date(Math.max(periodFrom.getTime(), from.getTime())).toISOString(),
      to: new Date(Math.min(periodTo.getTime(), to.getTime())).toISOString(),
    });
    start = next;
  }
  return periods;
}

/**
 * MySQL expression giving the period label (YYYY-MM-DD string) of a DATETIME column holding
 * UTC. `column` must be a trusted identifier such as `p.capturedAt` (never user input).
 */
export function istBucketSql(column: string, groupBy: ReportGroupBy): string {
  const shifted = `DATE_ADD(${column}, INTERVAL ${IST_OFFSET_MINUTES} MINUTE)`;
  switch (groupBy) {
    case 'day':
      return `DATE_FORMAT(${shifted}, '%Y-%m-%d')`;
    case 'week':
      return `DATE_FORMAT(DATE_SUB(DATE(${shifted}), INTERVAL WEEKDAY(${shifted}) DAY), '%Y-%m-%d')`;
    case 'month':
      return `DATE_FORMAT(${shifted}, '%Y-%m-01')`;
  }
}
