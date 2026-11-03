import type { CookieOptions, Request, Response } from 'express';
import type { Env } from '../../config/env.js';

export type CookieKind = 'session' | 'device' | 'anonCsrf';

const BASE_NAMES: Record<CookieKind, string> = {
  session: 'sid',
  device: 'did',
  // Random value an anonymous visitor's CSRF token is bound to (login/register forms).
  anonCsrf: 'acsrf',
};

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export interface AuthCookies {
  names: Record<CookieKind, string>;
  read(req: Request, kind: CookieKind): string | undefined;
  setSession(res: Response, token: string, expiresAt: Date): void;
  setDevice(res: Response, token: string): void;
  setAnonCsrf(res: Response, value: string): void;
  clear(res: Response, kind: CookieKind): void;
}

/**
 * Cookie policy (docs/SECURITY.md §3–4): HttpOnly, SameSite=Lax, Path=/, Secure whenever the
 * site is served over https. Without COOKIE_DOMAIN the names get the `__Host-` prefix, which
 * browsers only accept on Secure, host-only, Path=/ cookies; plain http development therefore
 * uses unprefixed, non-Secure cookies.
 */
export function createAuthCookies(env: Pick<Env, 'APP_URL' | 'COOKIE_DOMAIN'>): AuthCookies {
  const secure = env.APP_URL.startsWith('https://');
  const prefix = secure && !env.COOKIE_DOMAIN ? '__Host-' : '';
  const names = {
    session: `${prefix}${BASE_NAMES.session}`,
    device: `${prefix}${BASE_NAMES.device}`,
    anonCsrf: `${prefix}${BASE_NAMES.anonCsrf}`,
  };
  const base: CookieOptions = {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };

  return {
    names,
    read(req, kind) {
      return parseCookieHeader(req.headers.cookie).get(names[kind]);
    },
    setSession(res, token, expiresAt) {
      res.cookie(names.session, token, {
        ...base,
        maxAge: Math.max(0, expiresAt.getTime() - Date.now()),
      });
    },
    setDevice(res, token) {
      res.cookie(names.device, token, { ...base, maxAge: ONE_YEAR_MS });
    },
    setAnonCsrf(res, value) {
      // Browser-session cookie: it only guards the login/register forms.
      res.cookie(names.anonCsrf, value, base);
    },
    clear(res, kind) {
      res.clearCookie(names[kind], base);
    },
  };
}

/** Minimal Cookie header parser (first occurrence wins, undecodable values are skipped). */
export function parseCookieHeader(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator <= 0) continue;
    const name = part.slice(0, separator).trim();
    if (!name || cookies.has(name)) continue;
    let value = part.slice(separator + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      value = value.slice(1, -1);
    }
    try {
      cookies.set(name, decodeURIComponent(value));
    } catch {
      // Malformed percent-encoding: ignore this cookie.
    }
  }
  return cookies;
}
