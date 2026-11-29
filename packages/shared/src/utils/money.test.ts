import { describe, expect, it } from 'vitest';
import { assertPaise, formatPaise, formatSignedPaise } from './money.js';

describe('formatPaise', () => {
  it('formats whole rupees without decimals', () => {
    expect(formatPaise(499900)).toBe('₹4,999');
  });

  it('keeps paise when present', () => {
    expect(formatPaise(12345)).toBe('₹123.45');
  });

  it('uses Indian digit grouping', () => {
    expect(formatPaise(1_00_00_000_00)).toBe('₹1,00,00,000');
  });
});

describe('formatSignedPaise', () => {
  it('formats net amounts below zero instead of throwing', () => {
    expect(formatSignedPaise(-50000)).toBe('-₹500');
    expect(formatSignedPaise(-12345)).toBe('-₹123.45');
    expect(formatSignedPaise(0)).toBe('₹0');
    expect(formatSignedPaise(499900)).toBe('₹4,999');
  });

  it('still rejects amounts that are not whole paise', () => {
    expect(() => formatSignedPaise(1.5)).toThrow(RangeError);
    expect(() => formatSignedPaise(Number.NaN)).toThrow(RangeError);
  });
});

describe('assertPaise', () => {
  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('rejects %s', (value) => {
    expect(() => assertPaise(value)).toThrow(RangeError);
  });
});
