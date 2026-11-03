import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AdminLeadListResponse,
  AdminPage,
  AdminSettings,
  AdminSite,
  AdminTestimonial,
  AdminTestimonialListResponse,
  PublicPage,
  PublicSite,
  PublicTestimonial,
  SiteMedia,
} from '@avp/shared';
import { getCompletionThreshold } from '../src/modules/learning/learning.service.js';
import {
  API,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  fetchCsrfToken,
  newAgent,
  postWithCsrf,
  signedInAgent,
  type Agent,
} from './helpers/auth.js';
import { call } from './helpers/courses.js';
import { expectError, learningFixtures } from './helpers/learning.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

// Website content, platform settings and public forms (docs/API.md §4 and §8 "Content").

const { app, prisma } = buildTestAppWithDeps();
const fx = learningFixtures(prisma, 'content');
const emailFor = emailFactory('content');
const emails = { admin: emailFor('admin'), student: emailFor('student') };
const users = {} as Record<keyof typeof emails, string>;
const runId = randomUUID().slice(0, 8);
const slugs = { about: `about-${runId}`, draft: `draft-${runId}` };
const contactEmail = `contact-${runId}@example.test`;
const leadEmails = Array.from({ length: 8 }, (_, i) => `lead-${i}-${runId}@example.test`);
const testimonialIds: string[] = [];
let admin: Agent;
let savedSettings: { key: string; value: unknown }[] = [];
let savedFeatured: { id: string; featuredPosition: number | null }[] = [];

beforeAll(async () => {
  users.admin = (await createTestUser(prisma, { email: emails.admin, role: 'ADMIN' })).id;
  users.student = (await createTestUser(prisma, { email: emails.student })).id;
  admin = await signedInAgent(app, emails.admin);
  // Site settings are global: restore whatever was there after the run.
  savedSettings = (await prisma.siteSetting.findMany()).map(({ key, value }) => ({ key, value }));
  savedFeatured = await prisma.course.findMany({
    where: { isFeatured: true },
    select: { id: true, featuredPosition: true },
  });
}, 60_000);

afterAll(async () => {
  await prisma.siteSetting.deleteMany({});
  for (const row of savedSettings) {
    await prisma.siteSetting.create({ data: { key: row.key, value: row.value as never } });
  }
  for (const course of savedFeatured) {
    await prisma.course.updateMany({
      where: { id: course.id },
      data: { isFeatured: true, featuredPosition: course.featuredPosition },
    });
  }
  await prisma.testimonial.deleteMany({ where: { id: { in: testimonialIds } } });
  await prisma.pageContent.deleteMany({ where: { slug: { in: Object.values(slugs) } } });
  await prisma.lead.deleteMany({ where: { email: { in: leadEmails } } });
  await prisma.supportTicket.deleteMany({
    where: { email: { endsWith: `${runId}@example.test` } },
  });
  await fx.cleanup(Object.values(users));
  await deleteTestUsers(prisma, Object.values(emails));
  await disconnectTestPrisma();
}, 60_000);

const dataOf = <T>(res: { body: { data: T } }): T => res.body.data;

/** Every key anywhere in a JSON value. */
function collectKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) collectKeys(item, keys);
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      keys.add(key);
      collectKeys(item, keys);
    }
  }
  return keys;
}

describe('platform settings', () => {
  it('reads defaults, validates and writes only what is sent', async () => {
    const before = dataOf<AdminSettings>(await call(admin, 'get', '/admin/settings'));
    expect(Object.keys(before).sort()).toEqual([
      'completionThresholdPercent',
      'deviceLimit',
      'featureFlagsWithUi',
      'features',
      'revokeEnrollmentOnFullRefund',
    ]);

    for (const body of [
      { completionThresholdPercent: 49 },
      { completionThresholdPercent: 101 },
      { deviceLimit: 0 },
      { deviceLimit: 21 },
      { features: { quizzes: 'yes' } },
      { features: { unknown: true } },
      { somethingElse: 1 },
      {},
    ]) {
      expectError(await call(admin, 'patch', '/admin/settings', body), 400, 'VALIDATION_ERROR');
    }

    const res = await call(admin, 'patch', '/admin/settings', {
      completionThresholdPercent: 75,
      features: { certificates: true },
    });
    const after = dataOf<AdminSettings>(expectStatus(res, 200));
    expect(after).toEqual({
      ...before,
      completionThresholdPercent: 75,
      features: { ...before.features, certificates: true },
    });
    // The Phase 7 reader sees the same key.
    expect(await getCompletionThreshold(prisma)).toBe(75);
    expect(
      await prisma.auditLog.count({
        where: { action: 'settings.update', actorUserId: users.admin },
      }),
    ).toBe(1);
  });
});

describe('site content', () => {
  it('validates each section and serves a public projection without private settings', async () => {
    const initial = dataOf<AdminSite>(await call(admin, 'get', '/admin/site'));
    expect(initial.content.brand.name.length).toBeGreaterThan(0);

    for (const body of [
      {},
      { hero: { title: '' } },
      { hero: { title: 'Hi', ctaLabel: 'Go' } },
      { hero: { title: 'Hi', imageKey: 'https://evil.example/x.png' } },
      { footer: { links: [{ label: 'Bad', href: 'javascript:alert(1)' }] } },
      { footer: { links: [{ label: 'Bad', href: '//evil.example' }] } },
      { social: [{ platform: 'myspace', url: 'https://x.example' }] },
      { social: [{ platform: 'x', url: 'http://x.example' }] },
      { faqs: Array.from({ length: 21 }, () => ({ question: 'Q', answer: 'A' })) },
      { deviceLimit: 3 },
    ]) {
      expectError(await call(admin, 'put', '/admin/site', body), 400, 'VALIDATION_ERROR');
    }

    const res = await call(admin, 'put', '/admin/site', {
      brand: { name: 'Test Brand', tagline: 'Learn things' },
      faqs: [{ question: 'Is it online?', answer: 'Yes.' }],
      contact: { email: 'Hello@Example.test', phone: '+91 98765 43210' },
      social: [{ platform: 'youtube', url: 'https://youtube.com/@test' }],
      footer: { links: [{ label: 'Terms', href: '/p/terms' }] },
    });
    const updated = dataOf<AdminSite>(expectStatus(res, 200));
    expect(updated.content.brand).toEqual({ name: 'Test Brand', tagline: 'Learn things' });
    expect(updated.content.contact).toEqual({
      email: 'hello@example.test',
      phone: '+91 98765 43210',
      address: '',
      hours: '',
    });
    expect(updated.updatedAt.brand).not.toBeNull();

    const pub = await request(app).get(`${API}/site`);
    expectStatus(pub, 200);
    expect(pub.headers['cache-control']).toBe('public, max-age=60');
    const site = dataOf<PublicSite>(pub);
    expect(site.brand.name).toBe('Test Brand');
    expect(site.faqs).toEqual([{ question: 'Is it online?', answer: 'Yes.' }]);
    const keys = collectKeys(site);
    for (const key of [
      'deviceLimit',
      'completionThresholdPercent',
      'revokeEnrollmentOnFullRefund',
      'assignments',
      'imageKey',
      'ogImageKey',
      'updatedById',
      'updatedAt',
      'key',
    ]) {
      expect(keys.has(key), key).toBe(false);
    }
    expect(JSON.stringify(site)).not.toMatch(/auth\.|learning\.|refunds\.|features\./);
    // Phase 10: only the quiz and certificate flags are public (the web app shows their pages).
    expect(Object.keys(site.features ?? {}).sort()).toEqual(['certificates', 'quizzes']);

    // A signed-in visitor gets the same body without shared caching.
    const signedIn = await call(admin, 'get', '/site');
    expect(signedIn.headers['cache-control']).toBe('no-store');
  });

  it('falls back to the default for a stored section that no longer validates', async () => {
    await prisma.siteSetting.upsert({
      where: { key: 'site.hero' },
      create: { key: 'site.hero', value: { title: 42 } },
      update: { value: { title: 42 } },
    });
    const site = dataOf<PublicSite>(await request(app).get(`${API}/site`));
    expect(typeof site.hero.title).toBe('string');
    expect(site.hero.title.length).toBeGreaterThan(0);
  });

  it('features only published, public courses, in the given order', async () => {
    const a = await fx.course();
    const b = await fx.course();
    const draft = await fx.course({ status: 'DRAFT' });
    const unlisted = await fx.course();
    await prisma.course.update({
      where: { id: unlisted.courseId },
      data: { visibility: 'UNLISTED' },
    });

    const bad = await call(admin, 'put', '/admin/site/featured-courses', {
      courseIds: [a.courseId, draft.courseId, unlisted.courseId, randomUUID()],
    });
    expectError(bad, 400, 'VALIDATION_ERROR');
    expect((bad.body.error.details as { path: string }[]).map((d) => d.path)).toEqual([
      'courseIds.1',
      'courseIds.2',
      'courseIds.3',
    ]);
    expectError(
      await call(admin, 'put', '/admin/site/featured-courses', {
        courseIds: [a.courseId, a.courseId],
      }),
      400,
      'VALIDATION_ERROR',
    );

    const ok = await call(admin, 'put', '/admin/site/featured-courses', {
      courseIds: [b.courseId, a.courseId],
    });
    const site = dataOf<AdminSite>(expectStatus(ok, 200));
    expect(site.featuredCourses.map((c) => c.id)).toEqual([b.courseId, a.courseId]);
    let pub = dataOf<PublicSite>(await request(app).get(`${API}/site`));
    expect(pub.featuredCourseIds).toEqual([b.courseId, a.courseId]);

    // A featured course that is unpublished later drops out of the public list by itself.
    await prisma.course.update({ where: { id: b.courseId }, data: { status: 'DRAFT' } });
    pub = dataOf<PublicSite>(await request(app).get(`${API}/site`));
    expect(pub.featuredCourseIds).toEqual([a.courseId]);
    const adminView = dataOf<AdminSite>(await call(admin, 'get', '/admin/site'));
    expect(adminView.featuredCourses.find((c) => c.id === b.courseId)?.shownPublicly).toBe(false);
  });

  it('uploads site images and uses them by key', async () => {
    const png = await sharp({
      create: { width: 40, height: 20, channels: 3, background: '#336699' },
    })
      .png()
      .toBuffer();
    const token = await fetchCsrfToken(admin);
    const res = await admin
      .post(`${API}/admin/media`)
      .set('X-CSRF-Token', token)
      .attach('file', png, { filename: 'hero.png', contentType: 'image/png' });
    const media = dataOf<SiteMedia>(expectStatus(res, 201));
    expect(media.key).toMatch(/^site\/[0-9a-f-]{36}$/);
    expectStatus(await request(app).get(media.url), 200);

    const token2 = await fetchCsrfToken(admin);
    const notImage = await admin
      .post(`${API}/admin/media`)
      .set('X-CSRF-Token', token2)
      .attach('file', Buffer.from('%PDF-1.4 hello'), {
        filename: 'x.png',
        contentType: 'image/png',
      });
    expectError(notImage, 415, 'UNSUPPORTED_MEDIA_TYPE');

    expectStatus(
      await call(admin, 'put', '/admin/site', {
        hero: { title: 'Welcome', imageKey: media.key, imageAlt: 'Students learning' },
      }),
      200,
    );
    const site = dataOf<PublicSite>(await request(app).get(`${API}/site`));
    expect(site.hero.imageUrl).toBe(media.url);
    expect(site.hero.imageSrcSet).toContain('1280w');
  });
});

describe('pages', () => {
  it('sanitizes HTML, hides unpublished pages and audit-logs writes', async () => {
    const created = await call(admin, 'put', `/admin/pages/${slugs.about}`, {
      title: 'About us',
      bodyHtml:
        '<p onclick="x()">Hello <strong>world</strong></p><script>alert(1)</script>' +
        '<img src="x" onerror="alert(2)"><a href="javascript:alert(3)">bad</a>' +
        '<a href="https://example.com">ok</a>',
      seoTitle: 'About',
      isPublished: true,
    });
    const page = dataOf<AdminPage>(expectStatus(created, 201));
    expect(page.bodyHtml).not.toMatch(/script|onerror|onclick|javascript:|<img/);
    expect(page.bodyHtml).toContain('<strong>world</strong>');
    expect(page.bodyHtml).toContain('rel="noopener noreferrer nofollow"');
    expect(page.updatedBy).toEqual({ id: users.admin, name: 'Test Student' });

    const pub = await request(app).get(`${API}/pages/${slugs.about}`);
    expectStatus(pub, 200);
    expect(pub.headers['cache-control']).toBe('public, max-age=60');
    const publicPage = dataOf<PublicPage>(pub);
    expect(Object.keys(publicPage).sort()).toEqual([
      'bodyHtml',
      'seoDescription',
      'seoTitle',
      'slug',
      'title',
      'updatedAt',
    ]);
    expect(publicPage.bodyHtml).toBe(page.bodyHtml);

    // PUT again replaces (200), unpublishing hides it publicly.
    const updated = await call(admin, 'put', `/admin/pages/${slugs.about}`, {
      title: 'About',
      bodyHtml: '<p>Soon</p>',
      isPublished: false,
    });
    expect(dataOf<AdminPage>(expectStatus(updated, 200)).seoTitle).toBeNull();
    expectError(await request(app).get(`${API}/pages/${slugs.about}`), 404, 'NOT_FOUND');
    expectStatus(await call(admin, 'get', `/admin/pages/${slugs.about}`), 200);

    expectError(await request(app).get(`${API}/pages/no-such-page-${runId}`), 404, 'NOT_FOUND');
    expectError(await request(app).get(`${API}/pages/Bad%20Slug!`), 404, 'NOT_FOUND');
    expectError(
      await call(admin, 'put', `/admin/pages/${slugs.draft}`, {
        title: '',
        bodyHtml: '',
        isPublished: true,
      }),
      400,
      'VALIDATION_ERROR',
    );

    const listed = dataOf<{ slug: string }[]>(await call(admin, 'get', '/admin/pages'));
    expect(listed.some((p) => p.slug === slugs.about)).toBe(true);
    expect(listed[0]).not.toHaveProperty('bodyHtml');

    expectStatus(await call(admin, 'delete', `/admin/pages/${slugs.about}`), 204);
    expectError(await call(admin, 'get', `/admin/pages/${slugs.about}`), 404, 'NOT_FOUND');
    expect(
      await prisma.auditLog.count({
        where: { action: { startsWith: 'page.' }, actorUserId: users.admin },
      }),
    ).toBe(3);
  });
});

describe('testimonials', () => {
  async function create(body: object): Promise<AdminTestimonial> {
    const row = dataOf<AdminTestimonial>(
      expectStatus(await call(admin, 'post', '/admin/testimonials', body), 201),
    );
    testimonialIds.push(row.id);
    return row;
  }

  it('creates, orders, filters by course and projects publicly', async () => {
    const listed = await fx.course();
    const hidden = await fx.course({ status: 'DRAFT' });
    const t1 = await create({ authorName: 'Asha', quote: 'Great', isPublished: true, rating: 5 });
    const t2 = await create({
      authorName: 'Ravi',
      authorTitle: 'Engineer',
      quote: 'Loved it',
      courseId: listed.courseId,
      isPublished: true,
    });
    const t3 = await create({ authorName: 'Draft', quote: 'Not yet' });
    const t4 = await create({
      authorName: 'Meera',
      quote: 'Nice',
      courseId: hidden.courseId,
      isPublished: true,
    });
    expect(t3.position).toBe(t2.position + 1);

    expectError(
      await call(admin, 'post', '/admin/testimonials', { authorName: 'X', quote: 'Y', rating: 6 }),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await call(admin, 'post', '/admin/testimonials', {
        authorName: 'X',
        quote: 'Y',
        courseId: randomUUID(),
      }),
      400,
      'VALIDATION_ERROR',
    );

    // Reorder: every testimonial exactly once.
    const all = (
      expectStatus(await call(admin, 'get', '/admin/testimonials?pageSize=100'), 200)
        .body as AdminTestimonialListResponse
    ).data.map((t) => t.id);
    const mine = [t4.id, t3.id, t2.id, t1.id];
    const order = [...mine, ...all.filter((id) => !mine.includes(id))];
    expectError(
      await call(admin, 'put', '/admin/testimonials/order', { testimonialIds: order.slice(1) }),
      400,
      'VALIDATION_ERROR',
    );
    const reordered = dataOf<AdminTestimonial[]>(
      expectStatus(
        await call(admin, 'put', '/admin/testimonials/order', { testimonialIds: order }),
        200,
      ),
    );
    expect(reordered.map((t) => t.id)).toEqual(order);
    expect(reordered.map((t) => t.position)).toEqual(order.map((_, i) => i));

    const pub = await request(app).get(`${API}/testimonials`);
    expect(pub.headers['cache-control']).toBe('public, max-age=60');
    const shown = dataOf<PublicTestimonial[]>(pub).filter((t) => mine.includes(t.id));
    // Published only, in the new order; the draft course link is hidden.
    expect(shown.map((t) => t.id)).toEqual([t4.id, t2.id, t1.id]);
    expect(shown[0]!.course).toBeNull();
    expect(shown[1]!.course).toMatchObject({ id: listed.courseId });
    expect(Object.keys(shown[0]!)).not.toContain('isPublished');
    expect(Object.keys(shown[0]!)).not.toContain('position');

    const forCourse = dataOf<PublicTestimonial[]>(
      await request(app).get(`${API}/testimonials?courseId=${listed.courseId}`),
    );
    expect(forCourse.map((t) => t.id)).toEqual([t2.id]);
    expectError(
      await request(app).get(`${API}/testimonials?courseId=nope`),
      400,
      'VALIDATION_ERROR',
    );

    // PATCH keeps fields that are not sent; delete closes the position gap.
    const patched = dataOf<AdminTestimonial>(
      expectStatus(
        await call(admin, 'patch', `/admin/testimonials/${t2.id}`, { quote: 'Wow' }),
        200,
      ),
    );
    expect(patched).toMatchObject({ quote: 'Wow', authorTitle: 'Engineer' });
    expectStatus(await call(admin, 'delete', `/admin/testimonials/${t4.id}`), 204);
    const after = (
      expectStatus(await call(admin, 'get', '/admin/testimonials?pageSize=100'), 200)
        .body as AdminTestimonialListResponse
    ).data;
    expect(after.map((t) => t.position)).toEqual(after.map((_, i) => i));
    expect(after[0]!.id).toBe(t3.id);
  });
});

describe('public forms', () => {
  it('POST /contact creates a CONTACT ticket; the honeypot stores nothing', async () => {
    const agent = newAgent(app);
    const body = {
      name: 'Priya',
      email: contactEmail,
      subject: 'Question about courses',
      message: 'Do you have a Hindi course?',
    };
    expectStatus(await postWithCsrf(agent, '/contact', body), 204);
    const ticket = await prisma.supportTicket.findFirst({
      where: { email: contactEmail },
      include: { messages: true },
    });
    expect(ticket).toMatchObject({ category: 'CONTACT', userId: null, status: 'OPEN' });
    expect(ticket?.messages[0]?.body).toBe(body.message);

    expectStatus(
      await postWithCsrf(agent, '/contact', {
        ...body,
        subject: 'Bot spam',
        website: 'http://spam',
      }),
      204,
    );
    expect(await prisma.supportTicket.count({ where: { email: contactEmail } })).toBe(1);

    expectError(
      await postWithCsrf(agent, '/contact', { ...body, email: 'nope' }),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await postWithCsrf(agent, '/contact', { ...body, role: 'ADMIN' }),
      400,
      'VALIDATION_ERROR',
    );
    // CSRF still applies.
    expectError(await agent.post(`${API}/contact`).send(body), 403, 'CSRF_INVALID');
  });

  it('POST /leads stores one row per email and never reveals duplicates', async () => {
    const agent = newAgent(app);
    expectStatus(await postWithCsrf(agent, '/leads', { email: leadEmails[0]!, name: 'Lead' }), 204);
    expectStatus(await postWithCsrf(agent, '/leads', { email: leadEmails[0]!.toUpperCase() }), 204);
    expectStatus(
      await postWithCsrf(agent, '/leads', { email: leadEmails[1]!, website: 'filled-by-bot' }),
      204,
    );
    expect(await prisma.lead.count({ where: { email: leadEmails[0]! } })).toBe(1);
    expect(await prisma.lead.count({ where: { email: leadEmails[1]! } })).toBe(0);

    const list = expectStatus(
      await call(admin, 'get', `/admin/leads?q=${encodeURIComponent(leadEmails[0]!)}`),
      200,
    ).body as AdminLeadListResponse;
    expect(list.data).toEqual([expect.objectContaining({ email: leadEmails[0]!, name: 'Lead' })]);
    expectStatus(await call(admin, 'delete', `/admin/leads/${list.data[0]!.id}`), 204);
    expect(await prisma.lead.count({ where: { email: leadEmails[0]! } })).toBe(0);
  });

  it('rate-limits contact and leads to 5 per hour per IP, separately', async () => {
    const { app: limited } = buildTestAppWithDeps({ env: { RATE_LIMIT_ENABLED: 'true' } });
    const agent = newAgent(limited);
    const token = await fetchCsrfToken(agent);
    const lead = (i: number) =>
      agent
        .post(`${API}/leads`)
        .set('X-CSRF-Token', token)
        .send({ email: leadEmails[2 + (i % 6)] });
    for (let i = 0; i < 5; i += 1) expectStatus(await lead(i), 204);
    const blocked = await lead(5);
    expectError(blocked, 429, 'RATE_LIMITED');
    expect(blocked.headers['retry-after']).toBeDefined();

    // The contact bucket is separate.
    const contact = await agent
      .post(`${API}/contact`)
      .set('X-CSRF-Token', token)
      .send({
        name: 'Rate',
        email: `rate-${runId}@example.test`,
        subject: 'Hello there',
        message: 'Hi',
      });
    expectStatus(contact, 204);
  });
});
