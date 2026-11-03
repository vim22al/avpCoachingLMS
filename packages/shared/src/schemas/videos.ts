import { z } from 'zod';
import { VIDEO_PROVIDERS, VIDEO_STATUSES } from '../constants/enums.js';
import type { PaginationMeta } from './pagination.js';
import { paginationQuerySchema } from './pagination.js';

// Video library and playback contracts (docs/API.md §5 and §8 "Videos", ARCHITECTURE.md §5).
// The provider's own video id (Cloudflare uid) never appears here: the API keeps it server-side.

export const VIDEO_TITLE_MAX_LENGTH = 200;
/** Cloudflare Stream's largest accepted upload (30 GB). */
export const VIDEO_UPLOAD_MAX_BYTES = 30 * 1024 ** 3;
/** Longest video an upload may contain; Cloudflare reserves this much from the account's quota. */
export const VIDEO_MAX_DURATION_SECONDS = 6 * 60 * 60;
export const VIDEO_DEFAULT_MAX_DURATION_SECONDS = 3 * 60 * 60;
/** Bytes per tus PATCH request: a multiple of 256 KiB within Cloudflare's 5–200 MB range. */
export const VIDEO_UPLOAD_CHUNK_BYTES = 50 * 1024 * 1024;

const titleSchema = z
  .string()
  .trim()
  .min(1, 'Title is required')
  .max(VIDEO_TITLE_MAX_LENGTH, `Title must be at most ${VIDEO_TITLE_MAX_LENGTH} characters`);

const durationSecondsSchema = z
  .number()
  .int('Use whole seconds')
  .min(1, 'Duration must be at least 1 second')
  .max(VIDEO_MAX_DURATION_SECONDS, 'Duration is too long');

/** GET /admin/videos query string. */
export const adminVideoListQuerySchema = paginationQuerySchema
  .extend({
    q: z
      .string()
      .trim()
      .max(100, 'Search must be at most 100 characters')
      .optional()
      .transform((value) => value || undefined),
    status: z.enum(VIDEO_STATUSES).optional(),
    provider: z.enum(VIDEO_PROVIDERS).optional(),
  })
  .strict();
export type AdminVideoListQuery = z.infer<typeof adminVideoListQuerySchema>;

/** POST /admin/videos/uploads — reserves an upload link for one file. */
export const createVideoUploadRequestSchema = z
  .object({
    title: titleSchema,
    uploadLengthBytes: z
      .number()
      .int()
      .min(1, 'The file is empty')
      .max(VIDEO_UPLOAD_MAX_BYTES, 'Videos can be at most 30 GB'),
    maxDurationSeconds: durationSecondsSchema.default(VIDEO_DEFAULT_MAX_DURATION_SECONDS),
  })
  .strict();
/** What the browser sends (`maxDurationSeconds` may be left out). */
export type CreateVideoUploadRequest = z.input<typeof createVideoUploadRequestSchema>;
/** The validated request, defaults applied. */
export type CreateVideoUpload = z.output<typeof createVideoUploadRequestSchema>;

/** POST /admin/videos/youtube */
export const createYoutubeVideoRequestSchema = z
  .object({
    title: titleSchema,
    /** A YouTube link or the bare 11-character id. */
    urlOrId: z.string().trim().min(1, 'Paste a YouTube link').max(500),
    /** YouTube does not tell us the length; the admin may enter it (used for progress). */
    durationSeconds: durationSecondsSchema.nullable().optional(),
  })
  .strict();
export type CreateYoutubeVideoRequest = z.infer<typeof createYoutubeVideoRequestSchema>;

/** PATCH /admin/videos/:assetId — `durationSeconds` only for YouTube videos. */
export const updateVideoRequestSchema = z
  .object({
    title: titleSchema,
    durationSeconds: durationSecondsSchema.nullable(),
  })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: 'Nothing to update' });
export type UpdateVideoRequest = z.infer<typeof updateVideoRequestSchema>;

/** A video in the admin library. */
export const adminVideoSchema = z.object({
  id: z.string(),
  title: z.string(),
  provider: z.enum(VIDEO_PROVIDERS),
  status: z.enum(VIDEO_STATUSES),
  durationSeconds: z.number().int().nullable(),
  thumbnailUrl: z.string().nullable(),
  /** Provider's reason when status is ERROR. */
  errorReason: z.string().nullable(),
  /** YouTube videos only (the id is public anyway); null for uploaded videos. */
  youtubeVideoId: z.string().nullable(),
  /** Live (not deleted) lessons that use this video. */
  lessonCount: z.number().int(),
  uploadExpiresAt: z.string().nullable(),
  readyAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminVideo = z.infer<typeof adminVideoSchema>;

export interface AdminVideoListResponse {
  data: AdminVideo[];
  meta: PaginationMeta;
}

/**
 * How the browser sends the file: `tus` to Cloudflare's resumable endpoint, or `mock` for the
 * development stand-in (nothing is sent; "Check status" marks the video ready).
 */
export const VIDEO_UPLOAD_PROTOCOLS = ['tus', 'mock'] as const;
export type VideoUploadProtocol = (typeof VIDEO_UPLOAD_PROTOCOLS)[number];

export const videoUploadResponseSchema = z.object({
  video: adminVideoSchema,
  uploadUrl: z.string(),
  protocol: z.enum(VIDEO_UPLOAD_PROTOCOLS),
  /** The upload link stops working after this time. */
  expiresAt: z.string(),
});
export type VideoUploadResponse = z.infer<typeof videoUploadResponseSchema>;

// ─────────────── Playback ───────────────

/** What a player needs; short-lived for Cloudflare (signed token). */
export const playbackAccessSchema = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('cloudflare'),
    token: z.string(),
    /** Cloudflare's player for this token. */
    iframeUrl: z.string(),
    expiresAt: z.string(),
  }),
  z.object({
    provider: z.literal('youtube'),
    videoId: z.string(),
    embedUrl: z.string(),
  }),
  // Development stand-in for Cloudflare (VIDEO_PROVIDER=mock): there is nothing to play.
  z.object({
    provider: z.literal('mock'),
    expiresAt: z.string(),
  }),
]);
export type PlaybackAccess = z.infer<typeof playbackAccessSchema>;

/** POST /learn/lessons/:lessonId/playback and the admin preview routes. */
export const playbackResponseSchema = z.intersection(
  playbackAccessSchema,
  z.object({
    title: z.string(),
    durationSeconds: z.number().int().nullable(),
    /** Where the student stopped last time (0 when unknown or for previews). */
    resumePositionSeconds: z.number().int(),
  }),
);
export type PlaybackResponse = z.infer<typeof playbackResponseSchema>;
