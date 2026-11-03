import { describe, expect, it } from 'vitest';
import { redactUrl } from './redact-url.js';

describe('redactUrl', () => {
  it.each([
    ['/reset-password?token=SECRET', '/reset-password?token=[REDACTED]'],
    ['/x?a=1&Token=SECRET&b=2', '/x?a=1&Token=[REDACTED]&b=2'],
    ['/x?csrf_token=SECRET', '/x?csrf_token=[REDACTED]'],
    ['/x?to%6Ben=SECRET', '/x?to%6Ben=[REDACTED]'],
    ['/x?code=SECRET&state=1', '/x?code=[REDACTED]&state=1'],
    ['/x?token', '/x?token=[REDACTED]'],
  ])('redacts sensitive query values in %s', (input, expected) => {
    expect(redactUrl(input)).toBe(expected);
  });

  it.each(['/api/v1/courses?page=2&q=react', '/dashboard', '/x?%E0%A4%A=1'])(
    'leaves %s unchanged',
    (url) => {
      expect(redactUrl(url)).toBe(url);
    },
  );
});
