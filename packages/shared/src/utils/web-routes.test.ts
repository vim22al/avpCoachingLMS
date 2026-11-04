import { describe, expect, it } from 'vitest';
import { isWebAppRoute, matchesWebRoute } from './web-routes.js';

describe('matchesWebRoute', () => {
  it('matches fixed segments case-insensitively, ignoring one trailing slash', () => {
    expect(matchesWebRoute('/', '/')).toBe(true);
    expect(matchesWebRoute('/courses', '/courses')).toBe(true);
    expect(matchesWebRoute('/courses', '/Courses/')).toBe(true);
    expect(matchesWebRoute('/courses', '/courses/x')).toBe(false);
    expect(matchesWebRoute('/', '/courses')).toBe(false);
  });

  it('needs a non-empty segment for a parameter', () => {
    expect(matchesWebRoute('/courses/:slug', '/courses/spoken-english')).toBe(true);
    expect(matchesWebRoute('/courses/:slug', '/courses/%E0%A4%B9')).toBe(true);
    expect(matchesWebRoute('/courses/:slug', '/courses/')).toBe(false);
    expect(matchesWebRoute('/courses/:slug', '/courses//')).toBe(false);
    expect(matchesWebRoute('/learn/:courseId/lessons/:lessonId', '/learn/c1/lessons/l1')).toBe(
      true,
    );
  });

  it('covers a whole area with a trailing /*', () => {
    expect(matchesWebRoute('/admin/*', '/admin')).toBe(true);
    expect(matchesWebRoute('/admin/*', '/admin/courses/c1/curriculum')).toBe(true);
    expect(matchesWebRoute('/admin/*', '/administrator')).toBe(false);
  });
});

describe('isWebAppRoute', () => {
  it('knows the pages of the web app and nothing else', () => {
    for (const path of ['/', '/courses/x', '/p/about', '/checkout/orders/o1', '/dashboard/x']) {
      expect(isWebAppRoute(path), path).toBe(true);
    }
    for (const path of ['/no-such-page', '/courses/x/extra', '/learn', '/p', '/wp-login.php']) {
      expect(isWebAppRoute(path), path).toBe(false);
    }
  });
});
