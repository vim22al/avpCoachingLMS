import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RESOURCE_IMAGE_MAX_BYTES, type AdminLessonResource, type LearnLesson } from '@avp/shared';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { MemoryEmailProvider } from '../src/providers/email/memory-email-provider.js';
import type { SignedDownloadOptions } from '../src/providers/storage/index.js';
import { LocalDiskStorage } from '../src/providers/storage/local-disk-storage.js';
import { MockPaymentGateway } from '../src/providers/payment/mock-payment-gateway.js';
import { MockVideoProvider } from '../src/providers/video/mock-video-provider.js';
import {
  API,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  fetchCsrfToken,
  newAgent,
  signedInAgent,
  type Agent,
} from './helpers/auth.js';
import { call } from './helpers/courses.js';
import { expectError, learningFixtures } from './helpers/learning.js';
import {
  buildTestAppWithDeps,
  disconnectTestPrisma,
  TEST_ENV_SOURCE,
  TEST_STORAGE_DIR,
} from './helpers/test-app.js';

// Lesson resources: upload validation (docs/SECURITY.md §7) and download authorization through
// the single lesson-access rule (TESTING.md §2 "Security misc").

const { app, prisma } = buildTestAppWithDeps();
const fx = learningFixtures(prisma, 'resources');
const emailFor = emailFactory('resources');
const emails = {
  admin: emailFor('admin'),
  enrolled: emailFor('enrolled'),
  stranger: emailFor('stranger'),
  expired: emailFor('expired'),
  revoked: emailFor('revoked'),
};
type Who = keyof typeof emails;
const users = {} as Record<Who, string>;
const agents = {} as Record<Who, Agent>;
let course: { courseId: string; sectionId: string };
const lessons = {} as Record<'paid' | 'preview' | 'unpublished', string>;

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
const HTML = Buffer.from('<html><script>alert(document.cookie)</script></html>');
let PNG: Buffer;

type ResourceBody = { data: AdminLessonResource };

async function upload(
  lessonId: string,
  file: Buffer,
  filename: string,
  contentType: string,
  options: { agent?: Agent; title?: string } = {},
) {
  const agent = options.agent ?? agents.admin;
  const token = await fetchCsrfToken(agent);
  let req = agent
    .post(`${API}/admin/lessons/${lessonId}/resources`)
    .set('X-CSRF-Token', token)
    .attach('file', file, { filename, contentType });
  if (options.title !== undefined) req = req.field('title', options.title);
  return req;
}

async function uploaded(lessonId: string, file: Buffer, filename: string, contentType: string) {
  return (
    expectStatus(await upload(lessonId, file, filename, contentType), 201).body as ResourceBody
  ).data;
}

/** Buffers any response body (binary included). */
function download(agent: Agent, resourceId: string) {
  return agent
    .get(`${API}/learn/resources/${resourceId}/download`)
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const isJson = String(res.headers['content-type']).startsWith('application/json');
        done(null, isJson ? (JSON.parse(raw.toString('utf8')) as unknown) : raw);
      });
    });
}

async function storageKeyOf(resourceId: string) {
  return (await prisma.lessonResource.findUniqueOrThrow({ where: { id: resourceId } })).storageKey;
}

beforeAll(async () => {
  PNG = await sharp({
    create: { width: 40, height: 30, channels: 3, background: { r: 10, g: 120, b: 200 } },
  })
    .withMetadata({ exif: { IFD0: { Copyright: 'secret-gps-like-metadata' } } })
    .png()
    .toBuffer();
  for (const [key, email] of Object.entries(emails) as [Who, string][]) {
    users[key] = (
      await createTestUser(prisma, { email, role: key === 'admin' ? 'ADMIN' : 'STUDENT' })
    ).id;
  }
  for (const key of Object.keys(emails) as Who[]) {
    agents[key] = await signedInAgent(app, emails[key]);
  }
  course = await fx.course({ pricePaise: 99_900 });
  lessons.paid = await fx.lesson(course, { type: 'TEXT' });
  lessons.preview = await fx.lesson(course, { type: 'TEXT', isPreview: true });
  lessons.unpublished = await fx.lesson(course, { type: 'TEXT', isPublished: false });
  await fx.enroll(users.enrolled, course.courseId);
  await fx.enroll(users.expired, course.courseId, 'ACTIVE', new Date(Date.now() - 1000));
  await fx.enroll(users.revoked, course.courseId, 'REVOKED');
});

afterAll(async () => {
  for (const id of fx.courseIds) {
    await rm(join(TEST_STORAGE_DIR, 'resources', id), { recursive: true, force: true });
  }
  await fx.cleanup(Object.values(users));
  await deleteTestUsers(prisma, Object.values(emails));
  await disconnectTestPrisma();
});

describe('POST /admin/lessons/:lessonId/resources', () => {
  it('stores a PDF under a generated key with a sanitized display name', async () => {
    const res = await upload(lessons.paid, PDF, '../../etc/Week 1: notes.pdf', 'application/pdf');
    const resource = (expectStatus(res, 201).body as ResourceBody).data;
    expect(resource).toMatchObject({
      lessonId: lessons.paid,
      title: 'Week 1 notes',
      kind: 'PDF',
      filename: 'Week 1 notes.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
      position: 0,
    });
    const key = await storageKeyOf(resource.id);
    expect(key).toMatch(
      new RegExp(`^resources/${course.courseId}/[0-9a-f]{8}-[0-9a-f-]{27}\\.pdf$`),
    );
    expect(existsSync(join(TEST_STORAGE_DIR, key))).toBe(true);
    expect(
      await prisma.auditLog.count({ where: { action: 'resource.create', entityId: resource.id } }),
    ).toBe(1);
    expect(JSON.stringify(res.body)).not.toContain('resources/');
  });

  it('takes an optional title and lists resources in order', async () => {
    const res = await upload(lessons.paid, PDF, 'b.pdf', 'application/pdf', {
      title: '  Slides  ',
    });
    expect((expectStatus(res, 201).body as ResourceBody).data).toMatchObject({
      title: 'Slides',
      position: 1,
    });
    const list = await agents.admin.get(`${API}/admin/lessons/${lessons.paid}/resources`);
    expect(
      (expectStatus(list, 200).body as { data: AdminLessonResource[] }).data.map((r) => r.title),
    ).toEqual(['Week 1 notes', 'Slides']);
  });

  it('re-encodes images (metadata removed) and keeps their type', async () => {
    const resource = await uploaded(lessons.paid, PNG, 'diagram.PNG', 'image/png');
    expect(resource).toMatchObject({
      kind: 'IMAGE',
      mimeType: 'image/png',
      filename: 'diagram.png',
    });
    const stored = await new LocalDiskStorage(TEST_STORAGE_DIR).get(
      await storageKeyOf(resource.id),
    );
    expect(stored?.body.subarray(1, 4).toString()).toBe('PNG');
    expect(stored?.body.includes(Buffer.from('secret-gps-like-metadata'))).toBe(false);
  });

  it.each([
    ['HTML bytes named .pdf (wrong magic bytes)', HTML, 'notes.pdf', 'application/pdf'],
    ['PDF bytes with a spoofed .png extension', PDF, 'notes.png', 'image/png'],
    ['PDF bytes with a .html extension', PDF, 'notes.html', 'application/pdf'],
    ['a declared type that disagrees', PDF, 'notes.pdf', 'image/png'],
  ])('rejects %s with 415 and stores nothing', async (_label, file, filename, type) => {
    const before = await prisma.lessonResource.count({ where: { lessonId: lessons.paid } });
    expectError(await upload(lessons.paid, file, filename, type), 415, 'UNSUPPORTED_MEDIA_TYPE');
    expect(await prisma.lessonResource.count({ where: { lessonId: lessons.paid } })).toBe(before);
  });

  it('rejects PNG bytes named .pdf (spoofed image)', async () => {
    expectError(
      await upload(lessons.paid, PNG, 'notes.pdf', 'application/pdf'),
      415,
      'UNSUPPORTED_MEDIA_TYPE',
    );
  });

  it('rejects files over the configured size limit with 413', async () => {
    const small = buildTestAppWithDeps({ env: { RESOURCE_MAX_MB: '1' } }).app;
    const admin = await signedInAgent(small, emails.admin);
    const big = Buffer.concat([PDF, Buffer.alloc(1024 * 1024 + 1, 0x20)]);
    const token = await fetchCsrfToken(admin);
    const res = await admin
      .post(`${API}/admin/lessons/${lessons.paid}/resources`)
      .set('X-CSRF-Token', token)
      .attach('file', big, { filename: 'big.pdf', contentType: 'application/pdf' });
    expectError(res, 413, 'PAYLOAD_TOO_LARGE');
  });

  it('rejects images over 5 MB with 413, while PDFs may use the larger limit', async () => {
    const lesson = await fx.lesson(course, { type: 'TEXT' });
    // PNG magic bytes are enough: the size is checked before the image is decoded.
    const bigImage = Buffer.concat([PNG.subarray(0, 8), Buffer.alloc(RESOURCE_IMAGE_MAX_BYTES)]);
    const res = await upload(lesson, bigImage, 'big.png', 'image/png');
    expectError(res, 413, 'PAYLOAD_TOO_LARGE');
    expect(res.body.error.message).toBe('Images can be at most 5 MB.');
    expect(await prisma.lessonResource.count({ where: { lessonId: lesson } })).toBe(0);

    const bigPdf = Buffer.concat([PDF, Buffer.alloc(RESOURCE_IMAGE_MAX_BYTES, 0x20)]);
    expect(await uploaded(lesson, bigPdf, 'big.pdf', 'application/pdf')).toMatchObject({
      kind: 'PDF',
      sizeBytes: bigPdf.length,
    });
  });

  it('rejects a missing file, unknown fields, unknown lessons and students', async () => {
    const token = await fetchCsrfToken(agents.admin);
    expectError(
      await agents.admin
        .post(`${API}/admin/lessons/${lessons.paid}/resources`)
        .set('X-CSRF-Token', token)
        .field('title', 'x'),
      400,
      'VALIDATION_ERROR',
    );
    const extra = await fetchCsrfToken(agents.admin);
    expectError(
      await agents.admin
        .post(`${API}/admin/lessons/${lessons.paid}/resources`)
        .set('X-CSRF-Token', extra)
        .field('storageKey', '../../x')
        .attach('file', PDF, { filename: 'a.pdf', contentType: 'application/pdf' }),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await upload('0190a0b0-0000-7000-8000-000000000000', PDF, 'a.pdf', 'application/pdf'),
      404,
      'NOT_FOUND',
    );
    expectError(
      await upload(lessons.paid, PDF, 'a.pdf', 'application/pdf', { agent: agents.enrolled }),
      403,
      'FORBIDDEN',
    );
  });
});

describe('GET /learn/resources/:resourceId/download', () => {
  let paid: AdminLessonResource;
  let preview: AdminLessonResource;
  let hidden: AdminLessonResource;

  beforeAll(async () => {
    paid = await uploaded(lessons.paid, PDF, 'Handout.pdf', 'application/pdf');
    preview = await uploaded(lessons.preview, PDF, 'Free sample.pdf', 'application/pdf');
    hidden = await uploaded(lessons.unpublished, PDF, 'Draft.pdf', 'application/pdf');
  });

  function expectFile(res: request.Response, filename: string) {
    expectStatus(res, 200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    expect(Buffer.compare(res.body as Buffer, PDF)).toBe(0);
  }

  it('streams the file to an enrolled student as an attachment', async () => {
    expectFile(await download(agents.enrolled, paid.id), 'Handout.pdf');
  });

  it('refuses anonymous, non-enrolled, expired and revoked students', async () => {
    expectError(await download(newAgent(app), paid.id), 401, 'UNAUTHENTICATED');
    expectError(await download(agents.stranger, paid.id), 403, 'ENROLLMENT_REQUIRED');
    expectError(await download(agents.expired, paid.id), 403, 'ENROLLMENT_EXPIRED');
    expectError(await download(agents.revoked, paid.id), 403, 'ENROLLMENT_REVOKED');
  });

  it('serves preview-lesson files to anyone', async () => {
    expectFile(await download(newAgent(app), preview.id), 'Free sample.pdf');
  });

  it('hides files of unpublished lessons and unknown ids, even from enrolled students', async () => {
    expectError(await download(agents.enrolled, hidden.id), 404, 'NOT_FOUND');
    expectError(
      await download(agents.enrolled, '0190a0b0-0000-7000-8000-000000000000'),
      404,
      'NOT_FOUND',
    );
    expectError(await download(agents.enrolled, 'not-a-uuid'), 404, 'NOT_FOUND');
  });

  it('lists resources on the lesson without storage keys', async () => {
    const res = await agents.enrolled.get(`${API}/learn/lessons/${lessons.paid}`);
    const data = (expectStatus(res, 200).body as { data: LearnLesson }).data;
    expect(data.resources.map((r) => r.id)).toContain(paid.id);
    expect(JSON.stringify(data)).not.toContain('resources/');
  });

  it('keeps Content-Disposition safe for hostile file names', async () => {
    const resource = await uploaded(
      lessons.paid,
      PDF,
      'résumé "final"; x=1 ‮fdp.exe ✓.pdf',
      'application/pdf',
    );
    expect(resource.filename).toBe('résumé final ; x=1 fdp.exe ✓.pdf');
    const res = await download(agents.enrolled, resource.id);
    expectStatus(res, 200);
    const header = String(res.headers['content-disposition']);
    expect(header).toMatch(/^[\x20-\x7e]+$/);
    expect(header).toBe(
      `attachment; filename="resume final _ x=1 fdp.exe _.pdf"; filename*=UTF-8''${encodeURIComponent(resource.filename)}`,
    );
  });

  it('redirects to a short-lived signed URL when the storage can sign', async () => {
    const signed: { key: string; options: SignedDownloadOptions }[] = [];
    class SigningStorage extends LocalDiskStorage {
      override signedDownloadUrl(key: string, options: SignedDownloadOptions) {
        signed.push({ key, options });
        return Promise.resolve(`https://files.example/${key}?sig=abc`);
      }
    }
    const env = parseEnv(TEST_ENV_SOURCE);
    const signingApp = createApp({
      env,
      logger: createLogger(env),
      prisma,
      emailProvider: new MemoryEmailProvider(),
      storage: new SigningStorage(TEST_STORAGE_DIR),
      videoProvider: new MockVideoProvider(),
      paymentGateway: new MockPaymentGateway(),
      checkDatabase: () => Promise.resolve(),
    });
    const agent = await signedInAgent(signingApp, emails.enrolled);
    const res = await agent.get(`${API}/learn/resources/${paid.id}/download`).redirects(0);
    expectStatus(res, 302);
    const key = await storageKeyOf(paid.id);
    expect(res.headers.location).toBe(`https://files.example/${key}?sig=abc`);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(signed).toEqual([
      {
        key,
        options: {
          contentDisposition: `attachment; filename="Handout.pdf"; filename*=UTF-8''Handout.pdf`,
          contentType: 'application/pdf',
          expiresInSeconds: 300,
        },
      },
    ]);
    // Authorization still runs first.
    const stranger = await signedInAgent(signingApp, emails.stranger);
    expectError(
      await stranger.get(`${API}/learn/resources/${paid.id}/download`).redirects(0),
      403,
      'ENROLLMENT_REQUIRED',
    );
  });
});

describe('DELETE /admin/resources/:resourceId', () => {
  it('deletes the row and the file, keeps positions contiguous, and is audit-logged', async () => {
    const lesson = await fx.lesson(course, { type: 'TEXT' });
    const first = await uploaded(lesson, PDF, 'one.pdf', 'application/pdf');
    const second = await uploaded(lesson, PDF, 'two.pdf', 'application/pdf');
    const key = await storageKeyOf(first.id);
    expectStatus(await call(agents.admin, 'delete', `/admin/resources/${first.id}`), 204);
    expect(existsSync(join(TEST_STORAGE_DIR, key))).toBe(false);
    expect(await prisma.lessonResource.findUnique({ where: { id: second.id } })).toMatchObject({
      position: 0,
    });
    expect(
      await prisma.auditLog.count({ where: { action: 'resource.delete', entityId: first.id } }),
    ).toBe(1);
    expectError(
      await call(agents.admin, 'delete', `/admin/resources/${first.id}`),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call(agents.enrolled, 'delete', `/admin/resources/${second.id}`),
      403,
      'FORBIDDEN',
    );
  });
});
