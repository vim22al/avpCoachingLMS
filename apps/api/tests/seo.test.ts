import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API, expectStatus } from './helpers/auth.js';
import { resetFeatures, setFeature } from './helpers/features.js';
import { learningFixtures } from './helpers/learning.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

// Server-injected metadata for the SPA (docs/ARCHITECTURE.md §10), sitemap, robots, and the
// public feature flags in GET /site.

const distDir = join(tmpdir(), `avp-seo-dist-${randomUUID().slice(0, 8)}`);
mkdirSync(join(distDir, 'assets'), { recursive: true });
writeFileSync(
  join(distDir, 'index.html'),
  `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta
      name="description"
      content="Template description."
    />
    <title>Template title</title>
  </head>
  <body><div id="root"></div><script type="module" src="/assets/app.js"></script></body>
</html>`,
);
writeFileSync(join(distDir, 'assets', 'app.js'), 'console.log(1);');

const { app, prisma } = buildTestAppWithDeps({ env: { WEB_DIST_DIR: distDir } });
const fx = learningFixtures(prisma, 'seo');
const EVIL = `Learn <script>alert("x")</script> & 'quotes'`;
const slugs = {} as Record<'pub' | 'unlisted' | 'draft', string>;
const pageSlugs = {
  live: `seo-live-${randomUUID().slice(0, 6)}`,
  hidden: `seo-hidden-${randomUUID().slice(0, 6)}`,
};

async function courseWith(status: 'PUBLISHED' | 'DRAFT', visibility: 'PUBLIC' | 'UNLISTED') {
  const { courseId } = await fx.course({ status });
  const row = await prisma.course.update({
    where: { id: courseId },
    data: { visibility, title: EVIL, shortDescription: `About "${EVIL}"` },
  });
  return row.slug;
}

beforeAll(async () => {
  slugs.pub = await courseWith('PUBLISHED', 'PUBLIC');
  slugs.unlisted = await courseWith('PUBLISHED', 'UNLISTED');
  slugs.draft = await courseWith('DRAFT', 'PUBLIC');
  await prisma.pageContent.createMany({
    data: [
      {
        slug: pageSlugs.live,
        title: 'About <us>',
        isPublished: true,
        seoDescription: 'All about us',
      },
      { slug: pageSlugs.hidden, title: 'Hidden', isPublished: false },
    ],
  });
});

afterAll(async () => {
  await prisma.pageContent.deleteMany({ where: { slug: { in: Object.values(pageSlugs) } } });
  await fx.cleanup([]);
  await resetFeatures(prisma);
  await disconnectTestPrisma();
  rmSync(distDir, { recursive: true, force: true });
});

const titleOf = (html: string) => /<title>([\s\S]*?)<\/title>/.exec(html)?.[1];

describe('SEO metadata in index.html', () => {
  it('injects escaped tags for a published course, replacing the template ones', async () => {
    const res = expectStatus(await request(app).get(`/courses/${slugs.pub}`), 200);
    const html = res.text;
    expect(res.headers['content-type']).toMatch(/^text\/html/);
    expect(res.headers['cache-control']).toBe('public, max-age=60, stale-while-revalidate=300');
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(html.match(/name="description"/g)).toHaveLength(1);
    expect(html).not.toContain('Template title');
    expect(html).not.toContain('<script>alert');
    expect(titleOf(html)).toBe(
      'Learn &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;quotes&#39; | AVP Learning',
    );
    expect(html).toContain(
      `<link rel="canonical" href="http://localhost:5173/courses/${slugs.pub}" />`,
    );
    expect(html).toContain('<meta property="og:title" content="Learn &lt;script&gt;');
    expect(html).toContain('<meta name="description" content="About &quot;Learn &lt;script&gt;');
    expect(html).toContain('<meta name="twitter:card"');
    expect(html).not.toContain('noindex');
    // The SPA body is untouched.
    expect(html).toContain('<div id="root"></div>');
  });

  it('marks unlisted courses noindex, and answers 404 for drafts and unknown slugs', async () => {
    const unlisted = expectStatus(await request(app).get(`/courses/${slugs.unlisted}`), 200);
    expect(unlisted.text).toContain('<meta name="robots" content="noindex" />');
    for (const path of [
      `/courses/${slugs.draft}`,
      '/courses/no-such-course',
      '/courses/%E0%A4%A',
    ]) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(404);
      expect(res.text).toContain('noindex');
      expect(res.text).not.toContain(EVIL);
      expect(res.headers['cache-control']).toBe('no-cache');
    }
  });

  it('describes published pages, the home page and the list; private areas are noindex', async () => {
    const page = expectStatus(await request(app).get(`/p/${pageSlugs.live}`), 200);
    expect(titleOf(page.text)).toBe('About &lt;us&gt; | AVP Learning');
    expect(page.text).toContain('content="All about us"');
    expect((await request(app).get(`/p/${pageSlugs.hidden}`)).status).toBe(404);
    const home = expectStatus(await request(app).get('/'), 200);
    expect(home.text).toContain('<link rel="canonical" href="http://localhost:5173/" />');
    const list = expectStatus(await request(app).get('/courses?q=x'), 200);
    expect(titleOf(list.text)).toBe('All courses | AVP Learning');
    for (const path of ['/dashboard', '/admin/courses', '/learn/abc', '/checkout/x']) {
      const res = expectStatus(await request(app).get(path), 200);
      expect(res.text).toContain('noindex');
      expect(res.headers['cache-control']).toBe('no-cache');
    }
    // Static assets are still served as files.
    expectStatus(await request(app).get('/assets/app.js'), 200);
  });

  it('answers 404 for paths the web app has no page for (no soft 404s)', async () => {
    for (const path of ['/no-such-page', '/courses/x/extra', '/learn', '/blog/2026/hello']) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(404);
      expect(titleOf(res.text), path).toBe('Page not found | AVP Learning');
      expect(res.text).toContain('<meta name="robots" content="noindex" />');
      expect(res.text).toContain('<div id="root"></div>');
      expect(res.headers['cache-control']).toBe('no-cache');
    }
    // Real pages, whatever their case or trailing slash, are still pages.
    for (const path of ['/contact', '/Contact/', '/verify/CERT-AAAA', '/dashboard/x/y']) {
      expectStatus(await request(app).get(path), 200);
    }
  });
});

describe('sitemap and robots', () => {
  it('lists only published public courses and published pages, with absolute URLs', async () => {
    const res = expectStatus(await request(app).get('/sitemap.xml'), 200);
    expect(res.headers['content-type']).toMatch(/^application\/xml/);
    expect(res.text).toContain('<loc>http://localhost:5173/</loc>');
    expect(res.text).toContain(`<loc>http://localhost:5173/courses/${slugs.pub}</loc>`);
    expect(res.text).toContain(`<loc>http://localhost:5173/p/${pageSlugs.live}</loc>`);
    expect(res.text).not.toContain(slugs.unlisted);
    expect(res.text).not.toContain(slugs.draft);
    expect(res.text).not.toContain(pageSlugs.hidden);
  });

  it('serves robots.txt', async () => {
    const res = expectStatus(await request(app).get('/robots.txt'), 200);
    for (const path of ['/dashboard', '/admin', '/api', '/learn', '/checkout']) {
      expect(res.text).toContain(`Disallow: ${path}\n`);
    }
    expect(res.text).toContain('Sitemap: http://localhost:5173/sitemap.xml');
  });
});

describe('GET /site features', () => {
  it('exposes only the quiz and certificate flags', async () => {
    await setFeature(prisma, 'quizzes', true);
    await setFeature(prisma, 'assignments', true);
    const res = expectStatus(await request(app).get(`${API}/site`), 200);
    expect(res.body.data.features).toEqual({ quizzes: true, certificates: false });
  });
});
