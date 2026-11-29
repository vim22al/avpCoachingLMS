import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AdminLesson,
  AdminVideo,
  AdminVideoListResponse,
  PlaybackResponse,
  VideoUploadResponse,
} from '@avp/shared';
import { MOCK_STREAM_WEBHOOK_SECRET } from '../src/providers/video/mock-video-provider.js';
import { signStreamWebhook, verifyStreamWebhook } from '../src/providers/video/stream-webhook.js';
import {
  API,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  signedInAgent,
  type Agent,
} from './helpers/auth.js';
import { call, deleteTestCourses } from './helpers/courses.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

const { app, prisma, video } = buildTestAppWithDeps();
const emailFor = emailFactory('videos');
const adminEmail = emailFor('admin');
const courseIds: string[] = [];
// Every title carries this marker, so `?q=` isolates this file's videos in lms_test.
const marker = `vid${randomUUID().slice(0, 8)}`;
let admin: Agent;
let adminId: string;

/** A YouTube-shaped id unique to this run (the library refuses duplicates). */
const youtubeId = () => randomBytes(8).toString('base64url').slice(0, 11);

async function addYoutube(body: object = {}): Promise<AdminVideo> {
  const res = await call(admin, 'post', '/admin/videos/youtube', {
    title: `YouTube ${marker}`,
    urlOrId: `https://youtu.be/${youtubeId()}`,
    ...body,
  });
  return (expectStatus(res, 201).body as { data: AdminVideo }).data;
}

async function addUpload(title = `Upload ${marker}`): Promise<VideoUploadResponse> {
  const res = await call(admin, 'post', '/admin/videos/uploads', {
    title,
    uploadLengthBytes: 50_000_000,
  });
  return (expectStatus(res, 201).body as { data: VideoUploadResponse }).data;
}

async function providerIdOf(assetId: string): Promise<string> {
  const row = await prisma.videoAsset.findUniqueOrThrow({ where: { id: assetId } });
  return row.providerVideoId;
}

function sendWebhook(body: object, options: { secret?: string; time?: number } = {}) {
  const raw = Buffer.from(JSON.stringify(body));
  const time = options.time ?? Math.floor(Date.now() / 1000);
  return request(app)
    .post(`${API}/webhooks/cloudflare-stream`)
    .set('Content-Type', 'application/json')
    .set(
      'Webhook-Signature',
      signStreamWebhook(options.secret ?? MOCK_STREAM_WEBHOOK_SECRET, time, raw),
    )
    .send(raw.toString('utf8'));
}

beforeAll(async () => {
  const user = await createTestUser(prisma, { email: adminEmail, role: 'ADMIN' });
  adminId = user.id;
  admin = await signedInAgent(app, adminEmail);
});

afterAll(async () => {
  await deleteTestCourses(prisma, courseIds);
  await prisma.videoAsset.deleteMany({ where: { createdById: adminId } });
  await deleteTestUsers(prisma, [adminEmail]);
  await disconnectTestPrisma();
});

describe('YouTube videos', () => {
  it('stores only the id, as a ready video', async () => {
    const id = youtubeId();
    const res = await call(admin, 'post', '/admin/videos/youtube', {
      title: `Intro ${marker}`,
      urlOrId: `https://www.youtube.com/watch?v=${id}&t=30s`,
      durationSeconds: 95,
    });
    const created = (expectStatus(res, 201).body as { data: AdminVideo }).data;
    expect(created).toMatchObject({
      provider: 'YOUTUBE',
      status: 'READY',
      youtubeVideoId: id,
      durationSeconds: 95,
      lessonCount: 0,
    });
    expect(await providerIdOf(created.id)).toBe(id);
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'video.youtube_create', entityId: created.id },
    });
    expect(audit?.actorUserId).toBe(adminId);
  });

  it.each([
    'javascript:alert(1)',
    'https://evil.example/watch?v=dQw4w9WgXcQ',
    'dQw4w9WgXc',
    'dQw4w9WgXcQQ',
  ])('rejects %s with INVALID_YOUTUBE_ID', async (urlOrId) => {
    const res = await call(admin, 'post', '/admin/videos/youtube', { title: 'Bad', urlOrId });
    expectStatus(res, 400);
    expect(res.body.error.code).toBe('INVALID_YOUTUBE_ID');
  });

  it('refuses the same YouTube video twice', async () => {
    const id = youtubeId();
    await addYoutube({ urlOrId: id });
    const res = await call(admin, 'post', '/admin/videos/youtube', {
      title: 'Again',
      urlOrId: `https://youtu.be/${id}`,
    });
    expectStatus(res, 409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('lets the admin set the length of YouTube videos only', async () => {
    const yt = await addYoutube();
    const res = await call(admin, 'patch', `/admin/videos/${yt.id}`, {
      title: `Renamed ${marker}`,
      durationSeconds: 300,
    });
    expect((expectStatus(res, 200).body as { data: AdminVideo }).data).toMatchObject({
      title: `Renamed ${marker}`,
      durationSeconds: 300,
    });

    const upload = await addUpload();
    const refused = await call(admin, 'patch', `/admin/videos/${upload.video.id}`, {
      durationSeconds: 300,
    });
    expectStatus(refused, 400);
  });
});

describe('uploads and status', () => {
  it('reserves an upload link without exposing the provider id', async () => {
    const before = Date.now();
    const upload = await addUpload();
    expect(upload.protocol).toBe('mock');
    expect(upload.video).toMatchObject({
      provider: 'CLOUDFLARE_STREAM',
      status: 'PENDING_UPLOAD',
      youtubeVideoId: null,
    });
    const expiresAt = new Date(upload.expiresAt).getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(before + 29 * 60_000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 30 * 60_000);
    const providerId = await providerIdOf(upload.video.id);
    expect(JSON.stringify(upload.video)).not.toContain(providerId);
  });

  it('validates the upload request', async () => {
    for (const body of [
      { title: '', uploadLengthBytes: 10 },
      { title: 'x', uploadLengthBytes: 0 },
      { title: 'x', uploadLengthBytes: 31 * 1024 ** 3 },
      { title: 'x', uploadLengthBytes: 10, maxDurationSeconds: 7 * 3600 },
      { title: 'x', uploadLengthBytes: 10, requireSignedUrls: false },
    ]) {
      expectStatus(await call(admin, 'post', '/admin/videos/uploads', body), 400);
    }
  });

  it('follows the provider through processing to ready', async () => {
    const upload = await addUpload();
    const providerId = await providerIdOf(upload.video.id);

    video.setState(providerId, { status: 'PROCESSING', durationSeconds: null });
    let res = await call(admin, 'post', `/admin/videos/${upload.video.id}/refresh`);
    expect((expectStatus(res, 200).body as { data: AdminVideo }).data.status).toBe('PROCESSING');

    video.setState(providerId, { status: 'READY', durationSeconds: 754 });
    res = await call(admin, 'post', `/admin/videos/${upload.video.id}/refresh`);
    const ready = (expectStatus(res, 200).body as { data: AdminVideo }).data;
    expect(ready).toMatchObject({ status: 'READY', durationSeconds: 754 });
    expect(ready.readyAt).not.toBeNull();

    // A READY video never falls back to processing.
    video.setState(providerId, { status: 'PROCESSING' });
    res = await call(admin, 'post', `/admin/videos/${upload.video.id}/refresh`);
    expect((expectStatus(res, 200).body as { data: AdminVideo }).data.status).toBe('READY');
  });

  it('keeps READY when a slower sync of the same video answers "processing"', async () => {
    const upload = await addUpload();
    const providerId = await providerIdOf(upload.video.id);
    video.setState(providerId, { status: 'PROCESSING', durationSeconds: null });
    expectStatus(await call(admin, 'post', `/admin/videos/${upload.video.id}/refresh`), 200);

    // While this sync waits for Cloudflare, the webhook stores READY; the answer this sync then
    // gets is the older "still processing".
    const getVideoState = video.getVideoState.bind(video);
    video.getVideoState = async (id) => {
      const stale = await getVideoState(id);
      await prisma.videoAsset.update({
        where: { id: upload.video.id },
        data: { status: 'READY', readyAt: new Date(), durationSeconds: 754 },
      });
      return stale;
    };
    try {
      const res = await call(admin, 'post', `/admin/videos/${upload.video.id}/refresh`);
      expect((expectStatus(res, 200).body as { data: AdminVideo }).data.status).toBe('READY');
    } finally {
      video.getVideoState = getVideoState;
    }
  });

  it('marks an upload whose link expired without a file as failed', async () => {
    const upload = await addUpload();
    const providerId = await providerIdOf(upload.video.id);
    await prisma.videoAsset.update({
      where: { id: upload.video.id },
      data: { uploadExpiresAt: new Date(Date.now() - 60_000) },
    });
    video.setState(providerId, { status: 'PENDING_UPLOAD' });
    const res = await call(admin, 'post', `/admin/videos/${upload.video.id}/refresh`);
    expect((expectStatus(res, 200).body as { data: AdminVideo }).data).toMatchObject({
      status: 'ERROR',
      errorReason: 'No file arrived before the upload link expired',
    });
  });

  it('answers 502 PROVIDER_ERROR when the provider is down, and changes nothing', async () => {
    video.failing = true;
    try {
      const res = await call(admin, 'post', '/admin/videos/uploads', {
        title: `Down ${marker}`,
        uploadLengthBytes: 10,
      });
      expectStatus(res, 502);
      expect(res.body.error.code).toBe('PROVIDER_ERROR');
      expect(await prisma.videoAsset.count({ where: { title: `Down ${marker}` } })).toBe(0);
    } finally {
      video.failing = false;
    }
  });

  it('lists and filters the library', async () => {
    const yt = await addYoutube({ title: `Filter ${marker}` });
    const res = await call(admin, 'get', `/admin/videos?q=Filter%20${marker}&provider=YOUTUBE`);
    const list = expectStatus(res, 200).body as AdminVideoListResponse;
    expect(list.data.map((item) => item.id)).toEqual([yt.id]);
    expect(list.meta.total).toBe(1);
    expectStatus(await call(admin, 'get', '/admin/videos?status=NOPE'), 400);
    expectStatus(await call(admin, 'get', `/admin/videos/${randomUUID()}`), 404);
  });
});

describe('deleting videos', () => {
  async function lessonUsing(assetId: string): Promise<string> {
    const course = await prisma.course.create({
      data: {
        slug: `videos-${randomUUID().slice(0, 12)}`,
        title: 'Videos course',
        shortDescription: 'x',
        descriptionHtml: '',
        learningOutcomes: [],
        requirements: [],
        targetAudience: [],
        faqs: [],
      },
    });
    courseIds.push(course.id);
    const section = await prisma.courseSection.create({
      data: { courseId: course.id, title: 'S', position: 0 },
    });
    const lessonRes = await call(admin, 'post', `/admin/sections/${section.id}/lessons`, {
      title: 'Uses the video',
      type: 'VIDEO',
    });
    const lesson = (expectStatus(lessonRes, 201).body as { data: AdminLesson }).data;
    const res = await call(admin, 'patch', `/admin/lessons/${lesson.id}`, {
      videoAssetId: assetId,
    });
    expectStatus(res, 200);
    return lesson.id;
  }

  it('refuses while a lesson uses the video, then deletes it here and at the provider', async () => {
    const upload = await addUpload();
    const providerId = await providerIdOf(upload.video.id);
    const lessonId = await lessonUsing(upload.video.id);

    const refused = await call(admin, 'delete', `/admin/videos/${upload.video.id}`);
    expectStatus(refused, 409);
    expect(refused.body.error.code).toBe('ILLEGAL_STATE');
    expect(refused.body.error.details).toEqual([{ path: 'lessons', message: 'Uses the video' }]);
    const listed = await call(admin, 'get', `/admin/videos/${upload.video.id}`);
    expect((listed.body as { data: AdminVideo }).data.lessonCount).toBe(1);

    expectStatus(
      await call(admin, 'patch', `/admin/lessons/${lessonId}`, { videoAssetId: null }),
      200,
    );
    expectStatus(await call(admin, 'delete', `/admin/videos/${upload.video.id}`), 204);
    expect(await prisma.videoAsset.findUnique({ where: { id: upload.video.id } })).toBeNull();
    expect(video.deleted).toContain(providerId);
  });

  it('keeps the video when the provider cannot delete it', async () => {
    const upload = await addUpload();
    video.failing = true;
    try {
      expectStatus(await call(admin, 'delete', `/admin/videos/${upload.video.id}`), 502);
    } finally {
      video.failing = false;
    }
    expect(await prisma.videoAsset.findUnique({ where: { id: upload.video.id } })).not.toBeNull();
  });

  it('deletes YouTube videos without calling the provider', async () => {
    const yt = await addYoutube();
    const deletedBefore = video.deleted.length;
    expectStatus(await call(admin, 'delete', `/admin/videos/${yt.id}`), 204);
    expect(video.deleted.length).toBe(deletedBefore);
  });
});

describe('admin preview', () => {
  it('returns playback for a ready video and audit-logs it', async () => {
    const yt = await addYoutube();
    const res = await call(admin, 'post', `/admin/videos/${yt.id}/preview-playback`);
    const body = (expectStatus(res, 200).body as { data: PlaybackResponse }).data;
    expect(body).toMatchObject({
      provider: 'youtube',
      videoId: yt.youtubeVideoId,
      embedUrl: `https://www.youtube-nocookie.com/embed/${yt.youtubeVideoId}`,
      resumePositionSeconds: 0,
    });
    expect(
      await prisma.auditLog.count({ where: { action: 'video.preview_playback', entityId: yt.id } }),
    ).toBe(1);
  });

  it('refuses a video that is not ready', async () => {
    const upload = await addUpload();
    const res = await call(admin, 'post', `/admin/videos/${upload.video.id}/preview-playback`);
    expectStatus(res, 409);
    expect(res.body.error.code).toBe('VIDEO_NOT_READY');
  });
});

describe('Cloudflare Stream webhook', () => {
  it('updates the video after re-checking it with the provider', async () => {
    const upload = await addUpload();
    const uid = await providerIdOf(upload.video.id);
    video.setState(uid, { status: 'READY', durationSeconds: 61 });

    // The payload claims an error; the provider's answer (READY) is what counts.
    const res = await sendWebhook({ uid, readyToStream: false, status: { state: 'error' } });
    expectStatus(res, 200);
    const row = await prisma.videoAsset.findUniqueOrThrow({ where: { id: upload.video.id } });
    expect(row.status).toBe('READY');
    expect(row.durationSeconds).toBe(61);
  });

  it('processes a repeated delivery once', async () => {
    const upload = await addUpload();
    const uid = await providerIdOf(upload.video.id);
    const time = Math.floor(Date.now() / 1000);
    const body = { uid, status: { state: 'ready' } };
    expectStatus(await sendWebhook(body, { time }), 200);
    expectStatus(await sendWebhook(body, { time }), 200);
    const events = await prisma.webhookEvent.findMany({
      where: { provider: 'CLOUDFLARE_STREAM', payload: { path: '$.uid', equals: uid } },
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ status: 'PROCESSED', attempts: 1 });
  });

  it('processes again a notification whose first delivery never finished', async () => {
    const upload = await addUpload();
    const uid = await providerIdOf(upload.video.id);
    video.setState(uid, { status: 'READY', durationSeconds: 42 });
    const time = Math.floor(Date.now() / 1000);
    const body = { uid, status: { state: 'ready' } };
    // The key the server derives for this delivery, left RECEIVED as if a run stopped mid-way.
    const raw = Buffer.from(JSON.stringify(body));
    const { eventKey } = verifyStreamWebhook(
      MOCK_STREAM_WEBHOOK_SECRET,
      raw,
      signStreamWebhook(MOCK_STREAM_WEBHOOK_SECRET, time, raw),
      new Date(),
    );
    await prisma.webhookEvent.create({
      data: {
        provider: 'CLOUDFLARE_STREAM',
        eventId: eventKey,
        eventType: 'video.ready',
        payload: { uid, state: 'ready' },
        receivedAt: new Date(Date.now() - 10 * 60_000),
      },
    });

    expectStatus(await sendWebhook(body, { time }), 200);
    const event = await prisma.webhookEvent.findFirstOrThrow({
      where: { provider: 'CLOUDFLARE_STREAM', eventId: eventKey },
    });
    expect(event).toMatchObject({ status: 'PROCESSED', attempts: 1 });
    const row = await prisma.videoAsset.findUniqueOrThrow({ where: { id: upload.video.id } });
    expect(row.status).toBe('READY');
  });

  it('records notifications for unknown videos as ignored', async () => {
    const uid = randomBytes(16).toString('hex');
    expectStatus(await sendWebhook({ uid, status: { state: 'ready' } }), 200);
    const event = await prisma.webhookEvent.findFirst({
      where: { provider: 'CLOUDFLARE_STREAM', payload: { path: '$.uid', equals: uid } },
    });
    expect(event?.status).toBe('IGNORED');
  });

  it('rejects bad signatures and stale timestamps without touching the video', async () => {
    const upload = await addUpload();
    const uid = await providerIdOf(upload.video.id);
    const body = { uid, status: { state: 'ready' } };

    const forged = await sendWebhook(body, { secret: 'not-the-secret' });
    expectStatus(forged, 400);
    const stale = await sendWebhook(body, { time: Math.floor(Date.now() / 1000) - 3600 });
    expectStatus(stale, 400);
    const unsigned = await request(app)
      .post(`${API}/webhooks/cloudflare-stream`)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(body));
    expectStatus(unsigned, 400);

    const row = await prisma.videoAsset.findUniqueOrThrow({ where: { id: upload.video.id } });
    expect(row.status).toBe('PENDING_UPLOAD');
  });

  it('needs no session or CSRF token', async () => {
    const uid = randomBytes(16).toString('hex');
    // A plain client with no cookies, no Origin and no X-CSRF-Token.
    const res = await sendWebhook({ uid, status: { state: 'ready' } });
    expect(res.status).toBe(200);
  });
});
