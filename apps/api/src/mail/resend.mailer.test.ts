import { UnrecoverableError } from 'bullmq';
import { ResendMailer } from './resend.mailer.js';

const mail = {
  to: 'customer@example.com',
  subject: 's',
  text: 't',
  html: '<p>t</p>',
  idempotencyKey: 'outbox-1',
};

function stubFetch(status: number) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response('{}', { status });
  }) as typeof fetch;
  return { calls, fetchFn };
}

describe('ResendMailer', () => {
  it('posts to api.resend.com/emails with Idempotency-Key', async () => {
    const { calls, fetchFn } = stubFetch(200);
    await new ResendMailer('re_key', '자연건축 <q@example.com>', fetchFn).send(
      mail,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.resend.com/emails');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers['Idempotency-Key']).toBe('outbox-1');
    expect(headers.Authorization).toBe('Bearer re_key');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      from: '자연건축 <q@example.com>',
      to: ['customer@example.com'],
      subject: 's',
      text: 't',
      html: '<p>t</p>',
    });
  });

  it.each([429, 409, 500, 503])(
    'a %i throws a retryable error',
    async (status) => {
      const { fetchFn } = stubFetch(status);
      const err = await new ResendMailer('k', 'f', fetchFn)
        .send(mail)
        .catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(UnrecoverableError);
    },
  );

  it.each([400, 401, 422])(
    'a %i throws a non-retryable error',
    async (status) => {
      const { fetchFn } = stubFetch(status);
      await expect(
        new ResendMailer('k', 'f', fetchFn).send(mail),
      ).rejects.toBeInstanceOf(UnrecoverableError);
    },
  );
});
