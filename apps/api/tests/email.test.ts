import { pino } from 'pino';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderEmail } from '../src/modules/email/email-templates.js';
import { createEmailService } from '../src/modules/email/email.service.js';
import { ConsoleEmailProvider } from '../src/providers/email/console-email-provider.js';
import { MemoryEmailProvider } from '../src/providers/email/memory-email-provider.js';
import { createTestUser, deleteTestUsers, emailFactory } from './helpers/auth.js';
import { disconnectTestPrisma, getTestPrisma } from './helpers/test-app.js';

const prisma = getTestPrisma();
const provider = new MemoryEmailProvider();
const env = {
  APP_NAME: 'AVP Learning',
  APP_URL: 'http://localhost:5173',
  EMAIL_FROM_ADDRESS: 'AVP Learning <no-reply@localhost>',
};
const templateContext = { appName: env.APP_NAME, appUrl: env.APP_URL };
const service = createEmailService({ prisma, provider, logger: pino({ level: 'silent' }), env });
const emailFor = emailFactory('email');
const usedEmails: string[] = [];

async function user(label: string) {
  const email = emailFor(label);
  usedEmails.push(email);
  return createTestUser(prisma, { email, name: 'Asha <b>' });
}

beforeEach(() => provider.clear());
afterAll(async () => {
  await deleteTestUsers(prisma, usedEmails);
  await disconnectTestPrisma();
});

describe('email templates', () => {
  it.each([
    ['auth.password-reset', /Reset your/],
    ['auth.device-reset', /Sign out of all devices/],
  ] as const)('%s includes the link in text and HTML and escapes the name', (template, subject) => {
    const link = 'http://localhost:5173/x?token=abc&y=1';
    const email = renderEmail(template, { name: '<script>', link }, templateContext);
    expect(email.subject).toMatch(subject);
    expect(email.text).toContain(link);
    expect(email.html).toContain('http://localhost:5173/x?token=abc&amp;y=1');
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;');
  });

  it('greets generically in the verification email, never with the typed name', () => {
    const link = 'http://localhost:5173/verify-email#token=abc';
    const email = renderEmail('auth.verify-email', { link }, templateContext);
    expect(email.subject).toMatch(/Confirm your email/);
    expect(email.text).toMatch(/^Hi there,/);
    expect(email.text).toContain(link);
    expect(email.html).toContain(link);
  });

  it('renders the password-changed notice without any link token', () => {
    const email = renderEmail('auth.password-changed', { name: 'Asha' }, templateContext);
    expect(email.subject).toMatch(/password was changed/);
    expect(email.text).toContain('/forgot-password');
  });
});

describe('email service', () => {
  it('sends, and records a SENT notification without one-time links', async () => {
    const recipient = await user('sent');
    const ok = await service.send({
      template: 'auth.password-reset',
      to: recipient.email,
      userId: recipient.id,
      data: { name: recipient.name, link: 'http://localhost:5173/reset-password?token=SECRET' },
    });
    expect(ok).toBe(true);
    expect(provider.to(recipient.email)[0]?.from).toBe(env.EMAIL_FROM_ADDRESS);

    const row = await prisma.notification.findFirstOrThrow({ where: { userId: recipient.id } });
    expect(row).toMatchObject({ status: 'SENT', attempts: 1, payload: {} });
    expect(JSON.stringify(row)).not.toContain('SECRET');
  });

  it('marks a failed secret email FAILED (no retry) and does not throw', async () => {
    const recipient = await user('failed');
    provider.failWith = new Error('provider down');
    const ok = await service.send({
      template: 'auth.verify-email',
      to: recipient.email,
      userId: recipient.id,
      data: { link: 'http://localhost:5173/verify-email#token=T' },
    });
    expect(ok).toBe(false);
    const row = await prisma.notification.findFirstOrThrow({ where: { userId: recipient.id } });
    expect(row).toMatchObject({ status: 'FAILED', lastError: 'Error: provider down' });
  });

  it('queues a failed non-secret email and retries it from the outbox', async () => {
    const recipient = await user('retry');
    provider.failWith = new Error('temporary');
    await service.send({
      template: 'auth.password-changed',
      to: recipient.email,
      userId: recipient.id,
      data: { name: recipient.name },
    });
    const queued = await prisma.notification.findFirstOrThrow({ where: { userId: recipient.id } });
    expect(queued).toMatchObject({ status: 'QUEUED', attempts: 1, payload: { name: 'Asha <b>' } });

    provider.failWith = null;
    await prisma.notification.update({
      where: { id: queued.id },
      data: { sendAfter: new Date(Date.now() - 1000) },
    });
    const result = await service.sendQueued();
    expect(result.sent).toBeGreaterThanOrEqual(1);
    expect(provider.to(recipient.email)).toHaveLength(1);
    const sent = await prisma.notification.findUniqueOrThrow({ where: { id: queued.id } });
    expect(sent).toMatchObject({ status: 'SENT', attempts: 2 });
  });

  it('does not queue a sent email again when recording the send fails once', async () => {
    const recipient = await user('record');
    const update = prisma.notification.update.bind(prisma.notification);
    let failNext = true;
    const spy = vi.spyOn(prisma.notification, 'update').mockImplementation(((args) => {
      if (failNext && args.data.status === 'SENT') {
        failNext = false;
        return Promise.reject(new Error('connection lost'));
      }
      return update(args);
    }) as typeof prisma.notification.update);
    try {
      const ok = await service.send({
        template: 'auth.password-changed',
        to: recipient.email,
        userId: recipient.id,
        data: { name: recipient.name },
      });
      expect(ok).toBe(true);
    } finally {
      spy.mockRestore();
    }
    const row = await prisma.notification.findFirstOrThrow({ where: { userId: recipient.id } });
    expect(row.status).toBe('SENT');
    // Nothing is left for the outbox to send a second time.
    await service.sendQueued();
    expect(provider.to(recipient.email)).toHaveLength(1);
  });
});

describe('ConsoleEmailProvider', () => {
  it('logs recipient, subject and body instead of sending', async () => {
    const lines: string[] = [];
    const logger = pino({ level: 'info' }, { write: (line: string) => lines.push(line) });
    await new ConsoleEmailProvider(logger).send({
      to: 'a@example.test',
      from: 'x',
      subject: 'Hello',
      text: 'Link: http://localhost/verify-email?token=abc',
      html: '<p>…</p>',
    });
    expect(lines.join('')).toContain('a@example.test');
    expect(lines.join('')).toContain('verify-email?token=abc');
  });
});
