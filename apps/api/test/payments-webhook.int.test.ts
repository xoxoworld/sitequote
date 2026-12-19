import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PaymentsReconcileService } from '../src/payments/payments-reconcile.service.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { resetDb } from './helpers/db.js';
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

const statusChanged = (data: object) => ({
  eventType: 'PAYMENT_STATUS_CHANGED',
  createdAt: new Date().toISOString(),
  data,
});

describe('Toss webhook', () => {
  let t: PaymentsApp;
  let fake: FakeToss;
  let prisma: PrismaService;
  let server: App;

  const hook = (body: unknown) =>
    request(server)
      .post('/v1/webhooks/toss')
      .send(body as object);
  const view = (token: string) =>
    request(server).get(`/v1/public/links/${token}`);
  const tossCalls = () => fake.calls.filter((c) => c.path !== '/__approve');
  const completedNotifications = () =>
    prisma.notification.count({ where: { kind: 'payment_completed' } });

  beforeAll(async () => {
    t = await startPaymentsApp();
    ({ fake, prisma, server } = t);
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  it('an unknown orderId is 200 and asks Toss nothing', async () => {
    const res = await hook(
      statusChanged({
        orderId: 'sq-aaaaaaaaaaaaaaaaaaaaaaaa',
        paymentKey: 'pk_x',
        status: 'DONE',
      }),
    ).expect(200);
    expect(res.body).toEqual({ ok: true });
    expect(tossCalls()).toHaveLength(0);
    expect(await prisma.payment.count()).toBe(0);
  });

  it('another event type or a body without the hints is 200 and changes nothing', async () => {
    const { orderId, paymentKey } = await authorised(server, fake);
    fake.payments.get(paymentKey)!.status = 'DONE';
    for (const body of [
      {
        eventType: 'DEPOSIT_CALLBACK',
        data: { orderId, paymentKey, status: 'DONE' },
      },
      { eventType: 'PAYMENT_STATUS_CHANGED', data: { orderId } },
      { eventType: 'PAYMENT_STATUS_CHANGED', data: 'x' },
      { eventType: 'PAYMENT_STATUS_CHANGED' },
      [],
    ])
      expect((await hook(body).expect(200)).body).toEqual({ ok: true });
    expect(tossCalls()).toHaveLength(0);
    expect(
      (await prisma.payment.findUniqueOrThrow({ where: { orderId } })).status,
    ).toBe('ready');
  });

  it('forged webhook: DONE with a made-up paymentKey changes nothing (Toss does not know it)', async () => {
    const { orderId } = await authorised(server, fake);
    await hook(
      statusChanged({
        orderId,
        paymentKey: 'pk_forged',
        status: 'DONE',
        totalAmount: DEPOSIT,
      }),
    ).expect(200);
    expect(tossCalls().map((c) => c.path)).toEqual(['/v1/payments/pk_forged']);
    expect(
      await prisma.payment.findUniqueOrThrow({ where: { orderId } }),
    ).toMatchObject({ status: 'ready', paymentKey: null });
    expect(await completedNotifications()).toBe(0);
    expect(
      await prisma.auditLog.count({
        where: { action: { startsWith: 'payment.' } },
      }),
    ).toBe(0);
  });

  it("forged webhook: Toss still reports READY for the order's real paymentKey → unchanged", async () => {
    const { orderId, paymentKey } = await authorised(server, fake);
    await hook(statusChanged({ orderId, paymentKey, status: 'DONE' })).expect(
      200,
    );
    expect(
      await prisma.payment.findUniqueOrThrow({ where: { orderId } }),
    ).toMatchObject({ status: 'ready', paymentKey: null });
  });

  it('after a timed-out confirm the webhook settles it: done, notified once however often it comes', async () => {
    const { token, orderId, paymentKey } = await timedOutConfirm(server, fake);
    const body = statusChanged({ orderId, paymentKey, status: 'DONE' });
    await hook(body).expect(200);
    expect(
      await prisma.payment.findUniqueOrThrow({ where: { orderId } }),
    ).toMatchObject({ status: 'done', paymentKey });
    expect((await view(token).expect(200)).body.payment.status).toBe('paid');
    expect(await completedNotifications()).toBe(2);
    expect(
      await prisma.auditLog.count({ where: { action: 'payment.reconciled' } }),
    ).toBe(1);

    await hook(body).expect(200);
    expect(await completedNotifications()).toBe(2);
    expect(
      await prisma.auditLog.count({ where: { action: 'payment.completed' } }),
    ).toBe(1);
  });

  it('a body whose orderId is not the order Toss reports for the paymentKey changes neither', async () => {
    const mine = await timedOutConfirm(server, fake);
    const other = await timedOutConfirm(server, fake);
    // Our order, someone else's (approved) payment.
    await hook(
      statusChanged({ orderId: mine.orderId, paymentKey: other.paymentKey }),
    ).expect(200);
    expect(
      (
        await prisma.payment.findMany({
          where: { orderId: { in: [mine.orderId, other.orderId] } },
        })
      ).map((p) => p.status),
    ).toEqual(['confirming', 'confirming']);
    expect(await completedNotifications()).toBe(0);
  });

  it('late duplicate: the first order, closed and then reported DONE, is refunded in full at Toss; the paid one stays', async () => {
    const reconcile = await reconcileService(t.app);
    // Order A: the confirm timed out and Toss never approved it in time; the sweep closes it.
    const a = await authorised(server, fake);
    fake.failNext('timeout');
    await confirmPayment(server, a.token, {
      paymentKey: a.paymentKey,
      orderId: a.orderId,
      amount: DEPOSIT,
    }).expect(202);
    const swept = await reconcile.run(new Date(Date.now() + 11 * MINUTE));
    expect(swept.aborted).toBe(1);
    expect(
      (
        await prisma.payment.findUniqueOrThrow({
          where: { orderId: a.orderId },
        })
      ).status,
    ).toBe('aborted');

    // Order B: the customer pays again.
    const b = (await openOrder(server, a.token).expect(200)).body as {
      orderId: string;
    };
    expect(b.orderId).not.toBe(a.orderId);
    const bKey = fake.approve(b.orderId, DEPOSIT);
    await confirmPayment(server, a.token, {
      paymentKey: bKey,
      orderId: b.orderId,
      amount: DEPOSIT,
    }).expect(200);
    expect(await completedNotifications()).toBe(2);

    // Then Toss reports A DONE after all.
    fake.payments.get(a.paymentKey)!.status = 'DONE';
    fake.calls.length = 0;
    const late = statusChanged({
      orderId: a.orderId,
      paymentKey: a.paymentKey,
      status: 'DONE',
    });
    await hook(late).expect(200);

    const cancels = () =>
      fake.calls.filter(
        (c) => c.path === `/v1/payments/${a.paymentKey}/cancel`,
      );
    expect(cancels()).toEqual([
      {
        method: 'POST',
        path: `/v1/payments/${a.paymentKey}/cancel`,
        idempotencyKey: `dup-${a.paymentKey}`,
        body: { cancelAmount: DEPOSIT, cancelReason: '중복 결제 자동 환불' },
      },
    ]);
    expect(fake.payments.get(a.paymentKey)).toMatchObject({
      status: 'CANCELED',
      balanceAmount: 0,
    });
    expect(
      await prisma.payment.findUniqueOrThrow({ where: { orderId: a.orderId } }),
    ).toMatchObject({ status: 'aborted', paymentKey: a.paymentKey });
    expect(
      await prisma.payment.findUniqueOrThrow({ where: { orderId: b.orderId } }),
    ).toMatchObject({ status: 'done', paymentKey: bKey });
    expect((await view(a.token).expect(200)).body.payment).toMatchObject({
      status: 'paid',
      refundedAmount: 0,
    });
    expect(await prisma.paymentRefund.count()).toBe(0);
    expect(await completedNotifications()).toBe(2);
    expect(
      await prisma.auditLog.count({
        where: {
          action: 'payment.reconciled',
          targetId: (await rowOf(a.orderId)).id,
        },
      }),
    ).toBeGreaterThanOrEqual(2); // aborted by the sweep, then the duplicate

    // The cancel's answer got lost and Toss still says DONE: the next webhook sends the same
    // key again, and Toss answers with the first response (no second cancel).
    fake.payments.get(a.paymentKey)!.status = 'DONE';
    await hook(late).expect(200);
    expect(cancels().map((c) => c.idempotencyKey)).toEqual([
      `dup-${a.paymentKey}`,
      `dup-${a.paymentKey}`,
    ]);
    expect(fake.payments.get(a.paymentKey)!.cancels).toHaveLength(1);
    expect(
      (
        await prisma.payment.findUniqueOrThrow({
          where: { orderId: b.orderId },
        })
      ).status,
    ).toBe('done');

    // Toss reports A CANCELED: that cancel is ours, never a refund (made at Toss or otherwise).
    fake.payments.get(a.paymentKey)!.status = 'CANCELED';
    await hook(late).expect(200);
    expect(await rowOf(a.orderId)).toMatchObject({
      status: 'aborted',
      lastError: 'DUPLICATE_REFUNDED',
    });
    expect(await prisma.paymentRefund.count()).toBe(0);
    expect(
      await prisma.notification.count({ where: { kind: 'payment_refunded' } }),
    ).toBe(0);
  });

  it('a duplicate whose auto-refund failed is re-sent by the sweep with the same key, then left alone', async () => {
    const reconcile = await reconcileService(t.app);
    const a = await authorised(server, fake);
    const first = await rowOf(a.orderId);
    await prisma.payment.update({
      where: { id: first.id },
      data: { status: 'aborted' },
    });
    const b = (await openOrder(server, a.token).expect(200)).body as {
      orderId: string;
    };
    const bKey = fake.approve(b.orderId, DEPOSIT);
    await confirmPayment(server, a.token, {
      paymentKey: bKey,
      orderId: b.orderId,
      amount: DEPOSIT,
    }).expect(200);
    fake.payments.get(a.paymentKey)!.status = 'DONE';
    fake.failNext('server', '/cancel');
    await hook(
      statusChanged({ orderId: a.orderId, paymentKey: a.paymentKey }),
    ).expect(200);
    expect(fake.payments.get(a.paymentKey)!.status).toBe('DONE');

    fake.calls.length = 0;
    const res = await reconcile.run(new Date());
    expect(res.refunds).toBe(1);
    expect(
      fake.calls
        .filter((c) => c.path.endsWith('/cancel'))
        .map((c) => c.idempotencyKey),
    ).toEqual([`dup-${a.paymentKey}`]);
    expect(fake.payments.get(a.paymentKey)!.status).toBe('CANCELED');

    fake.calls.length = 0;
    expect(await reconcile.run(new Date())).toEqual({
      confirmed: 0,
      aborted: 0,
      expired: 0,
      refunds: 0,
    });
    expect(fake.calls).toHaveLength(0);
  });

  /** A: closed (aborted) but approved at Toss after all. B: paid, unless `payB` is false. */
  async function lateDoneOnClosedOrder(payB: boolean) {
    const a = await authorised(server, fake);
    await prisma.payment.update({
      where: { orderId: a.orderId },
      data: { status: 'aborted' },
    });
    let bOrderId: string | null = null;
    if (payB) {
      bOrderId = (
        (await openOrder(server, a.token).expect(200)).body as {
          orderId: string;
        }
      ).orderId;
      const bKey = fake.approve(bOrderId, DEPOSIT);
      await confirmPayment(server, a.token, {
        paymentKey: bKey,
        orderId: bOrderId,
        amount: DEPOSIT,
      }).expect(200);
    }
    fake.payments.get(a.paymentKey)!.status = 'DONE';
    fake.calls.length = 0;
    return { a, bOrderId };
  }

  for (const kind of ['timeout', 'server'] as const)
    it(`a lookup that fails (${kind}) is 503 so Toss sends it again; the retry cancels the late duplicate`, async () => {
      const { a, bOrderId } = await lateDoneOnClosedOrder(true);
      const body = statusChanged({
        orderId: a.orderId,
        paymentKey: a.paymentKey,
        status: 'DONE',
      });
      fake.failNext(kind, `/v1/payments/${a.paymentKey}`);
      const res = await hook(body).expect(503);
      expect(res.body).toEqual({ ok: false });
      expect(await rowOf(a.orderId)).toMatchObject({
        status: 'aborted',
        paymentKey: null,
      });
      expect(fake.calls.filter((c) => c.path.endsWith('/cancel'))).toEqual([]);

      await hook(body).expect(200);
      expect(
        fake.calls
          .filter((c) => c.path.endsWith('/cancel'))
          .map((c) => c.idempotencyKey),
      ).toEqual([`dup-${a.paymentKey}`]);
      expect(fake.payments.get(a.paymentKey)!.status).toBe('CANCELED');
      expect((await rowOf(bOrderId!)).status).toBe('done');
    });

  it('a lookup that fails is 503; the retry makes the late DONE paid when nothing else is', async () => {
    const { a } = await lateDoneOnClosedOrder(false);
    const body = statusChanged({
      orderId: a.orderId,
      paymentKey: a.paymentKey,
    });
    fake.failNext('timeout');
    await hook(body).expect(503);
    expect((await rowOf(a.orderId)).status).toBe('aborted');
    await hook(body).expect(200);
    expect(await rowOf(a.orderId)).toMatchObject({
      status: 'done',
      paymentKey: a.paymentKey,
    });
    expect(await completedNotifications()).toBe(2);
  });

  async function rowOf(orderId: string) {
    return prisma.payment.findUniqueOrThrow({ where: { orderId } });
  }
});

async function reconcileService(app: INestApplication) {
  const { PaymentsReconcileService: S } =
    await import('../src/payments/payments-reconcile.service.js');
  return app.get<PaymentsReconcileService>(S);
}

describe('Toss webhook with payments off', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let server: App;

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp({
      SIGNUP_ENABLED: 'true',
      TOSS_CLIENT_KEY: '',
      TOSS_SECRET_KEY: '',
    }));
    server = app.getHttpServer();
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });
  beforeEach(() => resetDb());

  it('answers 200 and does nothing', async () => {
    await acceptedQuote(server);
    const res = await request(server)
      .post('/v1/webhooks/toss')
      .send(
        statusChanged({
          orderId: 'sq-aaaaaaaaaaaaaaaaaaaaaaaa',
          paymentKey: 'pk_x',
        }),
      )
      .expect(200);
    expect(res.body).toEqual({ ok: true });
  });
});
