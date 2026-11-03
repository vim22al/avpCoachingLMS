import { rm } from 'node:fs/promises';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { THUMBNAIL_MAX_BYTES, type AdminCourseDetail } from '@avp/shared';
import { LocalDiskStorage } from '../src/providers/storage/local-disk-storage.js';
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
import { call, deleteTestCourses } from './helpers/courses.js';
import {
  buildTestAppWithDeps,
  disconnectTestPrisma,
  TEST_STORAGE_DIR,
} from './helpers/test-app.js';

const { app, prisma, storage } = buildTestAppWithDeps();
const emailFor = emailFactory('thumbnail');
const adminEmail = emailFor('admin');
const courseIds: string[] = [];
let admin: Agent;

const PDF_BYTES = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');

function solidImage(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 40, b: 40 } } });
}

async function newCourse(): Promise<string> {
  const res = expectStatus(await call(admin, 'post', '/admin/courses', { title: 'Thumb' }), 201);
  const id = (res.body as { data: AdminCourseDetail }).data.id;
  courseIds.push(id);
  return id;
}

async function upload(
  courseId: string,
  file: Buffer,
  filename: string,
  contentType?: string,
  agent: Agent = admin,
) {
  const token = await fetchCsrfToken(agent);
  return agent
    .post(`${API}/admin/courses/${courseId}/thumbnail`)
    .set('X-CSRF-Token', token)
    .attach('file', file, { filename, ...(contentType ? { contentType } : {}) });
}

/** The storage key behind a thumbnail URL (`/api/v1/media/<key>`). */
function keyOf(url: string): string {
  return url.replace(`${API}/media/`, '');
}

beforeAll(async () => {
  await createTestUser(prisma, { email: adminEmail, role: 'ADMIN' });
  admin = await signedInAgent(app, adminEmail);
});

afterAll(async () => {
  for (const id of courseIds)
    await rm(`${TEST_STORAGE_DIR}/thumbnails/${id}`, { recursive: true, force: true });
  await deleteTestCourses(prisma, courseIds);
  await deleteTestUsers(prisma, [adminEmail]);
  await disconnectTestPrisma();
});

describe('POST /admin/courses/:courseId/thumbnail', () => {
  it('accepts a PNG, re-encodes it to WebP at fixed widths and serves it publicly', async () => {
    const courseId = await newCourse();
    const png = await solidImage(1600, 900).png().toBuffer();
    const res = expectStatus(await upload(courseId, png, 'cover.png', 'image/png'), 200);
    const course = res.body.data as AdminCourseDetail;

    const base = `${API}/media/thumbnails/${courseId}/`;
    expect(course.thumbnailUrl).toMatch(new RegExp(`^${base}[0-9a-f-]{36}-640\\.webp$`));
    const srcSet = course.thumbnailSrcSet!.split(', ');
    expect(srcSet).toHaveLength(3);
    expect(srcSet.map((entry) => entry.split(' ')[1])).toEqual(['320w', '640w', '1280w']);

    for (const [index, width] of [320, 640, 1280].entries()) {
      const url = srcSet[index]!.split(' ')[0]!;
      const media = await request(app)
        .get(url)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (chunk: Buffer) => chunks.push(chunk));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(media.status).toBe(200);
      expect(media.headers['content-type']).toBe('image/webp');
      expect(media.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      expect(media.headers['x-content-type-options']).toBe('nosniff');
      const meta = await sharp(media.body as Buffer).metadata();
      expect(meta).toMatchObject({ format: 'webp', width });
    }

    const stored = await prisma.course.findUniqueOrThrow({ where: { id: courseId } });
    expect(stored.thumbnailKey).toMatch(/^thumbnails\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
    expect(
      await prisma.auditLog.count({
        where: { action: 'course.thumbnail_update', entityId: courseId },
      }),
    ).toBe(1);
  });

  it('accepts a JPEG, strips its metadata, and removes the previous files on replace', async () => {
    const courseId = await newCourse();
    const first = expectStatus(
      await upload(courseId, await solidImage(400, 300).png().toBuffer(), 'a.png'),
      200,
    ).body.data as AdminCourseDetail;
    const oldKey = keyOf(first.thumbnailUrl!);

    const jpeg = await solidImage(800, 600)
      .jpeg()
      .withMetadata({ exif: { IFD0: { Copyright: 'secret-owner-gps' } } })
      .toBuffer();
    expect((await sharp(jpeg).metadata()).exif).toBeDefined();
    const second = expectStatus(await upload(courseId, jpeg, 'photo.JPG', 'image/jpeg'), 200).body
      .data as AdminCourseDetail;
    const newKey = keyOf(second.thumbnailUrl!);
    expect(newKey).not.toBe(oldKey);

    const object = await storage.get(newKey);
    expect(object).not.toBeNull();
    const meta = await sharp(object!.body).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.exif).toBeUndefined();
    expect(object!.body.includes(Buffer.from('secret-owner-gps'))).toBe(false);
    // Smaller than the requested width → never enlarged.
    expect(meta.width).toBe(640);
    expect(
      (await sharp((await storage.get(newKey.replace('-640.', '-1280.')))!.body).metadata()).width,
    ).toBe(800);

    expect(await storage.get(oldKey)).toBeNull();
    expect((await request(app).get(first.thumbnailUrl!)).status).toBe(404);
  });

  it('rejects PDF bytes named .png, mismatched names and types, and non-images', async () => {
    const courseId = await newCourse();
    const png = await solidImage(100, 100).png().toBuffer();
    const cases: [Buffer, string, string | undefined][] = [
      [PDF_BYTES, 'cover.png', 'image/png'],
      [PDF_BYTES, 'cover.pdf', 'application/pdf'],
      [png, 'cover.jpg', undefined],
      [png, 'cover.png', 'image/jpeg'],
      [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'x.svg', 'image/svg+xml'],
      // Valid magic number, broken image data.
      [Buffer.concat([png.subarray(0, 16), Buffer.alloc(64)]), 'broken.png', 'image/png'],
    ];
    for (const [bytes, name, type] of cases) {
      const res = await upload(courseId, bytes, name, type);
      expect({ name, type, status: res.status }).toEqual({ name, type, status: 415 });
      expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    }
    const stored = await prisma.course.findUniqueOrThrow({ where: { id: courseId } });
    expect(stored.thumbnailKey).toBeNull();
  });

  it('rejects files over 5 MB with 413', async () => {
    const courseId = await newCourse();
    const png = await solidImage(10, 10).png().toBuffer();
    const big = Buffer.concat([png, Buffer.alloc(THUMBNAIL_MAX_BYTES + 1 - png.length)]);
    const res = await upload(courseId, big, 'big.png', 'image/png');
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('ignores path-traversal file names (keys are generated)', async () => {
    const courseId = await newCourse();
    const png = await solidImage(50, 50).png().toBuffer();
    for (const name of ['../../../../evil.png', '..\\..\\evil.png', '/etc/passwd.png']) {
      const res = expectStatus(await upload(courseId, png, name, 'image/png'), 200);
      const url = (res.body.data as AdminCourseDetail).thumbnailUrl!;
      expect(url).not.toContain('evil');
      expect(url).not.toContain('..');
      expect(keyOf(url)).toMatch(new RegExp(`^thumbnails/${courseId}/[0-9a-f-]{36}-640\\.webp$`));
    }
  });

  it('requires a file, a known course, CSRF and the admin role', async () => {
    const courseId = await newCourse();
    const png = await solidImage(20, 20).png().toBuffer();
    let res = await call(admin, 'post', `/admin/courses/${courseId}/thumbnail`, {});
    expect(res.status).toBe(400);
    res = await upload('0190a0b0-0000-7000-8000-000000000000', png, 'a.png');
    expect(res.status).toBe(404);
    res = await admin
      .post(`${API}/admin/courses/${courseId}/thumbnail`)
      .attach('file', png, 'a.png');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
    res = await upload(courseId, png, 'a.png', 'image/png', newAgent(app));
    expect(res.status).toBe(401);
  });

  it('removes a thumbnail', async () => {
    const courseId = await newCourse();
    const course = expectStatus(
      await upload(courseId, await solidImage(40, 40).png().toBuffer(), 'a.png'),
      200,
    ).body.data as AdminCourseDetail;
    const res = expectStatus(
      await call(admin, 'delete', `/admin/courses/${courseId}/thumbnail`),
      200,
    );
    expect(res.body.data).toMatchObject({ thumbnailUrl: null, thumbnailSrcSet: null });
    expect(await storage.get(keyOf(course.thumbnailUrl!))).toBeNull();
  });
});

describe('GET /media/*', () => {
  it('serves only generated thumbnail keys', async () => {
    const other = new LocalDiskStorage(TEST_STORAGE_DIR);
    await other.put('resources/private-file.pdf', PDF_BYTES);
    try {
      for (const path of [
        '/media/resources/private-file.pdf',
        '/media/thumbnails/../resources/private-file.pdf',
        '/media/thumbnails/%2e%2e/resources/private-file.pdf',
        '/media/..%2f..%2fpackage.json',
        '/media/thumbnails/0190a0b0-0000-7000-8000-000000000000/0190a0b0-0000-7000-8000-000000000000-640.webp',
      ]) {
        const res = await request(app).get(`${API}${path}`);
        expect({ path, status: res.status }).toEqual({ path, status: 404 });
        expect(res.headers['cache-control']).toBe('no-store');
      }
    } finally {
      await other.delete('resources/private-file.pdf');
    }
  });
});

describe('LocalDiskStorage', () => {
  it('rejects keys that are not plain relative paths', async () => {
    for (const key of ['../x', 'a/../../x', '/abs', 'a//b', 'A.png', 'a\\b', '', 'a/./b']) {
      await expect(
        storage.put(key, Buffer.from('x'), { contentType: 'text/plain' }),
      ).rejects.toThrow();
      await expect(storage.get(key)).rejects.toThrow();
    }
  });
});
