import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { WebhookSignatureError, type VerifiedVideoWebhook } from './video-provider.js';

// Cloudflare Stream webhook authentication (developers.cloudflare.com/stream/manage-video-library/
// using-webhooks, checked 2026-11-01): `Webhook-Signature: time=<unix>,sig1=<hex>` where sig1 is
// HMAC-SHA256(secret, `${time}.${rawBody}`), hex-encoded.

/** Older (or further in the future) notifications are refused as possible replays. */
export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

/** Cloudflare video uids are 32 lowercase hex characters. */
export const STREAM_UID_PATTERN = /^[a-f0-9]{32}$/;

function parseSignatureHeader(header: string): { time: string; sig1: string } | null {
  let time: string | undefined;
  let sig1: string | undefined;
  for (const part of header.split(',')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key === 'time') time = value;
    if (key === 'sig1') sig1 = value;
  }
  if (!time || !/^\d{1,12}$/.test(time) || !sig1 || !/^[a-f0-9]{64}$/i.test(sig1)) return null;
  return { time, sig1: sig1.toLowerCase() };
}

export function signStreamWebhook(secret: string, time: number, rawBody: Buffer): string {
  const mac = createHmac('sha256', secret).update(`${time}.`).update(rawBody).digest('hex');
  return `time=${time},sig1=${mac}`;
}

/**
 * Verifies a Stream notification and extracts the video uid. Throws WebhookSignatureError for a
 * missing/malformed header, a wrong signature, a stale timestamp or an unusable body.
 */
export function verifyStreamWebhook(
  secret: string,
  rawBody: Buffer,
  signatureHeader: string | undefined,
  now: Date,
): VerifiedVideoWebhook {
  const parsed = signatureHeader ? parseSignatureHeader(signatureHeader) : null;
  if (!parsed) throw new WebhookSignatureError('missing or malformed signature header');

  const ageSeconds = Math.abs(now.getTime() / 1000 - Number(parsed.time));
  if (ageSeconds > WEBHOOK_TOLERANCE_SECONDS) {
    throw new WebhookSignatureError('timestamp outside the allowed window');
  }

  const expected = createHmac('sha256', secret).update(`${parsed.time}.`).update(rawBody).digest();
  if (!timingSafeEqual(expected, Buffer.from(parsed.sig1, 'hex'))) {
    throw new WebhookSignatureError('signature mismatch');
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new WebhookSignatureError('body is not JSON');
  }
  const uid = typeof body === 'object' && body !== null && 'uid' in body ? body.uid : undefined;
  if (typeof uid !== 'string' || !STREAM_UID_PATTERN.test(uid)) {
    throw new WebhookSignatureError('body has no valid video uid');
  }
  const status =
    'status' in (body as object) ? (body as { status?: { state?: unknown } }).status : undefined;
  const state = typeof status?.state === 'string' ? status.state.slice(0, 40) : 'unknown';

  const eventKey = createHash('sha256').update(`${uid}|${state}|${parsed.time}`).digest('hex');
  return { providerVideoId: uid, eventKey, state };
}
