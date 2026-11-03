import { describe, expect, it } from 'vitest';
import {
  adminSettingsSchema,
  updateAdminSettingsRequestSchema,
  adminOverviewQuerySchema,
} from './admin.js';
import {
  contactRequestSchema,
  leadRequestSchema,
  siteHrefSchema,
  updateSiteRequestSchema,
  updateTestimonialRequestSchema,
  upsertPageRequestSchema,
} from './content.js';

describe('siteHrefSchema', () => {
  it.each(['/courses', '/p/about', 'https://example.com/x', 'mailto:hi@example.com'])(
    'accepts %j',
    (href) => expect(siteHrefSchema.safeParse(href).success).toBe(true),
  );
  it.each(['javascript:alert(1)', '//evil.example', 'http://example.com', 'data:text/html,x', ''])(
    'rejects %j',
    (href) => expect(siteHrefSchema.safeParse(href).success).toBe(false),
  );
});

describe('updateSiteRequestSchema', () => {
  it('applies section defaults and rejects unknown sections', () => {
    expect(updateSiteRequestSchema.parse({ footer: {} })).toEqual({
      footer: { text: '', links: [] },
    });
    expect(updateSiteRequestSchema.safeParse({ deviceLimit: 2 }).success).toBe(false);
    expect(updateSiteRequestSchema.safeParse({}).success).toBe(false);
  });
  it('requires a hero button text and link together', () => {
    expect(
      updateSiteRequestSchema.safeParse({ hero: { title: 'x', ctaLabel: 'Go' } }).success,
    ).toBe(false);
    expect(
      updateSiteRequestSchema.safeParse({ hero: { title: 'x', ctaLabel: 'Go', ctaHref: '/go' } })
        .success,
    ).toBe(true);
  });
  it('only accepts uploaded site image keys', () => {
    const ok = 'site/0190a0b0-0000-7000-8000-000000000000';
    expect(updateSiteRequestSchema.safeParse({ hero: { title: 'x', imageKey: ok } }).success).toBe(
      true,
    );
    expect(
      updateSiteRequestSchema.safeParse({ hero: { title: 'x', imageKey: '../etc/passwd' } })
        .success,
    ).toBe(false);
  });
});

describe('pages and testimonials', () => {
  it('clears blank SEO fields', () => {
    expect(
      upsertPageRequestSchema.parse({ title: 'A', bodyHtml: '', seoTitle: '', isPublished: true }),
    ).toMatchObject({ seoTitle: null });
  });
  it('keeps omitted testimonial fields undefined on update', () => {
    expect(updateTestimonialRequestSchema.parse({ quote: 'Hi' })).toEqual({ quote: 'Hi' });
    expect(updateTestimonialRequestSchema.parse({ authorTitle: '' })).toEqual({
      authorTitle: null,
    });
  });
});

describe('public forms', () => {
  it('normalises email and allows the honeypot field', () => {
    expect(leadRequestSchema.parse({ email: ' A@B.test ', website: '' })).toEqual({
      email: 'a@b.test',
      website: '',
    });
  });
  it('rejects unknown keys and links in names', () => {
    const base = { name: 'Asha', email: 'a@b.test', subject: 'Hello', message: 'Hi' };
    expect(contactRequestSchema.safeParse(base).success).toBe(true);
    expect(contactRequestSchema.safeParse({ ...base, role: 'ADMIN' }).success).toBe(false);
    expect(contactRequestSchema.safeParse({ ...base, name: 'http://spam' }).success).toBe(false);
  });
});

describe('admin settings and overview', () => {
  it('bounds the settings', () => {
    const valid = {
      deviceLimit: 2,
      completionThresholdPercent: 90,
      revokeEnrollmentOnFullRefund: true,
      features: { quizzes: false, certificates: false, assignments: false },
    };
    expect(adminSettingsSchema.safeParse(valid).success).toBe(true);
    expect(
      updateAdminSettingsRequestSchema.safeParse({ completionThresholdPercent: 49 }).success,
    ).toBe(false);
    expect(
      updateAdminSettingsRequestSchema.safeParse({ features: { quizzes: true } }).success,
    ).toBe(true);
  });
  it('accepts dates or instants for the overview range', () => {
    expect(adminOverviewQuerySchema.safeParse({ from: '2026-11-01' }).success).toBe(true);
    expect(adminOverviewQuerySchema.safeParse({ from: '2026-11-01T00:00:00+05:30' }).success).toBe(
      true,
    );
    expect(adminOverviewQuerySchema.safeParse({ from: 'last week' }).success).toBe(false);
  });
});
