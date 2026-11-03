import type { Logger } from 'pino';
import type { PlaybackAccess, PlaybackResponse } from '@avp/shared';
import type { Env } from '../../config/env.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import type { VideoProvider } from '../../providers/video/index.js';
import { AppError } from '../../utils/app-error.js';
import { recordAudit } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { notFound } from '../courses/course-helpers.js';
import {
  assertCanAccessLesson,
  lessonForAccessSelect,
  lessonNotFound,
  type Viewer,
} from '../learning/access.service.js';
import { viaProvider, youtubeEmbedUrl } from './provider-call.js';

export interface PlaybackServiceDeps {
  prisma: PrismaClient;
  provider: VideoProvider;
  logger: Logger;
  env: Pick<Env, 'VIDEO_PLAYBACK_TOKEN_TTL_MINUTES' | 'YOUTUBE_EMBED_PRIVACY_MODE'>;
}

const assetSelect = {
  id: true,
  title: true,
  provider: true,
  providerVideoId: true,
  status: true,
  durationSeconds: true,
} as const satisfies Prisma.VideoAssetSelect;

type PlayableAsset = Prisma.VideoAssetGetPayload<{ select: typeof assetSelect }>;

const lessonSelect = {
  ...lessonForAccessSelect,
  title: true,
  type: true,
  videoAsset: { select: assetSelect },
} as const satisfies Prisma.LessonSelect;

const videoNotReady = (message: string) => new AppError(409, 'VIDEO_NOT_READY', message);

export function createPlaybackService({ prisma, provider, logger, env }: PlaybackServiceDeps) {
  /** Playback for a READY asset: a signed, short-lived token, or the YouTube embed. */
  async function accessFor(asset: PlayableAsset | null): Promise<PlaybackAccess> {
    if (!asset) throw videoNotReady('This lesson has no video yet.');
    if (asset.status !== 'READY') {
      throw videoNotReady(
        asset.status === 'ERROR'
          ? 'This video could not be processed.'
          : 'This video is still being processed. Please try again in a few minutes.',
      );
    }
    if (asset.provider === 'YOUTUBE') {
      return {
        provider: 'youtube',
        videoId: asset.providerVideoId,
        embedUrl: youtubeEmbedUrl(asset.providerVideoId, env.YOUTUBE_EMBED_PRIVACY_MODE),
      };
    }
    const expiresAt = new Date(Date.now() + env.VIDEO_PLAYBACK_TOKEN_TTL_MINUTES * 60_000);
    return viaProvider(logger, 'video.playback', () =>
      provider.createPlaybackAccess(asset.providerVideoId, expiresAt),
    );
  }

  return {
    /** POST /learn/lessons/:lessonId/playback (ARCHITECTURE.md §5.3). */
    async lessonPlayback(viewer: Viewer, lessonId: string): Promise<PlaybackResponse> {
      const lesson = await prisma.lesson.findUnique({
        where: { id: lessonId },
        select: lessonSelect,
      });
      // Access first, so a visitor without access learns nothing about the video's state.
      await assertCanAccessLesson(prisma, viewer, lesson, new Date());
      if (!lesson) throw lessonNotFound();
      if (lesson.type !== 'VIDEO') throw videoNotReady('This lesson has no video.');

      const access = await accessFor(lesson.videoAsset);
      const progress = viewer.auth
        ? await prisma.lessonProgress.findUnique({
            where: { userId_lessonId: { userId: viewer.auth.user.id, lessonId } },
            select: { positionSeconds: true },
          })
        : null;
      return {
        ...access,
        title: lesson.title,
        durationSeconds: lesson.videoAsset?.durationSeconds ?? null,
        resumePositionSeconds: progress?.positionSeconds ?? 0,
      };
    },

    /** Admin preview of any lesson (draft or published, no enrollment); audit-logged. */
    async adminLessonPreview(
      auth: AuthContext,
      lessonId: string,
      meta: RequestMeta,
    ): Promise<PlaybackResponse> {
      const lesson = await prisma.lesson.findUnique({
        where: { id: lessonId },
        select: lessonSelect,
      });
      if (!lesson || lesson.archivedAt !== null) throw lessonNotFound();
      if (lesson.type !== 'VIDEO') throw videoNotReady('This lesson has no video.');
      const access = await accessFor(lesson.videoAsset);
      await recordAudit(prisma, {
        actorUserId: auth.user.id,
        action: 'lesson.preview_playback',
        entityType: 'Lesson',
        entityId: lessonId,
        metadata: { courseId: lesson.courseId, videoAssetId: lesson.videoAsset?.id ?? null },
        meta,
      });
      return {
        ...access,
        title: lesson.title,
        durationSeconds: lesson.videoAsset?.durationSeconds ?? null,
        resumePositionSeconds: 0,
      };
    },

    /** Admin preview of a library video; audit-logged. */
    async adminVideoPreview(
      auth: AuthContext,
      assetId: string,
      meta: RequestMeta,
    ): Promise<PlaybackResponse> {
      const asset = await prisma.videoAsset.findUnique({
        where: { id: assetId },
        select: assetSelect,
      });
      if (!asset) throw notFound('Video');
      const access = await accessFor(asset);
      await recordAudit(prisma, {
        actorUserId: auth.user.id,
        action: 'video.preview_playback',
        entityType: 'VideoAsset',
        entityId: assetId,
        meta,
      });
      return {
        ...access,
        title: asset.title,
        durationSeconds: asset.durationSeconds,
        resumePositionSeconds: 0,
      };
    },
  };
}

export type PlaybackService = ReturnType<typeof createPlaybackService>;
