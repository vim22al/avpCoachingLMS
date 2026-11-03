import { describe, expect, it } from 'vitest';
import { istBucketSql, istDate, periodStart, reportPeriods } from './report-buckets.js';

describe('istDate', () => {
  it('uses the IST calendar day', () => {
    expect(istDate(new Date('2026-03-01T18:29:59.999Z'))).toBe('2026-03-01');
    expect(istDate(new Date('2026-03-01T18:30:00.000Z'))).toBe('2026-03-02');
  });
});

describe('periodStart', () => {
  it('finds the Monday of the week and the 1st of the month', () => {
    expect(periodStart('2026-11-01', 'week')).toBe('2026-10-26'); // a Sunday
    expect(periodStart('2026-11-02', 'week')).toBe('2026-11-02'); // a Monday
    expect(periodStart('2026-11-17', 'month')).toBe('2026-11-01');
  });
});

describe('reportPeriods', () => {
  const from = new Date('2026-02-27T18:30:00.000Z'); // 2026-02-28 00:00 IST
  const to = new Date('2026-03-02T18:30:00.000Z'); // 2026-03-03 00:00 IST

  it('lists every IST day', () => {
    const days = reportPeriods(from, to, 'day');
    expect(days.map((d) => d.period)).toEqual(['2026-02-28', '2026-03-01', '2026-03-02']);
    expect(days[0]).toEqual({
      period: '2026-02-28',
      from: '2026-02-27T18:30:00.000Z',
      to: '2026-02-28T18:30:00.000Z',
    });
  });

  it('clips partial weeks and months to the range', () => {
    const months = reportPeriods(from, to, 'month');
    expect(months.map((m) => m.period)).toEqual(['2026-02-01', '2026-03-01']);
    expect(months[0]?.from).toBe(from.toISOString());
    expect(months[1]?.to).toBe(to.toISOString());
    const weeks = reportPeriods(from, to, 'week');
    expect(weeks.map((w) => w.period)).toEqual(['2026-02-23', '2026-03-02']);
  });

  it('rolls December into January', () => {
    const months = reportPeriods(
      new Date('2026-12-10T00:00:00Z'),
      new Date('2027-01-05T00:00:00Z'),
      'month',
    );
    expect(months.map((m) => m.period)).toEqual(['2026-12-01', '2027-01-01']);
  });
});

describe('istBucketSql', () => {
  it('shifts by +05:30 before grouping', () => {
    expect(istBucketSql('p.capturedAt', 'day')).toContain('INTERVAL 330 MINUTE');
  });
});
