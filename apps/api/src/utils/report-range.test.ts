import { describe, expect, it } from 'vitest';
import { AppError } from './app-error.js';
import {
  istDayStart,
  istStartOfDay,
  resolveOptionalBounds,
  resolveReportRange,
} from './report-range.js';

describe('IST day boundaries', () => {
  it('maps a calendar date to 00:00 IST (18:30 UTC the day before)', () => {
    expect(istDayStart('2026-11-01').toISOString()).toBe('2026-10-31T18:30:00.000Z');
  });
  it('finds the IST day of an instant on either side of 18:30 UTC', () => {
    expect(istStartOfDay(new Date('2026-11-01T18:29:59.999Z')).toISOString()).toBe(
      '2026-10-31T18:30:00.000Z',
    );
    expect(istStartOfDay(new Date('2026-11-01T18:30:00.000Z')).toISOString()).toBe(
      '2026-11-01T18:30:00.000Z',
    );
  });
});

describe('resolveReportRange', () => {
  const now = new Date('2026-11-02T10:00:00.000Z');
  it('defaults to the last 30 IST days up to now', () => {
    const range = resolveReportRange({}, now);
    expect(range.to).toEqual(now);
    expect(range.from.toISOString()).toBe('2026-10-03T18:30:00.000Z');
  });
  it('makes a date-only `to` include the whole day', () => {
    const range = resolveReportRange({ from: '2026-10-01', to: '2026-10-01' }, now);
    expect(range.from.toISOString()).toBe('2026-09-30T18:30:00.000Z');
    expect(range.to.toISOString()).toBe('2026-10-01T18:30:00.000Z');
  });
  it('rejects reversed and over-long ranges', () => {
    expect(() => resolveReportRange({ from: '2026-10-02', to: '2026-10-01' }, now)).toThrow(
      AppError,
    );
    expect(() => resolveReportRange({ from: '2020-01-01', to: '2026-10-01' }, now)).toThrow(
      AppError,
    );
  });
  it('leaves missing filter bounds open', () => {
    expect(resolveOptionalBounds({})).toEqual({});
    expect(resolveOptionalBounds({ to: '2026-10-01' }).to?.toISOString()).toBe(
      '2026-10-01T18:30:00.000Z',
    );
  });
});
