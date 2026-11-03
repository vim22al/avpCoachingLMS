import type { EmailMessage, EmailProvider, EmailSendResult } from './email-provider.js';

/** Test double: keeps every message in memory so tests can read links out of them. */
export class MemoryEmailProvider implements EmailProvider {
  readonly name = 'memory';
  readonly sent: EmailMessage[] = [];
  /** When set, the next sends reject with this error (to test failure handling). */
  failWith: Error | null = null;

  send(message: EmailMessage): Promise<EmailSendResult> {
    if (this.failWith) return Promise.reject(this.failWith);
    this.sent.push(message);
    return Promise.resolve({ providerMessageId: `memory-${this.sent.length}` });
  }

  /** Messages sent to one address, oldest first. */
  to(address: string): EmailMessage[] {
    return this.sent.filter((message) => message.to === address);
  }

  clear(): void {
    this.sent.length = 0;
    this.failWith = null;
  }
}
