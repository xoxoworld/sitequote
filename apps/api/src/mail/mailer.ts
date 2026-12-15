import { Logger } from '@nestjs/common';

export type Mail = {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** The same key never sends twice at the provider. */
  idempotencyKey: string;
};

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

export const MAILER = Symbol('MAILER');

/** Development: prints the email instead of sending it. */
export class LogMailer implements Mailer {
  private readonly logger = new Logger('Mail');

  send(mail: Mail): Promise<void> {
    this.logger.log(`to ${mail.to}: ${mail.subject}\n${mail.text}`);
    return Promise.resolve();
  }
}

/** Tests: keeps every email, and can fail the next n sends. */
export class MemoryMailer implements Mailer {
  readonly sent: Mail[] = [];
  private failures = 0;

  failNext(n: number): void {
    this.failures = n;
  }

  send(mail: Mail): Promise<void> {
    if (this.failures > 0) {
      this.failures -= 1;
      return Promise.reject(new Error('Mailer is down (test)'));
    }
    this.sent.push(mail);
    return Promise.resolve();
  }
}
