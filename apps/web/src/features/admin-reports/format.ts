import type { ReportGroupBy } from '@avp/shared';

const DAY = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const MONTH = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'UTC',
  month: 'short',
  year: 'numeric',
});

/** A period's label: "2 Nov", "Week of 2 Nov" or "Nov 2026" (periods are IST calendar days). */
export function periodLabel(period: string, groupBy: ReportGroupBy): string {
  const date = new Date(`${period}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return period;
  if (groupBy === 'month') return MONTH.format(date);
  if (groupBy === 'week') return `Week of ${DAY.format(date)}`;
  return DAY.format(date);
}

/** Shorter axis label (the table has the full one). */
export function axisLabel(period: string, groupBy: ReportGroupBy): string {
  return groupBy === 'week' ? periodLabel(period, 'day') : periodLabel(period, groupBy);
}

export const count = (value: number) => value.toLocaleString('en-IN');

export const percent = (value: number | null) => (value === null ? '—' : `${value}%`);
