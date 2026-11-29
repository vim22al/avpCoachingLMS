import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import express, { Router, type RequestHandler } from 'express';
import type { PageMeta, SeoService } from '../modules/seo/seo.service.js';

// Serves the built React app for the same-origin deployment (docs/ARCHITECTURE.md §1, §10).
// Hashed assets are cached for a year. index.html gets server-injected, HTML-escaped metadata
// (title, description, canonical, Open Graph, Twitter, robots) for the route; public pages may
// be cached briefly (§11), everything else is always revalidated.

export const PUBLIC_HTML_CACHE = 'public, max-age=60, stale-while-revalidate=300';

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** The tags injected into <head>; every value is escaped. */
export function renderMetaTags(meta: PageMeta): string {
  const e = escapeHtml;
  const tags = [
    `<title>${e(meta.title)}</title>`,
    `<meta name="description" content="${e(meta.description)}" />`,
    `<link rel="canonical" href="${e(meta.canonical)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${e(meta.siteName)}" />`,
    `<meta property="og:title" content="${e(meta.title)}" />`,
    `<meta property="og:description" content="${e(meta.description)}" />`,
    `<meta property="og:url" content="${e(meta.canonical)}" />`,
    ...(meta.image ? [`<meta property="og:image" content="${e(meta.image)}" />`] : []),
    `<meta name="twitter:card" content="${meta.image ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="twitter:title" content="${e(meta.title)}" />`,
    `<meta name="twitter:description" content="${e(meta.description)}" />`,
    ...(meta.image ? [`<meta name="twitter:image" content="${e(meta.image)}" />`] : []),
    ...(meta.noindex ? ['<meta name="robots" content="noindex" />'] : []),
  ];
  return tags.join('\n    ');
}

/** Removes the template's own title/description so the injected ones are the only ones. */
export function stripDefaultMeta(html: string): string {
  return html
    .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
    .replace(/<meta\s+name="description"[\s\S]*?\/?>\s*/i, '');
}

export function injectMeta(template: string, meta: PageMeta): string {
  const index = template.search(/<\/head>/i);
  const tags = renderMetaTags(meta);
  if (index < 0) return `${tags}\n${template}`;
  return `${template.slice(0, index)}  ${tags}\n  ${template.slice(index)}`;
}

export interface WebAppOptions {
  distDir: string;
  seo: SeoService;
  /** Limits the server-rendered pages (not the static files), see pageLimiter. */
  pageLimit: RequestHandler;
}

export function createWebAppRouter({ distDir, seo, pageLimit }: WebAppOptions): Router {
  const root = resolve(distDir);
  const indexHtml = resolve(root, 'index.html');
  const router = Router();
  let template: Promise<string> | null = null;
  const loadTemplate = () => {
    template ??= readFile(indexHtml, 'utf8')
      .then(stripDefaultMeta)
      .catch((err: unknown) => {
        template = null;
        throw err;
      });
    return template;
  };

  router.use(
    express.static(root, {
      index: false,
      setHeaders(res, filePath) {
        if (/[\\/]assets[\\/]/.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }),
  );

  // Client-side routes fall back to index.html; missing files with an extension stay 404.
  // A plain middleware (not a `/{*path}` route) so a malformed %-escape is not decoded by the
  // router (which would throw); seo.metaFor treats it as an unknown page. Static files were
  // answered above, so only page loads count against the limit.
  router.use(pageLimit, async (req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || extname(req.path)) {
      next();
      return;
    }
    const [html, meta] = await Promise.all([loadTemplate(), seo.metaFor(req.path)]);
    res.status(meta.status);
    res.setHeader(
      'Cache-Control',
      meta.cacheable && meta.status === 200 ? PUBLIC_HTML_CACHE : 'no-cache',
    );
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(injectMeta(html, meta));
  });

  return router;
}

/** /sitemap.xml and /robots.txt at the site root (not under /api/v1). */
export function createSeoFilesRouter(seo: SeoService, pageLimit: RequestHandler): Router {
  const router = Router();
  router.get('/sitemap.xml', pageLimit, async (_req, res) => {
    const xml = await seo.sitemapXml();
    res.setHeader('Cache-Control', PUBLIC_HTML_CACHE);
    res.type('application/xml').send(xml);
  });
  router.get('/robots.txt', (_req, res) => {
    res.setHeader('Cache-Control', PUBLIC_HTML_CACHE);
    res.type('text/plain').send(seo.robotsTxt());
  });
  return router;
}
