import type { Request, Response } from 'express';

/** How long browsers and shared caches may reuse public catalogue responses. */
export const PUBLIC_CACHE_MAX_AGE_SECONDS = 60;

/**
 * Opts a successful response out of the API's `no-store` default (docs/SECURITY.md §10), for
 * endpoints whose body is the same for every visitor. Call it only right before sending a
 * success body, so error responses keep `no-store`.
 *
 * Signed-in requests keep `no-store` (all authenticated responses are uncached), and so does a
 * response that sets a cookie (e.g. clearing a dead session cookie): a shared cache must never
 * store a `Set-Cookie`.
 */
export function allowPublicCaching(req: Request, res: Response): void {
  if (req.auth || res.getHeader('Set-Cookie') !== undefined) return;
  res.setHeader('Cache-Control', `public, max-age=${PUBLIC_CACHE_MAX_AGE_SECONDS}`);
}
