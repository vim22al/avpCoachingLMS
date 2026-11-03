import { MAX_PRICE_PAISE } from '@avp/shared';
import { describe, expect, it } from 'vitest';
import { effectivePricePaise, formatPrice, paiseToRupees, rupeesToPaise } from './money';

describe('rupeesToPaise', () => {
  it.each([
    ['0', 0],
    ['1', 100],
    ['499', 49900],
    ['499.5', 49950],
    ['499.50', 49950],
    ['499.05', 49905],
    ['19.99', 1999],
    ['0.01', 1],
    ['4,999', 499900],
    ['1,49,999', 14999900],
    [' ₹ 250 ', 25000],
    ['10000000', MAX_PRICE_PAISE],
  ])('converts %j to %i paise', (input, paise) => {
    expect(rupeesToPaise(input)).toEqual({ ok: true, paise });
  });

  it.each(['', '   '])('treats %j as no amount', (input) => {
    expect(rupeesToPaise(input)).toEqual({ ok: true, paise: null });
  });

  it.each(['-1', '1.234', 'abc', '1e3', '.5', '5.', '1.2.3', '0x10'])('rejects %j', (input) => {
    expect(rupeesToPaise(input).ok).toBe(false);
  });

  it('rejects amounts above the maximum price', () => {
    expect(rupeesToPaise('10000000.01')).toEqual({ ok: false, message: 'Amount is too large' });
  });
});

describe('paiseToRupees', () => {
  it.each([
    [null, ''],
    [0, '0'],
    [1, '0.01'],
    [49900, '499'],
    [49950, '499.50'],
    [49905, '499.05'],
    [1999, '19.99'],
  ])('converts %j paise to %j', (paise, text) => {
    expect(paiseToRupees(paise)).toBe(text);
  });

  it.each([0, 1, 99, 100, 1999, 49950, 123456789])('round-trips %i paise', (paise) => {
    expect(rupeesToPaise(paiseToRupees(paise))).toEqual({ ok: true, paise });
  });
});

describe('formatPrice', () => {
  it('shows free courses as "Free" and others in INR', () => {
    expect(formatPrice(0)).toBe('Free');
    expect(formatPrice(499900)).toBe('₹4,999');
  });
});

describe('effectivePricePaise', () => {
  it('uses the sale price only when it is lower', () => {
    expect(effectivePricePaise(49900, null)).toBe(49900);
    expect(effectivePricePaise(49900, 29900)).toBe(29900);
    expect(effectivePricePaise(49900, 0)).toBe(0);
  });
});
