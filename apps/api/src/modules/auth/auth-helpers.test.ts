import { describe, expect, it } from 'vitest';
import { createAuthCookies, parseCookieHeader } from './cookies.js';
import { anonymousCsrfToken, csrfTokenMatches, sessionCsrfToken } from './csrf.js';
import { deviceLabelFromUserAgent } from './device-label.js';
import { deviceKeyHash } from './device.service.js';
import { generateToken, hashToken, isWellFormedToken } from './tokens.js';

describe('tokens', () => {
  it('generates 32-byte base64url tokens and stores SHA-256 hex', () => {
    const token = generateToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(generateToken()).not.toBe(token);
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(isWellFormedToken(token)).toBe(true);
    expect(isWellFormedToken(`${token}=`)).toBe(false);
    expect(isWellFormedToken(undefined)).toBe(false);
  });

  it('hashes device keys per user', () => {
    const token = generateToken();
    expect(deviceKeyHash(token, 'user-a')).not.toBe(deviceKeyHash(token, 'user-b'));
  });
});

describe('CSRF tokens', () => {
  const secret = 'x'.repeat(40);
  const session = { id: 'session-1', csrfSecret: 'a'.repeat(64) };

  it('binds session tokens to the session and anonymous tokens to the cookie', () => {
    const token = sessionCsrfToken(secret, session);
    expect(csrfTokenMatches(token, sessionCsrfToken(secret, session))).toBe(true);
    expect(token).not.toBe(sessionCsrfToken(secret, { ...session, csrfSecret: 'b'.repeat(64) }));
    expect(token).not.toBe(sessionCsrfToken('y'.repeat(40), session));
    expect(anonymousCsrfToken(secret, 'cookie-1')).not.toBe(anonymousCsrfToken(secret, 'cookie-2'));
  });

  it('rejects missing or non-string tokens', () => {
    const token = sessionCsrfToken(secret, session);
    expect(csrfTokenMatches(token, undefined)).toBe(false);
    expect(csrfTokenMatches(token, '')).toBe(false);
    expect(csrfTokenMatches(token, ['array'])).toBe(false);
    expect(csrfTokenMatches(token, token.slice(1))).toBe(false);
  });
});

describe('auth cookies', () => {
  it('uses __Host- names and Secure over https without COOKIE_DOMAIN', () => {
    const cookies = createAuthCookies({
      APP_URL: 'https://learn.example.com',
      COOKIE_DOMAIN: undefined,
    });
    expect(cookies.names).toEqual({
      session: '__Host-sid',
      device: '__Host-did',
      anonCsrf: '__Host-acsrf',
    });
  });

  it('drops the prefix when COOKIE_DOMAIN is set or the site is plain http', () => {
    expect(
      createAuthCookies({ APP_URL: 'https://learn.example.com', COOKIE_DOMAIN: '.example.com' })
        .names.session,
    ).toBe('sid');
    expect(
      createAuthCookies({ APP_URL: 'http://localhost:5173', COOKIE_DOMAIN: undefined }).names
        .session,
    ).toBe('sid');
  });

  it('parses Cookie headers defensively', () => {
    const cookies = parseCookieHeader('a=1; b="quoted"; c=%E0%A4%A; a=2; =x; d=x%20y');
    expect(cookies.get('a')).toBe('1');
    expect(cookies.get('b')).toBe('quoted');
    expect(cookies.has('c')).toBe(false);
    expect(cookies.get('d')).toBe('x y');
    expect(parseCookieHeader(undefined).size).toBe(0);
  });
});

describe('deviceLabelFromUserAgent', () => {
  it.each([
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
      'Chrome on Windows',
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
      'Edge on Windows',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      'Safari on iPhone',
    ],
    [
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
      'Chrome on Android',
    ],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.0; rv:131.0) Gecko/20100101 Firefox/131.0',
      'Firefox on macOS',
    ],
    ['curl/8.4.0', 'Unknown device'],
    [undefined, 'Unknown device'],
  ])('%s → %s', (userAgent, label) => {
    expect(deviceLabelFromUserAgent(userAgent)).toBe(label);
  });
});
