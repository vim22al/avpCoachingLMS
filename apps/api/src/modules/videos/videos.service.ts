import type { Logger } from 'pino';
import {
  buildPaginationMeta,
  parseYoutubeVideoId,
  type AdminVideo,
  type AdminVideoListQuery,
  type AdminVideoListResponse,
  type CreateVideoUpload,
  type CreateYoutubeVideoRequest,
  type UpdateVideoRequest,
  type VideoUploadResponse,
} from '@avp/shared';
import type { Env } from '../../config/env.js';
import type { Prisma, VideoStatus } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import type {
  ProviderVideoState,
  VerifiedVideoWebhook,
  VideoProvider,
} from '../../providers/video/index.js';
import { AppError } from '../../utils/app-error.js';
import { isRetryableWebhook } from '../../utils/webhook-events.js';
import { recordAudit } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { isUniqueViolation, notFound, validationError } from '../courses/course-helpers.js';
import { viaProvider } from './provider-call.js';
import { adminVideoSelect, toAdminVideo } from './video-projection.js';

export interface VideoServiceDeps {
  prisma: PrismaClient;
  provider: VideoProvider;
  logger: Logger;
  env: Pick<Env, 'VIDEO_UPLOAD_URL_TTL_MINUTES'>;
}

type Tx = Prisma.TransactionClient;

/** Assets whose state can still change at the provider (checked by refresh and the sync job). */
const UNSETTLED: VideoStatus[] = ['PENDING_UPLOAD', 'PROCESSING'];
const SYNC_BATCH_SIZE = 100;
/** Covers the provider's own 15 s request timeout. */
const PROVIDER_TRANSACTION_TIMEOUT_MS = 20_000;

const videoNotFound = () => notFound('Video');

interface AssetForSync {
  id: string;
  provider: 'CLOUDFLARE_STREAM' | 'YOUTUBE';
  providerVideoId: string;
  status: VideoStatus;
  uploadExpiresAt: Date | null;
  readyAt: Date | null;
}

const syncSelect = {
  id: true,
  provider: true,
  providerVideoId: true,
  status: true,
  uploadExpiresAt: true,
  readyAt: true,
} as const satisfies Prisma.VideoAssetSelect;

/**
 * The columns to write for a provider state (empty when nothing changes). A READY video never
 * goes back to uploading/processing; an upload whose link expired without a file becomes ERROR.
 */
export function stateChanges(
  asset: AssetForSync,
  state: ProviderVideoState | null,
  now: Date,
): Prisma.VideoAssetUpdateManyMutationInput {
  if (state === null) {
    if (asset.status === 'ERROR') return {};
    const expired = asset.status === 'PENDING_UPLOAD';
    return {
      status: 'ERROR',
      errorReason: expired
        ? 'No file arrived before the upload link expired'
        : 'The video no longer exists at Cloudflare Stream',
    };
  }
  if (
    state.status === 'PENDING_UPLOAD' &&
    asset.uploadExpiresAt !== null &&
    asset.uploadExpiresAt < now
  ) {
    return asset.status === 'ERROR'
      ? {}
      : { status: 'ERROR', errorReason: 'No file arrived before the upload link expired' };
  }
  if (
    asset.status === 'READY' &&
    (state.status === 'PENDING_UPLOAD' || state.status === 'PROCESSING')
  ) {
    return {};
  }
  const data: Prisma.VideoAssetUpdateManyMutationInput = {
    status: state.status,
    durationSeconds: state.durationSeconds,
    thumbnailUrl: state.thumbnailUrl,
    errorReason: state.status === 'ERROR' ? state.errorReason : null,
  };
  if (state.status === 'READY' && asset.readyAt === null) data.readyAt = now;
  return data;
}

export function createVideoService({ prisma, provider, logger, env }: VideoServiceDeps) {
  async function loadVideo(db: PrismaClient | Tx, id: string): Promise<AdminVideo> {
    const row = await db.videoAsset.findUnique({ where: { id }, select: adminVideoSelect });
    if (!row) throw videoNotFound();
    return toAdminVideo(row);
  }

  /** Asks the provider for the video's state and stores it. YouTube videos are always ready. */
  async function syncAsset(asset: AssetForSync): Promise<void> {
    if (asset.provider !== 'CLOUDFLARE_STREAM') return;
    const state = await viaProvider(logger, 'video.status', () =>
      provider.getVideoState(asset.providerVideoId),
    );
    const data = stateChanges(asset, state, new Date());
    if (Object.keys(data).length === 0) return;
    // Only if the status is still the one this decision was based on: the status job and the
    // webhook can sync the same video at once, and an older provider answer ("in progress")
    // must not overwrite a newer READY.
    const { count } = await prisma.videoAsset.updateMany({
      where: { id: asset.id, status: asset.status },
      data,
    });
    if (count === 0) {
      logger.info({ videoAssetId: asset.id }, 'Video status changed meanwhile; left as is');
      return;
    }
    logger.info(
      { videoAssetId: asset.id, from: asset.status, to: data.status ?? asset.status },
      'Video status updated',
    );
  }

  return {
    async list(query: AdminVideoListQuery): Promise<AdminVideoListResponse> {
      const where: Prisma.VideoAssetWhereInput = {
        ...(query.status ? { status: query.status } : {}),
        ...(query.provider ? { provider: query.provider } : {}),
        ...(query.q ? { title: { contains: query.q } } : {}),
      };
      const [total, rows] = await Promise.all([
        prisma.videoAsset.count({ where }),
        prisma.videoAsset.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select: adminVideoSelect,
        }),
      ]);
      return { data: rows.map(toAdminVideo), meta: buildPaginationMeta(query, total) };
    },

    get(id: string): Promise<AdminVideo> {
      return loadVideo(prisma, id);
    },

    /** Reserves a direct-from-browser upload link; the file itself never passes through us. */
    async createUpload(
      auth: AuthContext,
      input: CreateVideoUpload,
      meta: RequestMeta,
    ): Promise<VideoUploadResponse> {
      const expiresAt = new Date(Date.now() + env.VIDEO_UPLOAD_URL_TTL_MINUTES * 60_000);
      const upload = await viaProvider(logger, 'video.upload', () =>
        provider.createUpload({ ...input, expiresAt }),
      );
      let id: string;
      try {
        id = await runTransaction(prisma, async (tx) => {
          const asset = await tx.videoAsset.create({
            data: {
              provider: 'CLOUDFLARE_STREAM',
              providerVideoId: upload.providerVideoId,
              title: input.title,
              status: 'PENDING_UPLOAD',
              requireSignedUrls: true,
              uploadExpiresAt: expiresAt,
              createdById: auth.user.id,
            },
            select: { id: true },
          });
          await recordAudit(tx, {
            actorUserId: auth.user.id,
            action: 'video.upload_create',
            entityType: 'VideoAsset',
            entityId: asset.id,
            metadata: { title: input.title, bytes: input.uploadLengthBytes },
            meta,
          });
          return asset.id;
        });
      } catch (err) {
        // Do not leave an unused reservation behind at the provider.
        await provider.deleteVideo(upload.providerVideoId).catch((cleanupErr: unknown) => {
          logger.warn({ err: cleanupErr }, 'Could not remove an unused upload at the provider');
        });
        throw err;
      }
      return {
        video: await loadVideo(prisma, id),
        uploadUrl: upload.uploadUrl,
        protocol: upload.protocol,
        expiresAt: expiresAt.toISOString(),
      };
    },

    async createYoutube(
      auth: AuthContext,
      input: CreateYoutubeVideoRequest,
      meta: RequestMeta,
    ): Promise<AdminVideo> {
      const videoId = parseYoutubeVideoId(input.urlOrId);
      if (!videoId) {
        throw new AppError(400, 'INVALID_YOUTUBE_ID', 'This is not a YouTube video link.', [
          { path: 'urlOrId', message: 'Paste a youtube.com or youtu.be video link, or its id' },
        ]);
      }
      try {
        const id = await runTransaction(prisma, async (tx) => {
          const asset = await tx.videoAsset.create({
            data: {
              provider: 'YOUTUBE',
              providerVideoId: videoId,
              title: input.title,
              status: 'READY',
              durationSeconds: input.durationSeconds ?? null,
              requireSignedUrls: false,
              readyAt: new Date(),
              createdById: auth.user.id,
            },
            select: { id: true },
          });
          await recordAudit(tx, {
            actorUserId: auth.user.id,
            action: 'video.youtube_create',
            entityType: 'VideoAsset',
            entityId: asset.id,
            metadata: { title: input.title, youtubeVideoId: videoId },
            meta,
          });
          return asset.id;
        });
        return await loadVideo(prisma, id);
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new AppError(409, 'CONFLICT', 'This YouTube video is already in the library.', [
            { path: 'urlOrId', message: 'This video is already in the library' },
          ]);
        }
        throw err;
      }
    },

    async update(
      auth: AuthContext,
      id: string,
      input: UpdateVideoRequest,
      meta: RequestMeta,
    ): Promise<AdminVideo> {
      return runTransaction(prisma, async (tx) => {
        const asset = await tx.videoAsset.findUnique({ where: { id }, select: { provider: true } });
        if (!asset) throw videoNotFound();
        const data: Prisma.VideoAssetUpdateInput = {};
        if (input.title !== undefined) data.title = input.title;
        if (input.durationSeconds !== undefined) {
          if (asset.provider !== 'YOUTUBE') {
            throw validationError(
              'durationSeconds',
              'The length of uploaded videos comes from Cloudflare Stream',
            );
          }
          data.durationSeconds = input.durationSeconds;
        }
        await tx.videoAsset.update({ where: { id }, data });
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'video.update',
          entityType: 'VideoAsset',
          entityId: id,
          metadata: { fields: Object.keys(input) },
          meta,
        });
        return loadVideo(tx, id);
      });
    },

    /** Pulls the current state from the provider (the admin's "Check status"). */
    async refresh(id: string): Promise<AdminVideo> {
      const asset = await prisma.videoAsset.findUnique({ where: { id }, select: syncSelect });
      if (!asset) throw videoNotFound();
      await syncAsset(asset);
      return loadVideo(prisma, id);
    },

    /**
     * Deletes the video here and at the provider. Refused while live lessons use it, so a
     * published course never silently loses a video; the admin detaches it first.
     */
    async remove(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
      await runTransaction(
        prisma,
        async (tx) => {
          // The row lock makes lesson edits that attach this video (FOR SHARE) wait for us.
          const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM video_assets WHERE id = ${id} FOR UPDATE`;
          if (locked.length === 0) throw videoNotFound();
          const asset = await tx.videoAsset.findUniqueOrThrow({
            where: { id },
            select: { provider: true, providerVideoId: true, title: true },
          });
          const lessons = await tx.lesson.findMany({
            where: { videoAssetId: id, archivedAt: null },
            select: { title: true },
            orderBy: { title: 'asc' },
            take: 5,
          });
          if (lessons.length > 0) {
            throw new AppError(
              409,
              'ILLEGAL_STATE',
              'Lessons still use this video. Choose another video for them first.',
              lessons.map((lesson) => ({ path: 'lessons', message: lesson.title })),
            );
          }
          // Soft-deleted lessons keep their row; their link to the video is cleared.
          await tx.lesson.updateMany({ where: { videoAssetId: id }, data: { videoAssetId: null } });
          await tx.videoAsset.delete({ where: { id } });
          await recordAudit(tx, {
            actorUserId: auth.user.id,
            action: 'video.delete',
            entityType: 'VideoAsset',
            entityId: id,
            metadata: { title: asset.title, provider: asset.provider },
            meta,
          });
          // Last, so a provider failure rolls the delete back and the admin can retry. Should the
          // commit fail after Cloudflare deleted it, the unused row stays; deleting it again
          // works, because a video Cloudflare no longer has counts as deleted (HTTP 404).
          if (asset.provider === 'CLOUDFLARE_STREAM') {
            await viaProvider(logger, 'video.delete', () =>
              provider.deleteVideo(asset.providerVideoId),
            );
          }
        },
        { timeoutMs: PROVIDER_TRANSACTION_TIMEOUT_MS },
      );
    },

    /**
     * The `video-status-sync` job (ARCHITECTURE.md §8): re-checks uploads and processing videos
     * the webhook has not settled, oldest first. One failure does not stop the batch.
     */
    async syncUnsettled(): Promise<{ checked: number; failed: number }> {
      const assets = await prisma.videoAsset.findMany({
        where: { provider: 'CLOUDFLARE_STREAM', status: { in: UNSETTLED } },
        orderBy: { updatedAt: 'asc' },
        take: SYNC_BATCH_SIZE,
        select: syncSelect,
      });
      let failed = 0;
      for (const asset of assets) {
        try {
          await syncAsset(asset);
        } catch (err) {
          failed += 1;
          logger.warn({ err, videoAssetId: asset.id }, 'Video status sync failed');
        }
      }
      return { checked: assets.length, failed };
    },

    /**
     * Handles a verified Stream notification once (duplicates are recorded by event key). The
     * payload is not trusted for state: the video is re-fetched from the provider.
     */
    async handleWebhook(
      event: VerifiedVideoWebhook,
    ): Promise<'processed' | 'ignored' | 'duplicate'> {
      let record: { id: string; attempts: number };
      try {
        record = await prisma.webhookEvent.create({
          data: {
            provider: 'CLOUDFLARE_STREAM',
            eventId: event.eventKey,
            eventType: `video.${event.state}`.slice(0, 80),
            payload: { uid: event.providerVideoId, state: event.state },
          },
          select: { id: true, attempts: true },
        });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        const existing = await prisma.webhookEvent.findUniqueOrThrow({
          where: {
            provider_eventId: { provider: 'CLOUDFLARE_STREAM', eventId: event.eventKey },
          },
          select: { id: true, attempts: true, status: true, receivedAt: true },
        });
        // A retry of a delivery that failed (or never finished) earlier is processed again.
        if (!isRetryableWebhook(existing)) return 'duplicate';
        record = existing;
      }

      const asset = await prisma.videoAsset.findUnique({
        where: {
          provider_providerVideoId: {
            provider: 'CLOUDFLARE_STREAM',
            providerVideoId: event.providerVideoId,
          },
        },
        select: syncSelect,
      });
      if (!asset) {
        await prisma.webhookEvent.update({
          where: { id: record.id },
          data: { status: 'IGNORED', processedAt: new Date(), attempts: record.attempts + 1 },
        });
        return 'ignored';
      }
      try {
        await syncAsset(asset);
      } catch (err) {
        await prisma.webhookEvent.update({
          where: { id: record.id },
          data: {
            status: 'FAILED',
            attempts: record.attempts + 1,
            error: err instanceof Error ? err.message.slice(0, 500) : 'unknown error',
          },
        });
        throw err;
      }
      await prisma.webhookEvent.update({
        where: { id: record.id },
        data: {
          status: 'PROCESSED',
          processedAt: new Date(),
          attempts: record.attempts + 1,
          error: null,
        },
      });
      return 'processed';
    },
  };
}

export type VideoService = ReturnType<typeof createVideoService>;
