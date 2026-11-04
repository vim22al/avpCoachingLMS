import { describe, expect, it } from 'vitest';
import { isRetryableWebhook, STALE_WEBHOOK_MS } from './webhook-events.js';

const now = new Date('2026-11-03T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);

describe('isRetryableWebhook', () => {
  it('retries failed deliveries at once', () => {
    expect(isRetryableWebhook({ status: 'FAILED', receivedAt: now }, now)).toBe(true);
  });

  it('retries a delivery that never finished, once it is stale', () => {
    expect(isRetryableWebhook({ status: 'RECEIVED', receivedAt: ago(1_000) }, now)).toBe(false);
    expect(
      isRetryableWebhook({ status: 'RECEIVED', receivedAt: ago(STALE_WEBHOOK_MS - 1) }, now),
    ).toBe(false);
    expect(isRetryableWebhook({ status: 'RECEIVED', receivedAt: ago(STALE_WEBHOOK_MS) }, now)).toBe(
      true,
    );
  });

  it('never repeats finished deliveries', () => {
    const old = ago(24 * 60 * 60_000);
    expect(isRetryableWebhook({ status: 'PROCESSED', receivedAt: old }, now)).toBe(false);
    expect(isRetryableWebhook({ status: 'IGNORED', receivedAt: old }, now)).toBe(false);
  });
});
