import { describe, expect, it } from 'vitest';
import { approximateIp } from './ip-approx.js';

describe('approximateIp', () => {
  it.each([
    ['203.0.113.42', '203.0.113.x'],
    ['::ffff:198.51.100.7', '198.51.100.x'],
    ['2001:db8:85a3:8d3:1319:8a2e:370:7348', '2001:db8:85a3::/48'],
    ['2001:0db8:0001::1', '2001:db8:1::/48'],
    ['2001:db8::', '2001:db8:0::/48'],
    ['::1', '0:0:0::/48'],
    ['64:ff9b::192.0.2.33', '64:ff9b:0::/48'],
  ])('%s → %s', (input, expected) => {
    expect(approximateIp(input)).toBe(expected);
  });

  it('returns null for missing or unparseable values', () => {
    expect(approximateIp(null)).toBeNull();
    expect(approximateIp(undefined)).toBeNull();
    expect(approximateIp('')).toBeNull();
    expect(approximateIp('not an ip')).toBeNull();
    expect(approximateIp('999.1.1.1')).toBeNull();
  });
});
