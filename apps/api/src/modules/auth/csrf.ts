import { generateToken, hmacToken, isWellFormedToken, safeEqual } from './tokens.js';

/**
 * CSRF tokens (docs/SECURITY.md §4). Both kinds are HMACs keyed with SESSION_SECRET, so the
 * server stores nothing extra and a database leak alone does not reveal valid tokens:
 * - session token: bound to the session's random `csrfSecret` (rotates with every login);
 * - anonymous token: bound to a random HttpOnly cookie, for login/register before a session exists.
 * The labels keep the two kinds from ever being interchangeable.
 */
export function sessionCsrfToken(
  secret: string,
  session: { id: string; csrfSecret: string },
): string {
  return hmacToken(secret, `session:${session.id}:${session.csrfSecret}`);
}

export function anonymousCsrfToken(secret: string, anonCookie: string): string {
  return hmacToken(secret, `anon:${anonCookie}`);
}

export function newAnonCsrfCookieValue(): string {
  return generateToken();
}

export function isValidAnonCsrfCookie(value: string | undefined): value is string {
  return isWellFormedToken(value);
}

export function csrfTokenMatches(expected: string, provided: unknown): boolean {
  return typeof provided === 'string' && provided.length > 0 && safeEqual(expected, provided);
}
