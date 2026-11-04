import { isWebAppRoute, WEB_APP_ROUTES } from '@avp/shared';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { routes } from '../src/routes/routes';

// The API answers 404 for any path outside WEB_APP_ROUTES (@avp/shared), so that list must
// match the router exactly: a page missing from it would be served with a 404 status.

/** Full path patterns of every page in the router (layout routes add no path segment). */
function pagePaths(list: RouteObject[], parent = ''): string[] {
  return list.flatMap((route) => {
    const own = route.path === undefined ? parent : `${parent}/${route.path}`;
    const page = route.index === true || (route.path !== undefined && !route.children);
    return [...(page ? [own || '/'] : []), ...pagePaths(route.children ?? [], own)];
  });
}

const concrete = (pattern: string) => pattern.replace(/:[^/]+/g, 'x');
// The catch-all "not found" route is the one page that is not a page.
const pages = pagePaths(routes).filter((path) => path !== '/*');

describe('WEB_APP_ROUTES', () => {
  it('covers every page of the router', () => {
    expect(pages.length).toBeGreaterThan(20);
    for (const path of pages) expect(isWebAppRoute(concrete(path)), path).toBe(true);
  });

  it('lists nothing the router has no page for', () => {
    for (const pattern of WEB_APP_ROUTES) {
      const area = pattern.endsWith('/*') ? pattern.slice(0, -2) : null;
      const known = area
        ? pages.some((path) => path === area || path.startsWith(`${area}/`))
        : pages.includes(pattern);
      expect(known, pattern).toBe(true);
    }
  });
});
