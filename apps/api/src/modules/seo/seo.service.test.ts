import { describe, expect, it } from 'vitest';
import type { PrismaClient } from '../../lib/prisma.js';
import type { StorageProvider } from '../../providers/storage/index.js';
import type { SiteService } from '../content/site.service.js';
import { createSeoService } from './seo.service.js';

describe('sitemapXml', () => {
  it('builds the sitemap at most once a minute, and again after a failed build', async () => {
    let queries = 0;
    let fail = false;
    const findMany = () => {
      queries += 1;
      return fail ? Promise.reject(new Error('database down')) : Promise.resolve([]);
    };
    const seo = createSeoService({
      prisma: { course: { findMany }, pageContent: { findMany } } as unknown as PrismaClient,
      storage: {} as StorageProvider,
      siteService: {} as SiteService,
      appUrl: 'https://learn.example.com',
    });
    const start = 1_000_000;

    const xml = await seo.sitemapXml(start);
    expect(xml).toContain('<loc>https://learn.example.com/courses</loc>');
    await seo.sitemapXml(start + 59_000);
    expect(queries).toBe(2); // one build = one query for courses, one for pages

    await seo.sitemapXml(start + 60_000);
    expect(queries).toBe(4);

    fail = true;
    await expect(seo.sitemapXml(start + 130_000)).rejects.toThrow('database down');
    fail = false;
    await seo.sitemapXml(start + 130_001);
    expect(queries).toBe(8);
  });
});
