import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PaymentsReconcileService } from '../src/payments/payments-reconcile.service.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import {
  authorised,
  confirmPayment,
  DEPOSIT,
  openOrder,
  startPaymentsApp,
  timedOutConfirm,
  type PaymentsApp,
} from './helpers/payments.js';
import { acceptedQuote } from './helpers/quotes.js';
import type { FakeToss } from './fake-toss.mjs';

const MINUTE = 60_000;
const later = (minutes: number) => new Date(Date.now() + minutes * MINUTE);
const NONE = { confirmed: 0, aborted: 0, expired: 0, refunds: 0 };

describe('payments reconcile', () => {
  let t: PaymentsApp;
  let fake: FakeToss;
  let prisma: PrismaService;
  let server: App;
  let reconcile: PaymentsReconcileService;

  const view = (token: string) =>
    request(server).get(`/v1/public/links/${token}`);
  const statusOf = async (orderId: string) =>
    (await prisma.payment.findUniqueOrThrow({ where: { orderId } })).status;
  const lookups = () =>
    fake.calls.filter((c) => c.path.startsWith('/v1/payments/orders/'));
  const confirmCalls = () =>
    fake.calls.filter((c) => c.path === '/v1/payments/confirm');

  /** A confirm that timed out with Toss holding nothing for the order. */
  async function confirmingWithNothingAtToss() {
    const a = await timedOutConfirm(server, fake);
    fake.payments.delete(a.paymentKey);
    return a;
  }

  beforeAll(async () => {
    t = await startPaymentsApp();
    ({ fake, prisma, server } = t);
    const { PaymentsReconcileService: S } =
      await import('../src/payments/payments-reconcile.service.js');
    reconcile = t.app.get<PaymentsReconcileService>(S);
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  it('timeout then reconcile: Toss approved, no webhook came → done and notified, without a second confirm', async () => {
    const { token, orderId, paymentKey } = await timedOutConfirm(server, fake);
    fake.calls.length = 0;

    expect(await reconcile.run(later(1))).toEqual(NONE);
    expect(lookups()).toHaveLength(0);

    expect(await reconcile.run(later(3))).toEqual({ ...NONE, confirmed: 1 });
    expect(lookups().map((c) => c.path)).toEqual([
      `/v1/payments/orders/${orderId}`,
    ]);
    expect(confirmCalls()).toHaveLength(0);
    expect(
      await prisma.payment.findUniqueOrThrow({ where: { orderId } }),
    ).toMatchObject({ status: 'done', paymentKey });
    expect((await view(token).expect(200)).body.payment.status).toBe('paid');
    expect(
      await prisma.notification.count({ where: { kind: 'payment_completed' } }),
    ).toBe(2);
    expect(
      await prisma.auditLog.count({ where: { action: 'payment.reconciled' } }),
    ).toBe(1);

    expect(await reconcile.run(later(8))).toEqual(NONE);
  });

  it('a confirming order Toss has nothing for stays until 10 minutes, then is aborted and can be paid anew', async () => {
    const { token, orderId } = await confirmingWithNothingAtToss();

    expect(await reconcile.run(later(5))).toEqual(NONE);
    expect(await statusOf(orderId)).toBe('confirming');

    expect(await reconcile.run(later(11))).toEqual({ ...NONE, aborted: 1 });
    expect(
      await prisma.payment.findUniqueOrThrow({ where: { orderId } }),
    ).toMatchObject({ status: 'aborted', lastError: 'NOT_FOUND_PAYMENT' });
    expect(confirmCalls()).toHaveLength(1); // the customer's, never re-sent
    expect((await view(token).expect(200)).body.payment.status).toBe('unpaid');
    expect((await openOrder(server, token).expect(200)).body.orderId).not.toBe(
      orderId,
    );
    expect(
      await prisma.auditLog.count({ where: { action: 'payment.reconciled' } }),
    ).toBe(1);
  });

  it('a confirming order Toss still holds unapproved (READY) is aborted after 10 minutes', async () => {
    const a = await authorised(server, fake);
    fake.failNext('timeout');
    await confirmPayment(server, a.token, {
      paymentKey: a.paymentKey,
      orderId: a.orderId,
      amount: DEPOSIT,
    }).expect(202);
    expect(await reconcile.run(later(11))).toEqual({ ...NONE, aborted: 1 });
    expect(
      await prisma.payment.findUniqueOrThrow({ where: { orderId: a.orderId } }),
    ).toMatchObject({ status: 'aborted', lastError: 'READY' });
  });

  it('never closes an order while Toss does not answer', async () => {
    const { orderId } = await confirmingWithNothingAtToss();
    fake.failNext('server');
    expect(await reconcile.run(later(11))).toEqual(NONE);
    expect(await statusOf(orderId)).toBe('confirming');
  });

  it('a ready order older than 30 minutes with no Toss payment is expired; one Toss holds stays', async () => {
    const plain = await acceptedQuote(server);
    const unused = (await openOrder(server, plain.token).expect(200)).body
      .orderId as string;
    const held = await authorised(server, fake);

    expect(await reconcile.run(later(29))).toEqual(NONE);
    expect(await statusOf(unused)).toBe('ready');

    expect(await reconcile.run(later(31))).toEqual({ ...NONE, expired: 1 });
    expect(await statusOf(unused)).toBe('expired');
    expect(await statusOf(held.orderId)).toBe('ready');
    expect((await view(plain.token).expect(200)).body.payment.status).toBe(
      'unpaid',
    );
    expect(
      (await openOrder(server, plain.token).expect(200)).body.orderId,
    ).not.toBe(unused);
  });

  it('two runs at once: one does the work, the other skips and returns all zeros', async () => {
    await timedOutConfirm(server, fake);
    await timedOutConfirm(server, fake);
    fake.calls.length = 0;
    const results = await Promise.all([
      reconcile.run(later(3)),
      reconcile.run(later(3)),
    ]);
    expect(results).toEqual(
      expect.arrayContaining([NONE, { ...NONE, confirmed: 2 }]),
    );
    expect(lookups()).toHaveLength(2);
    expect(
      await prisma.notification.count({ where: { kind: 'payment_completed' } }),
    ).toBe(4);
  });
});
