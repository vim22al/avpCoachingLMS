import type { Logger } from 'pino';
import type { EmailMessage, EmailProvider, EmailSendResult } from './email-provider.js';

/**
 * DEVELOPMENT ONLY: writes each email (recipient, subject and the plain-text body with its link)
 * to the log instead of sending it. env.ts refuses this provider in production.
 */
export class ConsoleEmailProvider implements EmailProvider {
  readonly name = 'console';

  constructor(private readonly logger: Logger) {}

  send(message: EmailMessage): Promise<EmailSendResult> {
    this.logger.info(
      { email: { to: message.to, subject: message.subject } },
      `[DEV EMAIL — not sent]\n${message.text}`,
    );
    return Promise.resolve({ providerMessageId: null });
  }
}
