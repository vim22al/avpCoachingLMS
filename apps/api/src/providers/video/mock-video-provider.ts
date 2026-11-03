import { randomBytes } from 'node:crypto';
import { verifyStreamWebhook } from './stream-webhook.js';
import type {
  CreateUploadInput,
  CreatedUpload,
  ProviderPlayback,
  ProviderVideoState,
  VerifiedVideoWebhook,
  VideoProvider,
} from './video-provider.js';

/** Webhook secret of the mock (tests sign notifications with it). */
export const MOCK_STREAM_WEBHOOK_SECRET = 'mock-stream-webhook-secret';

const READY: ProviderVideoState = {
  status: 'READY',
  durationSeconds: 600,
  thumbnailUrl: null,
  errorReason: null,
};

/**
 * DEVELOPMENT/TEST ONLY stand-in for Cloudflare Stream (production refuses VIDEO_PROVIDER=mock).
 * Nothing is uploaded: a video counts as uploaded and ready (10 minutes long) unless a test sets
 * another state. Uids look like Cloudflare's so the same validation applies.
 */
export class MockVideoProvider implements VideoProvider {
  readonly name = 'mock';
  private readonly states = new Map<string, ProviderVideoState | null>();
  readonly deleted: string[] = [];
  /** When set, every call fails like an unreachable provider. */
  failing = false;

  /** Test hook: what the next status checks report (null = unknown to the provider). */
  setState(providerVideoId: string, state: Partial<ProviderVideoState> | null): void {
    this.states.set(providerVideoId, state === null ? null : { ...READY, ...state });
  }

  private check(): void {
    if (this.failing) throw new Error('mock provider failure');
  }

  createUpload(_input: CreateUploadInput): Promise<CreatedUpload> {
    this.check();
    const providerVideoId = randomBytes(16).toString('hex');
    return Promise.resolve({
      providerVideoId,
      uploadUrl: `mock://upload/${providerVideoId}`,
      protocol: 'mock',
    });
  }

  getVideoState(providerVideoId: string): Promise<ProviderVideoState | null> {
    this.check();
    const state = this.states.get(providerVideoId);
    return Promise.resolve(state === undefined ? READY : state);
  }

  createPlaybackAccess(_providerVideoId: string, expiresAt: Date): Promise<ProviderPlayback> {
    this.check();
    return Promise.resolve({ provider: 'mock', expiresAt: expiresAt.toISOString() });
  }

  deleteVideo(providerVideoId: string): Promise<void> {
    this.check();
    this.deleted.push(providerVideoId);
    this.states.set(providerVideoId, null);
    return Promise.resolve();
  }

  verifyWebhook(
    rawBody: Buffer,
    signatureHeader: string | undefined,
    now: Date,
  ): VerifiedVideoWebhook {
    return verifyStreamWebhook(MOCK_STREAM_WEBHOOK_SECRET, rawBody, signatureHeader, now);
  }
}
