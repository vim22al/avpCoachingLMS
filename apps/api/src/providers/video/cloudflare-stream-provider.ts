import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import type { VideoStatus } from '@avp/shared';
import { STREAM_UID_PATTERN, verifyStreamWebhook } from './stream-webhook.js';
import {
  VideoProviderError,
  type CreateUploadInput,
  type CreatedUpload,
  type ProviderPlayback,
  type ProviderVideoState,
  type VerifiedVideoWebhook,
  type VideoProvider,
} from './video-provider.js';

// Cloudflare Stream (docs/ARCHITECTURE.md §5.1), checked against developers.cloudflare.com on
// 2026-11-01:
// - Upload: tus "direct creator upload" — POST /accounts/{id}/stream?direct_user=true with
//   Upload-Length and Upload-Metadata; the one-time URL is in `Location`, the video uid in
//   `stream-media-id`. Metadata sent later by the browser is ignored, so the browser cannot turn
//   off `requiresignedurls` or raise `maxDurationSeconds`.
// - Status: GET /accounts/{id}/stream/{uid} → readyToStream, status.state, duration (-1 unknown).
// - Playback: RS256 JWT signed with a Stream signing key (`kid`, `sub` = uid, `exp` ≤ 24 h),
//   played from https://customer-<code>.cloudflarestream.com/<token>/iframe.

export interface CloudflareStreamConfig {
  accountId: string;
  apiToken: string;
  customerCode: string;
  signingKeyId: string;
  /** The signing key's `pem` value as Cloudflare returns it (base64 of the PEM text). */
  signingKeyPemBase64: string;
  webhookSecret: string;
}

const API_BASE = 'https://api.cloudflare.com/client/v4/accounts';
const REQUEST_TIMEOUT_MS = 15_000;
/** Tokens become valid slightly in the past so small clock differences do not break playback. */
const NOT_BEFORE_SKEW_SECONDS = 60;

/** Cloudflare's processing state → our status. */
export function mapStreamState(video: {
  readyToStream?: unknown;
  status?: { state?: unknown };
}): VideoStatus {
  const state = typeof video.status?.state === 'string' ? video.status.state : '';
  if (state === 'error') return 'ERROR';
  // Playable once one quality level is encoded, even while others are still processing.
  if (video.readyToStream === true || state === 'ready') return 'READY';
  if (state === 'pendingupload' || state === '') return 'PENDING_UPLOAD';
  return 'PROCESSING';
}

interface StreamVideoResult {
  readyToStream?: boolean;
  status?: { state?: string; errorReasonCode?: string; errorReasonText?: string };
  errReasonCode?: string;
  duration?: number;
  thumbnail?: string;
}

const base64url = (input: Buffer | string) => Buffer.from(input).toString('base64url');

/** Metadata pairs for tus: "key base64(value)" joined by commas; a key alone is a flag. */
function tusMetadata(entries: [string, string | null][]): string {
  return entries
    .map(([key, value]) => (value === null ? key : `${key} ${base64url(value)}`))
    .join(',');
}

export class CloudflareStreamProvider implements VideoProvider {
  readonly name = 'cloudflare';
  private readonly signingKey: KeyObject;
  private readonly streamUrl: string;

  constructor(
    private readonly config: CloudflareStreamConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    this.streamUrl = `${API_BASE}/${config.accountId}/stream`;
    // Parsed at startup so a broken key fails loudly instead of on the first playback.
    try {
      this.signingKey = createPrivateKey(
        Buffer.from(config.signingKeyPemBase64, 'base64').toString('utf8'),
      );
    } catch {
      throw new Error('CLOUDFLARE_STREAM_SIGNING_KEY_PEM_BASE64 is not a valid base64 PEM key');
    }
    if (this.signingKey.asymmetricKeyType !== 'rsa') {
      throw new Error('CLOUDFLARE_STREAM_SIGNING_KEY_PEM_BASE64 must be an RSA key');
    }
  }

  private async request(
    path: string,
    init: { method: string; headers?: Record<string, string> },
  ): Promise<Response> {
    try {
      return await this.fetchFn(`${this.streamUrl}${path}`, {
        method: init.method,
        headers: { Authorization: `Bearer ${this.config.apiToken}`, ...init.headers },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      throw new VideoProviderError('Cloudflare Stream could not be reached', { cause: err });
    }
  }

  async createUpload(input: CreateUploadInput): Promise<CreatedUpload> {
    const expiry = input.expiresAt.toISOString().replace(/\.\d{3}Z$/, 'Z');
    const res = await this.request('?direct_user=true', {
      method: 'POST',
      headers: {
        'Tus-Resumable': '1.0.0',
        'Upload-Length': String(input.uploadLengthBytes),
        'Upload-Metadata': tusMetadata([
          ['name', input.title],
          ['requiresignedurls', null],
          ['maxDurationSeconds', String(input.maxDurationSeconds)],
          ['expiry', expiry],
        ]),
      },
    });
    const uploadUrl = res.headers.get('location');
    const uid = res.headers.get('stream-media-id');
    if (!res.ok || !uploadUrl || !uid) {
      throw new VideoProviderError(`Cloudflare Stream refused the upload (HTTP ${res.status})`);
    }
    if (!STREAM_UID_PATTERN.test(uid) || !uploadUrl.startsWith('https://')) {
      throw new VideoProviderError('Cloudflare Stream returned an unexpected upload response');
    }
    return { providerVideoId: uid, uploadUrl, protocol: 'tus' };
  }

  async getVideoState(providerVideoId: string): Promise<ProviderVideoState | null> {
    const res = await this.request(`/${encodeURIComponent(providerVideoId)}`, { method: 'GET' });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new VideoProviderError(`Cloudflare Stream status check failed (HTTP ${res.status})`);
    }
    let video: StreamVideoResult | undefined;
    try {
      video = ((await res.json()) as { result?: StreamVideoResult }).result;
    } catch (err) {
      throw new VideoProviderError('Cloudflare Stream returned invalid JSON', { cause: err });
    }
    if (!video) throw new VideoProviderError('Cloudflare Stream returned no video');

    const status = mapStreamState(video);
    const duration = typeof video.duration === 'number' ? video.duration : -1;
    const errorReason =
      status === 'ERROR'
        ? [video.status?.errorReasonCode ?? video.errReasonCode, video.status?.errorReasonText]
            .filter(Boolean)
            .join(': ')
            .slice(0, 255) || 'Processing failed'
        : null;
    return {
      status,
      durationSeconds: duration > 0 ? Math.max(1, Math.round(duration)) : null,
      thumbnailUrl:
        typeof video.thumbnail === 'string' && video.thumbnail.startsWith('https://')
          ? video.thumbnail.slice(0, 500)
          : null,
      errorReason,
    };
  }

  createPlaybackAccess(providerVideoId: string, expiresAt: Date): Promise<ProviderPlayback> {
    const now = Math.floor(Date.now() / 1000);
    const { signingKeyId: kid } = this.config;
    const header = base64url(JSON.stringify({ alg: 'RS256', kid }));
    const payload = base64url(
      JSON.stringify({
        sub: providerVideoId,
        kid,
        exp: Math.floor(expiresAt.getTime() / 1000),
        nbf: now - NOT_BEFORE_SKEW_SECONDS,
      }),
    );
    const signature = sign('sha256', Buffer.from(`${header}.${payload}`), this.signingKey);
    const token = `${header}.${payload}.${base64url(signature)}`;
    return Promise.resolve({
      provider: 'cloudflare',
      token,
      iframeUrl: `https://customer-${this.config.customerCode}.cloudflarestream.com/${token}/iframe`,
      expiresAt: expiresAt.toISOString(),
    });
  }

  async deleteVideo(providerVideoId: string): Promise<void> {
    const res = await this.request(`/${encodeURIComponent(providerVideoId)}`, {
      method: 'DELETE',
    });
    if (!res.ok && res.status !== 404) {
      throw new VideoProviderError(`Cloudflare Stream refused the delete (HTTP ${res.status})`);
    }
  }

  verifyWebhook(
    rawBody: Buffer,
    signatureHeader: string | undefined,
    now: Date,
  ): VerifiedVideoWebhook {
    return verifyStreamWebhook(this.config.webhookSecret, rawBody, signatureHeader, now);
  }
}
