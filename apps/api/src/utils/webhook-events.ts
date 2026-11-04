import type { WebhookStatus } from '../generated/prisma/client.js';

/**
 * How long a recorded webhook delivery may stay RECEIVED before a retry of it is processed
 * again. Processing takes seconds; a row still RECEIVED after this long belongs to a process
 * that stopped mid-way (a crash, or a restart during a deploy). Processing twice is safe:
 * payment and video updates are idempotent.
 */
export const STALE_WEBHOOK_MS = 5 * 60_000;

/**
 * Whether a repeated delivery of an already recorded event should be processed (again): yes
 * when the earlier attempt FAILED or never finished; no when it was PROCESSED or IGNORED, or is
 * probably still being worked on.
 */
export function isRetryableWebhook(
  event: { status: WebhookStatus; receivedAt: Date },
  now: Date = new Date(),
): boolean {
  if (event.status === 'FAILED') return true;
  return (
    event.status === 'RECEIVED' && now.getTime() - event.receivedAt.getTime() >= STALE_WEBHOOK_MS
  );
}
