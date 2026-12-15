import { UnrecoverableError } from 'bullmq';
import type { Mail, Mailer } from './mailer.js';

const RESEND_URL = 'https://api.resend.com/emails';
/** In flight with the same idempotency key, or rate limited: worth another try. */
const RETRYABLE = new Set([409, 429]);

/** Sends through Resend's HTTP API. Retryable failures throw; the rest stop the job. */
export class ResendMailer implements Mailer {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(mail: Mail): Promise<void> {
    const res = await this.fetchFn(RESEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': mail.idempotencyKey,
      },
      body: JSON.stringify({
        from: this.from,
        to: [mail.to],
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return;
    const message = `Resend answered ${res.status}`;
    if (res.status >= 500 || RETRYABLE.has(res.status))
      throw new Error(message);
    throw new UnrecoverableError(message);
  }
}
