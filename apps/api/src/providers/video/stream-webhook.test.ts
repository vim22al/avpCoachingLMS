import { describe, expect, it } from 'vitest';
import { signStreamWebhook, verifyStreamWebhook } from './stream-webhook.js';
import { WebhookSignatureError } from './video-provider.js';

const SECRET = 'webhook-test-secret';
const UID = 'ea95132c15732412d22c1476fa83f27a';
const NOW = new Date('2026-11-01T10:00:00Z');
const NOW_SECONDS = NOW.getTime() / 1000;
const body = (data: object = { uid: UID, readyToStream: true, status: { state: 'ready' } }) =>
  Buffer.from(JSON.stringify(data));

function verify(raw: Buffer, header: string | undefined, now = NOW) {
  return verifyStreamWebhook(SECRET, raw, header, now);
}

describe('verifyStreamWebhook', () => {
  it('accepts a correctly signed, fresh notification', () => {
    const raw = body();
    const event = verify(raw, signStreamWebhook(SECRET, NOW_SECONDS - 30, raw));
    expect(event.providerVideoId).toBe(UID);
    expect(event.state).toBe('ready');
    expect(event.eventKey).toMatch(/^[a-f0-9]{64}$/);
  });

  it('gives the same notification the same event key, and a new send time a new key', () => {
    const raw = body();
    const header = signStreamWebhook(SECRET, NOW_SECONDS, raw);
    expect(verify(raw, header).eventKey).toBe(verify(raw, header).eventKey);
    const later = signStreamWebhook(SECRET, NOW_SECONDS + 10, raw);
    expect(verify(raw, later).eventKey).not.toBe(verify(raw, header).eventKey);
  });

  it.each([
    ['no header', undefined],
    ['an empty header', ''],
    ['no signature', `time=${NOW_SECONDS}`],
    ['no time', `sig1=${'a'.repeat(64)}`],
    ['a short signature', `time=${NOW_SECONDS},sig1=abc`],
    ['a non-numeric time', `time=soon,sig1=${'a'.repeat(64)}`],
  ])('rejects %s', (_label, header) => {
    expect(() => verify(body(), header)).toThrow(WebhookSignatureError);
  });

  it('rejects a signature made with another secret', () => {
    const raw = body();
    const header = signStreamWebhook('another-secret', NOW_SECONDS, raw);
    expect(() => verify(raw, header)).toThrow(/signature mismatch/);
  });

  it('rejects a body changed after signing', () => {
    const header = signStreamWebhook(SECRET, NOW_SECONDS, body());
    const tampered = body({ uid: UID, readyToStream: true, status: { state: 'ready' }, x: 1 });
    expect(() => verify(tampered, header)).toThrow(/signature mismatch/);
  });

  it('rejects notifications older or newer than five minutes', () => {
    const raw = body();
    expect(() => verify(raw, signStreamWebhook(SECRET, NOW_SECONDS - 301, raw))).toThrow(
      /timestamp/,
    );
    expect(() => verify(raw, signStreamWebhook(SECRET, NOW_SECONDS + 301, raw))).toThrow(
      /timestamp/,
    );
    expect(verify(raw, signStreamWebhook(SECRET, NOW_SECONDS - 299, raw)).providerVideoId).toBe(
      UID,
    );
  });

  it('rejects a signed body without a valid video uid', () => {
    for (const raw of [Buffer.from('not json'), body({ uid: '../../etc' }), body({})]) {
      expect(() => verify(raw, signStreamWebhook(SECRET, NOW_SECONDS, raw))).toThrow(
        WebhookSignatureError,
      );
    }
  });
});
