import { isWebAppRoute } from '@avp/shared';
import type { PrismaClient } from '../../lib/prisma.js';
import type { StorageProvider } from '../../providers/storage/index.js';
import type { SiteService } from '../content/site.service.js';
import { thumbnailFields } from '../courses/course-media.js';
import { publicDetailWhere, publicListWhere } from '../courses/public-projection.js';

// Server-side SEO (docs/ARCHITECTURE.md §10): metadata for the SPA's public routes, injected into
// index.html by middleware/web-app.ts, plus /sitemap.xml and /robots.txt. Only PUBLISHED content
// is described: published + PUBLIC courses and published pages. An UNLISTED course gets its
// real title (link previews work for people it is shared with) but `noindex`, and it is never in
// the sitemap. Unknown, draft or archived slugs answer 404 with `noindex`, and so does any path
// the web app has no page for (WEB_APP_ROUTES in @avp/shared).

export interface PageMeta {
  status: 200 | 404;
  title: string;
  description: string;
  /** Absolute URL without query string. */
  canonical: string;
  /** Absolute image URL for link previews, or null. */
  image: string | null;
  siteName: string;
  noindex: boolean;
  /** Public, identical for everyone → may be cached briefly (ARCHITECTURE §11). */
  cacheable: boolean;
}

/** Areas that are private or only useful when signed in: never indexed. */
export const NOINDEX_PREFIXES = [
  '/dashboard',
  '/admin',
  '/learn',
  '/checkout',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/device-reset',
];

/** Disallowed for crawlers in robots.txt (media stays allowed for link-preview images). */
export const ROBOTS_DISALLOW = ['/dashboard', '/admin', '/api', '/learn', '/checkout'];

const STATIC_SITEMAP_PATHS = ['/', '/courses', '/contact'];
const DEFAULTS_TTL_MS = 30_000;
/** Same as the sitemap's Cache-Control max-age: at most one pair of queries a minute. */
const SITEMAP_TTL_MS = 60_000;

export function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

const COURSE_PATH = /^\/courses\/([^/]+)\/?$/;
const PAGE_PATH = /^\/p\/([^/]+)\/?$/;

export interface SeoServiceDeps {
  prisma: PrismaClient;
  storage: StorageProvider;
  siteService: SiteService;
  appUrl: string;
}

interface SiteDefaults {
  siteName: string;
  defaultTitle: string;
  titleSuffix: string;
  description: string;
  image: string | null;
}

export function createSeoService({ prisma, storage, siteService, appUrl }: SeoServiceDeps) {
  const origin = appUrl.replace(/\/$/, '');
  const absolute = (url: string | null): string | null => {
    if (!url) return null;
    return url.startsWith('/') ? `${origin}${url}` : url;
  };

  let cached: { at: number; value: SiteDefaults } | null = null;
  /** Site-wide SEO defaults (site settings), cached briefly: every HTML page view reads them. */
  async function defaults(now = Date.now()): Promise<SiteDefaults> {
    if (cached && now - cached.at < DEFAULTS_TTL_MS) return cached.value;
    const site = await siteService.getPublicSite();
    const siteName = site.brand.name;
    const value: SiteDefaults = {
      siteName,
      defaultTitle: site.seo.defaultTitle || siteName,
      titleSuffix: site.seo.titleSuffix || ` | ${siteName}`,
      description: site.seo.defaultDescription || site.brand.tagline,
      image: absolute(site.seo.ogImageUrl),
    };
    cached = { at: now, value };
    return value;
  }

  let sitemap: { at: number; value: Promise<string> } | null = null;
  async function buildSitemap(): Promise<string> {
    const [courses, pages] = await Promise.all([
      prisma.course.findMany({
        where: publicListWhere,
        orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
        select: { slug: true, updatedAt: true },
      }),
      prisma.pageContent.findMany({
        where: { isPublished: true },
        orderBy: { slug: 'asc' },
        select: { slug: true, updatedAt: true },
      }),
    ]);
    const entry = (path: string, lastmod?: Date) =>
      `  <url><loc>${escapeXml(`${origin}${path}`)}</loc>${
        lastmod ? `<lastmod>${lastmod.toISOString().slice(0, 10)}</lastmod>` : ''
      }</url>`;
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...STATIC_SITEMAP_PATHS.map((path) => entry(path)),
      ...courses.map((course) =>
        entry(`/courses/${encodeURIComponent(course.slug)}`, course.updatedAt),
      ),
      ...pages.map((page) => entry(`/p/${encodeURIComponent(page.slug)}`, page.updatedAt)),
      '</urlset>',
      '',
    ].join('\n');
  }

  return {
    /** Metadata for one SPA route (path without query string). */
    async metaFor(path: string): Promise<PageMeta> {
      const site = await defaults();
      const canonical = `${origin}${path === '' ? '/' : path}`;
      const base: PageMeta = {
        status: 200,
        title: site.defaultTitle,
        description: site.description,
        canonical,
        image: site.image,
        siteName: site.siteName,
        noindex: false,
        cacheable: false,
      };
      const notFoundMeta = (): PageMeta => ({
        ...base,
        status: 404,
        title: `Page not found${site.titleSuffix}`,
        noindex: true,
      });

      if (path === '/' || path === '') return { ...base, canonical: `${origin}/`, cacheable: true };
      if (path === '/courses' || path === '/courses/') {
        return {
          ...base,
          title: `All courses${site.titleSuffix}`,
          canonical: `${origin}/courses`,
          cacheable: true,
        };
      }

      const courseMatch = COURSE_PATH.exec(path);
      if (courseMatch?.[1]) {
        const slug = safeDecode(courseMatch[1]);
        if (slug === null) return notFoundMeta();
        const course = await prisma.course.findFirst({
          where: { slug, ...publicDetailWhere },
          select: {
            slug: true,
            title: true,
            shortDescription: true,
            seoTitle: true,
            seoDescription: true,
            visibility: true,
            thumbnailKey: true,
          },
        });
        if (!course) return notFoundMeta();
        return {
          ...base,
          title: `${course.seoTitle || course.title}${site.titleSuffix}`,
          description: course.seoDescription || course.shortDescription || site.description,
          canonical: `${origin}/courses/${encodeURIComponent(course.slug)}`,
          image: absolute(thumbnailFields(storage, course.thumbnailKey).thumbnailUrl) ?? site.image,
          noindex: course.visibility !== 'PUBLIC',
          cacheable: true,
        };
      }

      const pageMatch = PAGE_PATH.exec(path);
      if (pageMatch?.[1]) {
        const slug = safeDecode(pageMatch[1]);
        if (slug === null) return notFoundMeta();
        const page = await prisma.pageContent.findFirst({
          where: { slug, isPublished: true },
          select: { slug: true, title: true, seoTitle: true, seoDescription: true },
        });
        if (!page) return notFoundMeta();
        return {
          ...base,
          title: `${page.seoTitle || page.title}${site.titleSuffix}`,
          description: page.seoDescription || site.description,
          canonical: `${origin}/p/${encodeURIComponent(page.slug)}`,
          cacheable: true,
        };
      }

      // The SPA would only show its "not found" page: say so to crawlers too (no soft 404).
      if (!isWebAppRoute(path)) return notFoundMeta();
      const lower = path.toLowerCase();
      const isPrivate = NOINDEX_PREFIXES.some(
        (prefix) => lower === prefix || lower.startsWith(`${prefix}/`),
      );
      return { ...base, noindex: isPrivate };
    },

    /**
     * /sitemap.xml — static public routes, published public courses, published pages. Cached for
     * a minute (concurrent requests share one build): every request would otherwise run two
     * unbounded queries.
     */
    sitemapXml(now = Date.now()): Promise<string> {
      if (sitemap && now - sitemap.at < SITEMAP_TTL_MS) return sitemap.value;
      const value = buildSitemap();
      sitemap = { at: now, value };
      // A failed build is not kept: the next request tries again.
      value.catch(() => {
        if (sitemap?.value === value) sitemap = null;
      });
      return value;
    },

    /** /robots.txt */
    robotsTxt(): string {
      return [
        'User-agent: *',
        // Course images used in link previews live under /api/v1/media.
        'Allow: /api/v1/media/',
        ...ROBOTS_DISALLOW.map((path) => `Disallow: ${path}`),
        '',
        `Sitemap: ${origin}/sitemap.xml`,
        '',
      ].join('\n');
    },
  };
}

export type SeoService = ReturnType<typeof createSeoService>;
