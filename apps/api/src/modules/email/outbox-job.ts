import type { EmailService, OutboxRunResult } from './email.service.js';

/** Rows sent per batch, and batches per run (so one run never takes too long). */
export const OUTBOX_BATCH_SIZE = 50;
export const OUTBOX_MAX_BATCHES = 20;

/** One `email-outbox` run: sends due rows in batches until none are left or the cap is hit. */
export async function runOutbox(
  emailService: EmailService,
  options: { batchSize?: number; maxBatches?: number; now?: () => Date } = {},
): Promise<OutboxRunResult & { batches: number }> {
  const batchSize = options.batchSize ?? OUTBOX_BATCH_SIZE;
  const maxBatches = options.maxBatches ?? OUTBOX_MAX_BATCHES;
  const total = { sent: 0, failed: 0, skipped: 0, reclaimed: 0, batches: 0 };
  while (total.batches < maxBatches) {
    const result = await emailService.sendQueued(batchSize, options.now?.() ?? new Date());
    total.batches += 1;
    total.sent += result.sent;
    total.failed += result.failed;
    total.skipped += result.skipped;
    total.reclaimed += result.reclaimed;
    if (result.sent + result.failed + result.skipped < batchSize) break;
  }
  return total;
}
