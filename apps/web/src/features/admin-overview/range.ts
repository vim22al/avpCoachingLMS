import { MAX_REPORT_RANGE_DAYS, REPORT_TIME_ZONE } from '@avp/shared';
import type { OverviewRange } from './api';

// Admin reports count calendar days in India Standard Time (PRD A10), whatever the browser's
// time zone, so the presets are worked out on IST dates.

export const RANGE_PRESETS = [
  { value: '7d', label: 'Last 7 days', days: 7 },
  { value: '30d', label: 'Last 30 days', days: 30 },
  { value: '90d', label: 'Last 90 days', days: 90 },
  { value: 'month', label: 'This month', days: null },
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number]['value'] | 'custom';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const IST_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: REPORT_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Today's date in IST, `YYYY-MM-DD`. */
export function todayIst(now = new Date()): string {
  return IST_DATE.format(now);
}

/** `day` moved by `delta` calendar days. */
export function addDays(day: string, delta: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

/** Inclusive day count of a range. */
export function rangeDays({ from, to }: OverviewRange): number {
  return (
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  );
}

export function presetRange(
  preset: Exclude<RangePreset, 'custom'>,
  now = new Date(),
): OverviewRange {
  const to = todayIst(now);
  if (preset === 'month') return { from: `${to.slice(0, 8)}01`, to };
  const days = RANGE_PRESETS.find((item) => item.value === preset)?.days ?? 30;
  return { from: addDays(to, -(days - 1)), to };
}

export function isDay(value: string | null): value is string {
  return value !== null && DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

/** Checks a custom range; returns the problem, or null when it can be sent. */
export function customRangeError(range: { from: string; to: string }): string | null {
  if (!isDay(range.from) || !isDay(range.to)) return 'Choose both a start and an end date.';
  if (range.from > range.to) return 'The start date must be on or before the end date.';
  if (rangeDays(range) > MAX_REPORT_RANGE_DAYS) {
    return `Choose a range of at most ${MAX_REPORT_RANGE_DAYS} days.`;
  }
  return null;
}

/** The preset and range in the URL (`?range=7d` or `?range=custom&from=…&to=…`). */
export function readRange(searchParams: URLSearchParams, now = new Date()) {
  const preset = searchParams.get('range');
  if (preset === 'custom') {
    const range = { from: searchParams.get('from') ?? '', to: searchParams.get('to') ?? '' };
    if (customRangeError(range) === null) return { preset: 'custom' as const, range };
  }
  const known = RANGE_PRESETS.find((item) => item.value === preset)?.value ?? '30d';
  return { preset: known as RangePreset, range: presetRange(known, now) };
}

const DAY_LABEL = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/** "1 Oct 2026 – 30 Oct 2026". */
export function formatRange({ from, to }: OverviewRange): string {
  const label = (day: string) => DAY_LABEL.format(new Date(`${day}T00:00:00Z`));
  return from === to ? label(from) : `${label(from)} – ${label(to)}`;
}
