import express, { Router, type Request } from 'express';
import type { Logger } from 'pino';
import {
  adminVideoListQuerySchema,
  createVideoUploadRequestSchema,
  createYoutubeVideoRequestSchema,
  updateVideoRequestSchema,
  type AdminVideo,
  type PlaybackResponse,
  type VideoUploadResponse,
} from '@avp/shared';
import { authOf } from '../../middleware/auth-guards.js';
import { sendError, requestIdOf } from '../../middleware/error-handler.js';
import { playbackLimiter, type RateLimitConfig } from '../../middleware/rate-limit.js';
import { WebhookSignatureError, type VideoProvider } from '../../providers/video/index.js';
import { requestMeta } from '../../utils/request-meta.js';
import { paramId } from '../courses/course-helpers.js';
import type { PlaybackService } from './playback.service.js';
import type { VideoService } from './videos.service.js';

// docs/API.md §5 (playback), §7 (webhooks) and §8 "Videos".

const assetId = (req: Request) => paramId(req, 'assetId', 'Video');
const lessonId = (req: Request) => paramId(req, 'lessonId', 'Lesson');

/** /admin/videos — under the admin router, whose role guard has already run. */
export function createAdminVideosRouter(
  videoService: VideoService,
  playbackService: PlaybackService,
): Router {
  const router = Router();
  const videoBody = (data: AdminVideo): { data: AdminVideo } => ({ data });

  router.get('/', async (req, res) => {
    const query = adminVideoListQuerySchema.parse(req.query);
    res.json(await videoService.list(query));
  });

  router.post('/uploads', async (req, res) => {
    const input = createVideoUploadRequestSchema.parse(req.body);
    const body: { data: VideoUploadResponse } = {
      data: await videoService.createUpload(authOf(req), input, requestMeta(req)),
    };
    res.status(201).json(body);
  });

  router.post('/youtube', async (req, res) => {
    const input = createYoutubeVideoRequestSchema.parse(req.body);
    res
      .status(201)
      .json(videoBody(await videoService.createYoutube(authOf(req), input, requestMeta(req))));
  });

  router.get('/:assetId', async (req, res) => {
    res.json(videoBody(await videoService.get(assetId(req))));
  });

  router.patch('/:assetId', async (req, res) => {
    const id = assetId(req);
    const input = updateVideoRequestSchema.parse(req.body);
    res.json(videoBody(await videoService.update(authOf(req), id, input, requestMeta(req))));
  });

  router.post('/:assetId/refresh', async (req, res) => {
    res.json(videoBody(await videoService.refresh(assetId(req))));
  });

  router.post('/:assetId/preview-playback', async (req, res) => {
    const body: { data: PlaybackResponse } = {
      data: await playbackService.adminVideoPreview(authOf(req), assetId(req), requestMeta(req)),
    };
    res.json(body);
  });

  router.delete('/:assetId', async (req, res) => {
    await videoService.remove(authOf(req), assetId(req), requestMeta(req));
    res.status(204).end();
  });

  return router;
}

/** /admin/lessons/:lessonId/preview-playback (mounted next to the curriculum lesson routes). */
export function createAdminLessonPreviewRouter(playbackService: PlaybackService): Router {
  const router = Router();
  router.post('/:lessonId/preview-playback', async (req, res) => {
    const body: { data: PlaybackResponse } = {
      data: await playbackService.adminLessonPreview(authOf(req), lessonId(req), requestMeta(req)),
    };
    res.json(body);
  });
  return router;
}

/** /learn — video playback (the other learning routes are in modules/learning). */
export function createLearnRouter(
  playbackService: PlaybackService,
  rateLimit: RateLimitConfig,
): Router {
  const router = Router();

  // `optional` access: preview lessons play without a session (ARCHITECTURE.md §5.3).
  router.post('/lessons/:lessonId/playback', playbackLimiter(rateLimit), async (req, res) => {
    const body: { data: PlaybackResponse } = {
      data: await playbackService.lessonPlayback(
        { auth: req.auth ?? null, sessionRejected: req.sessionRejected === true },
        lessonId(req),
      ),
    };
    res.json(body);
  });

  return router;
}

/** Largest notification body accepted (Stream sends a few KB of video metadata). */
const WEBHOOK_BODY_LIMIT = '256kb';

/**
 * /webhooks — mounted before the JSON parser, session loader and CSRF check: the raw body is
 * needed byte-for-byte for the signature, which replaces both.
 */
export function createWebhooksRouter(
  provider: VideoProvider,
  videoService: VideoService,
  logger: Logger,
): Router {
  const router = Router();

  router.post(
    '/cloudflare-stream',
    express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT }),
    async (req, res) => {
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      let event;
      try {
        event = provider.verifyWebhook(rawBody, req.get('webhook-signature'), new Date());
      } catch (err) {
        if (!(err instanceof WebhookSignatureError)) throw err;
        logger.warn({ reason: err.message }, 'webhook.signature_invalid');
        sendError(res, requestIdOf(req), 400, 'VALIDATION_ERROR', 'Invalid webhook signature.');
        return;
      }
      const outcome = await videoService.handleWebhook(event);
      logger.info({ outcome, state: event.state }, 'Stream webhook handled');
      res.json({ data: { received: true } });
    },
  );

  return router;
}
