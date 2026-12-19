import { startFakeToss, type FakeToss } from './fake-toss.mjs';

describe('fake Toss', () => {
  let toss: FakeToss;
  beforeEach(async () => {
    toss = await startFakeToss();
  });
  afterEach(() => toss.close());

  const post = (
    path: string,
    body: unknown,
    key?: string,
    signal?: AbortSignal,
  ) =>
    fetch(`${toss.url}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(key ? { 'idempotency-key': key } : {}),
      },
      body: JSON.stringify(body),
      signal,
    });

  it('confirms an approved payment when order and amount match', async () => {
    const paymentKey = toss.approve('sq-order', 1000);
    const res = await post('/v1/payments/confirm', {
      paymentKey,
      orderId: 'sq-order',
      amount: 1000,
    });
    expect(res.status).toBe(200);
    const payment = await res.json();
    expect(payment).toMatchObject({
      paymentKey,
      orderId: 'sq-order',
      status: 'DONE',
      totalAmount: 1000,
      balanceAmount: 1000,
      cancels: [],
    });
    expect(payment.approvedAt).toEqual(expect.any(String));
    expect(payment.receipt.url).toEqual(expect.any(String));
  });

  it('rejects a confirm whose amount differs from the approval', async () => {
    const paymentKey = toss.approve('sq-order', 1000);
    const res = await post('/v1/payments/confirm', {
      paymentKey,
      orderId: 'sq-order',
      amount: 999,
    });
    expect(res.status).toBe(400);
    expect(toss.payments.get(paymentKey)?.status).toBe('READY');
  });

  it('answers a repeated Idempotency-Key with the first response', async () => {
    const paymentKey = toss.approve('sq-order', 1000);
    const body = { paymentKey, orderId: 'sq-order', amount: 1000 };
    const first = await (await post('/v1/payments/confirm', body, 'k1')).json();
    const second = await (
      await post('/v1/payments/confirm', body, 'k1')
    ).json();
    expect(second).toEqual(first);
    expect(toss.calls).toHaveLength(2);
    expect(toss.calls[0]).toMatchObject({
      method: 'POST',
      path: '/v1/payments/confirm',
      idempotencyKey: 'k1',
    });
  });

  it('cancels in parts: PARTIAL_CANCELED, then CANCELED', async () => {
    const paymentKey = toss.approve('sq-order', 100);
    await post('/v1/payments/confirm', {
      paymentKey,
      orderId: 'sq-order',
      amount: 100,
    });
    const part = await (
      await post(
        `/v1/payments/${paymentKey}/cancel`,
        { cancelAmount: 40, cancelReason: 'a' },
        'c1',
      )
    ).json();
    expect(part).toMatchObject({
      status: 'PARTIAL_CANCELED',
      balanceAmount: 60,
    });
    const rest = await (
      await post(
        `/v1/payments/${paymentKey}/cancel`,
        { cancelAmount: 60, cancelReason: 'b' },
        'c2',
      )
    ).json();
    expect(rest).toMatchObject({ status: 'CANCELED', balanceAmount: 0 });
    expect(
      rest.cancels.map((c: { cancelAmount: number }) => c.cancelAmount),
    ).toEqual([40, 60]);
  });

  it('looks payments up by key and by order id; unknown is 404', async () => {
    const paymentKey = toss.approve('sq-order', 100);
    const byKey = await fetch(`${toss.url}/v1/payments/${paymentKey}`);
    expect((await byKey.json()).orderId).toBe('sq-order');
    const byOrder = await fetch(`${toss.url}/v1/payments/orders/sq-order`);
    expect((await byOrder.json()).paymentKey).toBe(paymentKey);
    const missing = await fetch(`${toss.url}/v1/payments/orders/nope`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: 'NOT_FOUND_PAYMENT' });
  });

  it('cancelExternally adds a cancel without an API call', async () => {
    const paymentKey = toss.approve('sq-order', 100);
    await post('/v1/payments/confirm', {
      paymentKey,
      orderId: 'sq-order',
      amount: 100,
    });
    const before = toss.calls.length;
    toss.cancelExternally(paymentKey, 30, '고객 요청');
    expect(toss.calls).toHaveLength(before);
    expect(toss.payments.get(paymentKey)).toMatchObject({
      status: 'PARTIAL_CANCELED',
      balanceAmount: 70,
      cancels: [{ cancelAmount: 30, cancelReason: '고객 요청' }],
    });
  });

  it('failNext fails only the next request', async () => {
    toss.failNext('reject');
    const rejected = await post('/v1/payments/confirm', { paymentKey: 'x' });
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toMatchObject({
      code: 'REJECT_CARD_COMPANY',
    });
    toss.failNext('server');
    expect((await fetch(`${toss.url}/v1/payments/orders/o`)).status).toBe(500);
    expect((await fetch(`${toss.url}/v1/payments/orders/o`)).status).toBe(404);
  });

  it('timeout leaves the request hanging, and close() does not wait for it', async () => {
    toss.failNext('timeout');
    const ctrl = new AbortController();
    const hung = post('/v1/payments/confirm', {}, undefined, ctrl.signal).then(
      () => 'answered',
      () => 'dropped',
    );
    await new Promise((r) => setTimeout(r, 100));
    const started = Date.now();
    await toss.close();
    expect(Date.now() - started).toBeLessThan(2000);
    expect(await hung).toBe('dropped');
    toss = await startFakeToss(); // for afterEach
  });
});
