// The pages of the web app (apps/web/src/routes/routes.tsx) as React Router path patterns. The
// API's HTML fallback (apps/api/src/modules/seo/seo.service.ts) answers any other path with a
// real 404, so search engines never index an unknown URL as a page. A web test compares this
// list with the router, so a new page cannot be forgotten here.
//
// `:name` matches one path segment. A trailing `/*` covers an area and everything below it
// (the signed-in dashboards, which are never indexed and show their own "not found" page).
export const WEB_APP_ROUTES = [
  '/',
  '/courses',
  '/courses/:slug',
  '/p/:slug',
  '/about',
  '/privacy',
  '/terms',
  '/refund-policy',
  '/contact',
  '/support',
  '/verify',
  '/verify/:number',
  '/login',
  '/register',
  '/verify-email',
  '/forgot-password',
  '/reset-password',
  '/device-reset',
  '/checkout/orders/:orderId',
  '/checkout/:slug',
  '/learn/:courseId',
  '/learn/:courseId/lessons/:lessonId',
  '/dashboard/*',
  '/admin/*',
] as const;

/** Path segments, ignoring one trailing slash (React Router treats `/a/` like `/a`). */
function segmentsOf(path: string): string[] {
  const trimmed = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  return trimmed === '/' || trimmed === '' ? [] : trimmed.slice(1).split('/');
}

/**
 * Whether `pattern` matches `path` (a URL path without query string). Like React Router, fixed
 * segments are compared case-insensitively and `:name` needs a non-empty segment.
 */
export function matchesWebRoute(pattern: string, path: string): boolean {
  const wanted = segmentsOf(pattern);
  const actual = segmentsOf(path);
  const area = wanted[wanted.length - 1] === '*';
  if (area) wanted.pop();
  if (area ? actual.length < wanted.length : actual.length !== wanted.length) return false;
  return wanted.every((segment, index) => {
    const given = actual[index] ?? '';
    return segment.startsWith(':') ? given !== '' : segment.toLowerCase() === given.toLowerCase();
  });
}

/** Whether the web app has a page for `path`. */
export function isWebAppRoute(path: string): boolean {
  return WEB_APP_ROUTES.some((pattern) => matchesWebRoute(pattern, path));
}
