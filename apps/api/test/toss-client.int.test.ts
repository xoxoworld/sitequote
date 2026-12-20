import type { ConfigService } from '@nestjs/config';
import type { Env } from '../src/config/env.js';
import { TossClient } from '../src/payments/toss.client.js';
import { startFakeToss, type FakeToss } from './fake-toss.mjs';

describe('TossClient (against the fake)', () => {
  let toss: FakeToss;
  const clientFor = (url: string, timeoutMs = 5000) =>
    new TossClient({
      get: (key: string) =>
        ({
          TOSS_SECRET_KEY: 'test_sk_secret',
          TOSS_API_URL: url,
          TOSS_TIMEOUT_MS: timeoutMs,
        })[key],
    } as unknown as ConfigService<Env, true>);
  let client: TossClient;

  beforeEach(async () => {
    toss = await startFakeToss();
    client = clientFor(toss.url);
  });
  afterEach(() => toss.close());

  it('confirms with Basic auth and the order and payment key as Idempotency-Key', async () => {
    const paymentKey = toss.approve('sq-order-1', 5000);
    const res = await client.confirm({
      paymentKey,
      orderId: 'sq-order-1',
      amount: 5000,
    });
    expect(res).toMatchObject({
      ok: true,
      value: {
        paymentKey,
        orderId: 'sq-order-1',
        status: 'DONE',
        totalAmount: 5000,
        balanceAmount: 5000,
        method: null,
        cancels: [],
      },
    });
    expect(toss.calls).toHaveLength(1);
    expect(toss.calls[0]).toMatchObject({
      method: 'POST',
      path: '/v1/payments/confirm',
      idempotencyKey: `sq-order-1:${paymentKey}`,
      body: { paymentKey, orderId: 'sq-order-1', amount: 5000 },
    });
  });

  it('sends Basic base64(secret:) authorization', async () => {
    let auth: string | undefined;
    const server = (await import('node:http')).createServer((req, res) => {
      auth = req.headers.authorization;
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{"code":"NOT_FOUND_PAYMENT","message":"x"}');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const { port } = server.address() as { port: number };
    await clientFor(`http://127.0.0.1:${port}`).getPayment('pk');
    await new Promise((r) => server.close(r));
    expect(auth).toBe(
      `Basic ${Buffer.from('test_sk_secret:').toString('base64')}`,
    );
  });

  it('maps a card rejection to rejected with the Toss code', async () => {
    const paymentKey = toss.approve('sq-order-2', 100);
    toss.failNext('reject');
    expect(
      await client.confirm({ paymentKey, orderId: 'sq-order-2', amount: 100 }),
    ).toMatchObject({
      ok: false,
      kind: 'rejected',
      status: 400,
      code: 'REJECT_CARD_COMPANY',
    });
  });

  it('maps a timeout to unknown/timeout', async () => {
    const fast = clientFor(toss.url, 300);
    toss.failNext('timeout');
    expect(await fast.getByOrderId('x')).toEqual({
      ok: false,
      kind: 'unknown',
      reason: 'timeout',
    });
  });

  it('maps a 5xx to unknown/server', async () => {
    toss.failNext('server');
    expect(await client.getPayment('pk')).toEqual({
      ok: false,
      kind: 'unknown',
      reason: 'server',
    });
  });

  it('maps a closed port to unknown/network', async () => {
    const dead = clientFor(toss.url);
    await toss.close();
    expect(await dead.getPayment('pk')).toEqual({
      ok: false,
      kind: 'unknown',
      reason: 'network',
    });
    toss = await startFakeToss(); // for afterEach
  });

  it('getByOrderId of an unknown order is rejected NOT_FOUND_PAYMENT', async () => {
    expect(await client.getByOrderId('sq-nope')).toMatchObject({
      ok: false,
      kind: 'rejected',
      status: 404,
      code: 'NOT_FOUND_PAYMENT',
    });
  });

  it('getByOrderId and getPayment return the payment', async () => {
    const paymentKey = toss.approve('sq-order-3', 700);
    expect(await client.getByOrderId('sq-order-3')).toMatchObject({
      ok: true,
      value: { paymentKey, status: 'READY' },
    });
    expect(await client.getPayment(paymentKey)).toMatchObject({
      ok: true,
      value: { orderId: 'sq-order-3' },
    });
  });

  /** One canned answer from a tiny server; the server is closed whatever happens. */
  async function answered(status: number, body: string) {
    const server = (await import('node:http')).createServer((_req, res) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(body);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    try {
      const { port } = server.address() as { port: number };
      return await clientFor(`http://127.0.0.1:${port}`).confirm({
        paymentKey: 'pk',
        orderId: 'sq-order-9',
        amount: 100,
      });
    } finally {
      await new Promise((r) => server.close(r));
    }
  }

  it('an idempotent request still in progress (409) is unknown, not rejected', async () => {
    expect(
      await answered(
        409,
        '{"code":"IDEMPOTENT_REQUEST_PROCESSING","message":"처리 중"}',
      ),
    ).toEqual({ ok: false, kind: 'unknown', reason: 'server' });
  });

  it('another 409 stays rejected', async () => {
    expect(
      await answered(409, '{"code":"ALREADY_PROCESSED_PAYMENT","message":"x"}'),
    ).toMatchObject({ ok: false, kind: 'rejected', status: 409 });
  });

  it.each([
    [401, 'UNAUTHORIZED_KEY'],
    [403, 'API_KEY_ACCESS_DENIED'],
    [400, 'INVALID_API_KEY'],
    [403, 'INCORRECT_BASIC_AUTH_FORMAT'],
  ])(
    'our key being refused (%i %s) is unknown, not a rejected payment',
    async (status, code) => {
      expect(
        await answered(status, `{"code":"${code}","message":"x"}`),
      ).toEqual({ ok: false, kind: 'unknown', reason: 'config' });
    },
  );

  it('another 403 stays rejected', async () => {
    expect(
      await answered(403, '{"code":"FORBIDDEN_REQUEST","message":"x"}'),
    ).toMatchObject({ ok: false, kind: 'rejected', status: 403 });
  });

  it('a 429 is unknown', async () => {
    expect(
      await answered(429, '{"code":"TOO_MANY_REQUESTS","message":"x"}'),
    ).toEqual({ ok: false, kind: 'unknown', reason: 'server' });
  });

  it.each([
    [
      'no paymentKey',
      { orderId: 'sq-order-9', status: 'DONE', totalAmount: 100 },
    ],
    [
      'no status',
      { paymentKey: 'pk', orderId: 'sq-order-9', totalAmount: 100 },
    ],
    [
      'a string amount',
      {
        paymentKey: 'pk',
        orderId: 'sq-order-9',
        status: 'DONE',
        totalAmount: '100',
      },
    ],
  ])('a 2xx body with %s is unknown', async (_name, body) => {
    expect(await answered(200, JSON.stringify(body))).toEqual({
      ok: false,
      kind: 'unknown',
      reason: 'server',
    });
  });

  it('cancel passes amount, reason and the idempotency key', async () => {
    const paymentKey = toss.approve('sq-order-4', 1000);
    await client.confirm({ paymentKey, orderId: 'sq-order-4', amount: 1000 });
    const res = await client.cancel(paymentKey, {
      amount: 400,
      reason: '고객 요청',
      idempotencyKey: 'refund-key-1',
    });
    expect(res).toMatchObject({
      ok: true,
      value: {
        status: 'PARTIAL_CANCELED',
        balanceAmount: 600,
        cancels: [{ cancelAmount: 400, cancelReason: '고객 요청' }],
      },
    });
    expect(toss.calls.at(-1)).toMatchObject({
      method: 'POST',
      path: `/v1/payments/${paymentKey}/cancel`,
      idempotencyKey: 'refund-key-1',
      body: { cancelAmount: 400, cancelReason: '고객 요청' },
    });
  });
});
