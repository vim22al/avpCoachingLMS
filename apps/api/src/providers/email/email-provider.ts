/** A rendered email ready to hand to a provider. */
export interface EmailMessage {
  to: string;
  from: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailSendResult {
  providerMessageId: string | null;
}

/**
 * Transport for outgoing email (docs/ARCHITECTURE.md §7). Implementations must not log message
 * bodies in production: they can contain one-time links.
 */
export interface EmailProvider {
  readonly name: string;
  send(message: EmailMessage): Promise<EmailSendResult>;
}
