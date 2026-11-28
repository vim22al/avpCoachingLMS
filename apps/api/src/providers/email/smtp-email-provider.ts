import nodemailer from 'nodemailer';
import type { EmailMessage, EmailProvider, EmailSendResult } from './email-provider.js';

export interface SmtpSettings {
  host: string;
  port: number;
  user: string;
  password: string;
}

/** The part of a nodemailer transport this provider uses (lets tests pass a fake). */
export interface SmtpTransport {
  sendMail(mail: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<{ messageId?: string }>;
}

/**
 * Sends through an SMTP mailbox, e.g. Hostinger Email (smtp.hostinger.com, owner decision D4).
 * Port 465 uses TLS from the start; any other port must upgrade with STARTTLS, so the password
 * never crosses the network in clear text. Nothing is logged here: a failed send throws, and
 * the outbox job records the error and retries.
 */
export class SmtpEmailProvider implements EmailProvider {
  readonly name = 'smtp';

  constructor(private readonly transport: SmtpTransport) {}

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const info = await this.transport.sendMail({
      from: message.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    return { providerMessageId: info.messageId ?? null };
  }
}

export function createSmtpTransport(settings: SmtpSettings): SmtpTransport {
  const implicitTls = settings.port === 465;
  return nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: implicitTls,
    requireTLS: !implicitTls,
    auth: { user: settings.user, pass: settings.password },
    // A hung mail server must not stall the outbox job.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
  });
}
