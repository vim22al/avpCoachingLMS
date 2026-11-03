import { describe, expect, it } from 'vitest';
import { formatBytes, formatClock, formatTotalDuration, parseClock, pluralize } from './duration';

describe('formatClock', () => {
  it.each([
    [0, '0:00'],
    [9, '0:09'],
    [75, '1:15'],
    [600, '10:00'],
    [3725, '1:02:05'],
  ])('formats %i seconds as %s', (seconds, text) => {
    expect(formatClock(seconds)).toBe(text);
  });
});

describe('formatTotalDuration', () => {
  it.each([
    [0, ''],
    [20, '1 min'],
    [600, '10 min'],
    [3600, '1 h'],
    [4500, '1 h 15 min'],
  ])('formats %i seconds as %j', (seconds, text) => {
    expect(formatTotalDuration(seconds)).toBe(text);
  });
});

describe('pluralize', () => {
  it('picks the singular only for one', () => {
    expect(pluralize(1, 'lesson')).toBe('1 lesson');
    expect(pluralize(0, 'lesson')).toBe('0 lessons');
    expect(pluralize(3, 'category', 'categories')).toBe('3 categories');
  });
});

describe('parseClock', () => {
  it.each([
    ['12', 720],
    ['0:45', 45],
    ['12:30', 750],
    ['1:02:05', 3725],
    [' 90:00 ', 5400],
  ])('reads %s as %i seconds', (text, seconds) => {
    expect(parseClock(text)).toBe(seconds);
  });

  it.each(['', 'abc', '1:5', '1:60', '1:60:00', '-3', '1.5'])('rejects %j', (text) => {
    expect(parseClock(text)).toBeNull();
  });
});

describe('formatBytes', () => {
  it.each([
    [500, '500 bytes'],
    [1536, '1.5 KB'],
    [50 * 1024 * 1024, '50 MB'],
    [2.5 * 1024 ** 3, '2.5 GB'],
  ])('formats %i as %s', (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text);
  });
});
