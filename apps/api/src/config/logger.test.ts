import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { REDACT_PATHS } from './logger.js';

function capture() {
  const lines: string[] = [];
  const logger = pino(
    { redact: { paths: REDACT_PATHS, censor: '[REDACTED]' } },
    { write: (line: string) => lines.push(line) },
  );
  return { logger, text: () => lines.join('') };
}

describe('log redaction', () => {
  it('censors provider secrets, signatures and env secrets at the top level and one level down', () => {
    const { logger, text } = capture();
    logger.info({
      SESSION_SECRET: 'S1-session',
      config: {
        keySecret: 'S2-razorpay',
        webhookSecret: 'S3-webhook',
        apiToken: 'S4-cloudflare',
        signingKeyPem: 'S5-pem',
        secretAccessKey: 'S6-s3',
        accessKeyId: 'S7-s3id',
      },
      env: { RAZORPAY_KEY_SECRET: 'S8', OBJECT_STORAGE_SECRET_KEY: 'S9', DATABASE_URL: 'S10' },
      webhook: { rawBody: 'S11-body', signature: 'S12-sig' },
      request: { headers: { authorization: 'Bearer S13', Authorization: 'Basic S14' } },
      orderId: 'kept-visible',
    });
    const out = text();
    for (let i = 1; i <= 14; i += 1) expect(out).not.toMatch(new RegExp(`S${i}\b`));
    expect(out).toContain('kept-visible');
    expect(out).toContain('[REDACTED]');
  });
});
