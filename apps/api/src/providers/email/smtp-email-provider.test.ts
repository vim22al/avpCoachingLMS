import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { createEmailProvider } from './index.js';
import { SmtpEmailProvider, type SmtpTransport } from './smtp-email-provider.js';

const MESSAGE = {
  to: 'student@example.com',
  from: 'AVP Learning <no-reply@learn.example.com>',
  subject: 'Verify your email',
  text: 'Open https://learn.example.com/verify?token=abc',
  html: '<p>Open <a href="https://learn.example.com/verify?token=abc">this link</a></p>',
};

const SMTP_ENV = {
  EMAIL_PROVIDER: 'smtp' as const,
  SMTP_HOST: 'smtp.hostinger.com',
  SMTP_PORT: 465,
  SMTP_USER: 'no-reply@learn.example.com',
  SMTP_PASSWORD: 'mailbox-password',
};

describe('SmtpEmailProvider', () => {
  it('hands the whole message to the transport and returns its message id', async () => {
    const sent: unknown[] = [];
    const transport: SmtpTransport = {
      sendMail: (mail) => {
        sent.push(mail);
        return Promise.resolve({ messageId: '<abc@learn.example.com>' });
      },
    };
    const result = await new SmtpEmailProvider(transport).send(MESSAGE);
    expect(sent).toEqual([MESSAGE]);
    expect(result).toEqual({ providerMessageId: '<abc@learn.example.com>' });
  });

  it('passes transport failures on, so the outbox retries', async () => {
    const transport: SmtpTransport = {
      sendMail: () => Promise.reject(new Error('535 Authentication failed')),
    };
    await expect(new SmtpEmailProvider(transport).send(MESSAGE)).rejects.toThrow(/535/);
  });
});

describe('createEmailProvider', () => {
  const logger = pino({ level: 'silent' });

  it('builds the SMTP provider without connecting', () => {
    expect(createEmailProvider(SMTP_ENV, logger).name).toBe('smtp');
    expect(createEmailProvider({ ...SMTP_ENV, SMTP_PORT: 587 }, logger).name).toBe('smtp');
  });

  it('refuses smtp without its settings', () => {
    expect(() => createEmailProvider({ ...SMTP_ENV, SMTP_PASSWORD: undefined }, logger)).toThrow(
      /SMTP_PASSWORD/,
    );
  });

  it('builds the console provider for development', () => {
    expect(createEmailProvider({ ...SMTP_ENV, EMAIL_PROVIDER: 'console' }, logger).name).toBe(
      'console',
    );
  });
});
