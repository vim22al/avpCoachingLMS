import type { PlaybackAccess, VideoStatus, VideoUploadProtocol } from '@avp/shared';

// Uploaded videos (docs/ARCHITECTURE.md §5): Cloudflare Stream in production, a mock in
// development and tests. YouTube videos need no provider calls (see youtube.ts).

export interface CreateUploadInput {
  title: string;
  uploadLengthBytes: number;
  maxDurationSeconds: number;
  /** The upload link stops working after this. */
  expiresAt: Date;
}

export interface CreatedUpload {
  providerVideoId: string;
  uploadUrl: string;
  protocol: VideoUploadProtocol;
}

/** The provider's view of a video, already mapped to our statuses. */
export interface ProviderVideoState {
  status: VideoStatus;
  durationSeconds: number | null;
  thumbnailUrl: string | null;
  errorReason: string | null;
}

export type ProviderPlayback = Extract<PlaybackAccess, { provider: 'cloudflare' | 'mock' }>;

/** A webhook whose signature checked out. Its content is still re-fetched before use. */
export interface VerifiedVideoWebhook {
  providerVideoId: string;
  /** Stable id of this notification (video + state + send time), for de-duplication. */
  eventKey: string;
  /** The state named in the payload (logged only; the API is asked for the real state). */
  state: string;
}

export interface VideoProvider {
  readonly name: 'cloudflare' | 'mock';
  /** Reserves a one-time, direct-from-browser upload link (signed playback is always required). */
  createUpload(input: CreateUploadInput): Promise<CreatedUpload>;
  /** Null when the provider does not know the video (deleted, or the upload link expired). */
  getVideoState(providerVideoId: string): Promise<ProviderVideoState | null>;
  createPlaybackAccess(providerVideoId: string, expiresAt: Date): Promise<ProviderPlayback>;
  /** Removes the video; a video the provider no longer has counts as removed. */
  deleteVideo(providerVideoId: string): Promise<void>;
  /** Checks the signature and freshness; throws WebhookSignatureError otherwise. */
  verifyWebhook(
    rawBody: Buffer,
    signatureHeader: string | undefined,
    now: Date,
  ): VerifiedVideoWebhook;
}

/** The provider failed or could not be reached. The message never contains credentials. */
export class VideoProviderError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'VideoProviderError';
  }
}

export class WebhookSignatureError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'WebhookSignatureError';
  }
}
