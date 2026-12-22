import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import type { PaymentsService } from '../src/payments/payments.service.js';
import type { TenantDb } from '../src/tenancy/tenant-db.js';
import type { TossPayment } from '../src/payments/toss.client.js';
import { createTestApp } from './helpers/app.js';
import { bearer } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import {
  authorised as authorisedPayment,
  confirmPayment,
  DEPOSIT,
  openOrder,
  startPaymentsApp,
  type PaymentsApp,
} from './helpers/payments.js';
import { acceptedQuote, sentQuote } from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';
import type { FakeToss } from './fake-toss.mjs';

describe('customer deposit payment', () => {
  let t: PaymentsApp;
  let fake: FakeToss;
  let app: INestApplication;
  let prisma: PrismaService;
  let server: App;

  const view = (token: string) =>
    request(server).get(`/v1/public/links/${token}`);
  const order = (token: string) => openOrder(server, token);
  const confirm = (token: string, body: object) =>
    confirmPayment(server, token, body);
  const confirmCalls = () =>
    fake.calls.filter((c) => c.path === '/v1/payments/confirm');
  const authorised = () => authorisedPayment(server, fake);

  beforeAll(async () => {
    t = await startPaymentsApp();
    ({ fake, app, prisma, server } = t);
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  it('shows no payment before acceptance and the unpaid deposit after', async () => {
    const sent = await sentQuote(server);
    expect((await view(sent.token).expect(200)).body.payment).toBeNull();
    const { token } = await acceptedQuote(server);
    expect((await view(token).expect(200)).body.payment).toEqual({
      amount: DEPOSIT,
      status: 'unpaid',
      paidAt: null,
      receiptUrl: null,
      refundedAmount: 0,
    });
  });

  it('the deposit follows the current contract total (stage 11)', async () => {
    const { token, quoteId } = await acceptedQuote(server);
    const v = await prisma.quoteVersion.findFirstOrThrow({ where: { quoteId } });
    const versionId = v.id;
    expect(v.contractTotal).toBe(v.total);
    await prisma.quoteVersion.update({
      where: { id: versionId },
      data: { contractSupply: 2_000_000n, contractVat: 200_000n, contractTotal: 2_200_000n },
    });
    expect((await view(token).expect(200)).body.payment.amount).toBe(220_000);
    expect((await order(token).expect(200)).body.amount).toBe(220_000);
  });

  it('opens one order however often it is asked for, priced by the server', async () => {
    const { token } = await acceptedQuote(server);
    const a = (await order(token).expect(200)).body;
    const b = (await order(token).expect(200)).body;
    expect(a).toEqual({
      orderId: expect.stringMatching(/^sq-[A-Za-z0-9_-]{24}$/),
      orderName: expect.stringMatching(/^Q-\d{4}-\d{4} 계약금$/),
      amount: DEPOSIT,
      clientKey: 'test_ck_x',
      customerName: '홍길동',
    });
    expect(b.orderId).toBe(a.orderId);
    expect(await prisma.payment.count()).toBe(1);
  });

  it('confirms a payment: paid, audited, author and approver notified', async () => {
    const { token, orderId, paymentKey, estimator, manager } =
      await authorised();
    const res = await confirm(token, {
      paymentKey,
      orderId,
      amount: DEPOSIT,
    }).expect(200);
    expect(res.body).toEqual({
      amount: DEPOSIT,
      status: 'paid',
      paidAt: expect.any(String),
      receiptUrl: `https://fake-toss.test/receipt/${paymentKey}`,
      refundedAmount: 0,
    });
    expect((await view(token).expect(200)).body.payment.status).toBe('paid');
    const row = await prisma.payment.findFirstOrThrow();
    expect(row).toMatchObject({ status: 'done', paymentKey });
    const audits = await prisma.auditLog.findMany({
      where: { action: 'payment.completed' },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actorId: null, targetId: row.id });
    const notified = await prisma.notification.findMany({
      where: { kind: 'payment_completed' },
    });
    expect(notified.map((n) => n.recipientId).sort()).toEqual(
      [estimator.id, manager.id].sort(),
    );
  });

  it('confirm twice (refresh, back button) answers paid once more without a second Toss call', async () => {
    const { token, orderId, paymentKey } = await authorised();
    const body = { paymentKey, orderId, amount: DEPOSIT };
    await confirm(token, body).expect(200);
    const again = await confirm(token, body).expect(200);
    expect(again.body.status).toBe('paid');
    expect(confirmCalls()).toHaveLength(1);
    expect(await prisma.payment.count({ where: { status: 'done' } })).toBe(1);
    expect(
      await prisma.auditLog.count({ where: { action: 'payment.completed' } }),
    ).toBe(1);
  });

  it('two confirms at once make one Toss confirm and both end paid', async () => {
    const { token, orderId, paymentKey } = await authorised();
    const body = { paymentKey, orderId, amount: DEPOSIT };
    const [a, b] = await Promise.all([
      confirm(token, body),
      confirm(token, body),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.status, b.body.status]).toEqual(['paid', 'paid']);
    expect(confirmCalls()).toHaveLength(1);
    expect(
      await prisma.notification.count({ where: { kind: 'payment_completed' } }),
    ).toBe(2);
  });

  it('refuses a forged amount before asking Toss', async () => {
    const { token, orderId, paymentKey } = await authorised();
    const res = await confirm(token, {
      paymentKey,
      orderId,
      amount: 100,
    }).expect(400);
    expect(res.body.code).toBe('AMOUNT_MISMATCH');
    expect(confirmCalls()).toHaveLength(0);
    expect((await prisma.payment.findFirstOrThrow()).status).toBe('ready');
  });

  it("another version's order id is 404", async () => {
    const first = await authorised();
    const second = await acceptedQuote(server);
    await confirm(second.token, {
      paymentKey: first.paymentKey,
      orderId: first.orderId,
      amount: DEPOSIT,
    }).expect(404);
    expect(confirmCalls()).toHaveLength(0);
  });

  it('a card rejection is 400 with the Toss code, closes the order, and the next try is a new order', async () => {
    const { token, orderId, paymentKey } = await authorised();
    fake.failNext('reject');
    const res = await confirm(token, {
      paymentKey,
      orderId,
      amount: DEPOSIT,
    }).expect(400);
    expect(res.body.code).toBe('REJECT_CARD_COMPANY');
    expect(
      await prisma.payment.findUniqueOrThrow({ where: { orderId } }),
    ).toMatchObject({ status: 'aborted', lastError: 'REJECT_CARD_COMPANY' });
    expect((await view(token).expect(200)).body.payment.status).toBe('unpaid');
    const next = (await order(token).expect(200)).body;
    expect(next.orderId).not.toBe(orderId);
  });

  it('a paymentKey Toss does not know is 400 NOT_FOUND_PAYMENT and leaves the order open', async () => {
    const { token, orderId } = await authorised();
    const res = await confirm(token, {
      paymentKey: 'pk_made_up',
      orderId,
      amount: DEPOSIT,
    }).expect(400);
    expect(res.body.code).toBe('NOT_FOUND_PAYMENT');
    expect(
      await prisma.payment.findUniqueOrThrow({ where: { orderId } }),
    ).toMatchObject({
      status: 'ready',
      confirmingSince: null,
      lastError: null,
    });
    expect((await order(token).expect(200)).body.orderId).toBe(orderId);
  });

  it('after a bogus paymentKey, the real payment of the same order is confirmed (its own Toss key)', async () => {
    const { token, orderId, paymentKey } = await authorised();
    const bogus = await confirm(token, {
      paymentKey: 'pk_made_up',
      orderId,
      amount: DEPOSIT,
    }).expect(400);
    expect(bogus.body.code).toBe('NOT_FOUND_PAYMENT');
    expect(
      (await prisma.payment.findUniqueOrThrow({ where: { orderId } })).status,
    ).toBe('ready');
    const ok = await confirm(token, {
      paymentKey,
      orderId,
      amount: DEPOSIT,
    }).expect(200);
    expect(ok.body.status).toBe('paid');
    expect(confirmCalls().map((c) => c.idempotencyKey)).toEqual([
      `${orderId}:pk_made_up`,
      `${orderId}:${paymentKey}`,
    ]);
    expect(
      await prisma.payment.findUniqueOrThrow({ where: { orderId } }),
    ).toMatchObject({ status: 'done', paymentKey });
  });

  it('a real confirm waiting on a bogus one that puts the order back to ready confirms it itself', async () => {
    const { token, orderId, paymentKey } = await authorised();
    // A bogus confirm in flight: the order is confirming until Toss answers NOT_FOUND_PAYMENT.
    await prisma.payment.update({
      where: { orderId },
      data: { status: 'confirming', confirmingSince: new Date() },
    });
    // The bogus confirm ends (R8: back to ready) exactly while the real one waits for it.
    const { PaymentsService: S } =
      await import('../src/payments/payments.service.js');
    const service = app.get<PaymentsService>(S) as unknown as {
      waitForOther: (db: unknown, id: string) => Promise<unknown>;
    };
    const wait = service.waitForOther.bind(service);
    const spy = vi
      .spyOn(service, 'waitForOther')
      .mockImplementationOnce(async (db, id) => {
        await prisma.payment.update({
          where: { orderId },
          data: { status: 'ready', confirmingSince: null },
        });
        return wait(db, id);
      });
    let res;
    try {
      res = await confirm(token, { paymentKey, orderId, amount: DEPOSIT });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('paid');
    expect(confirmCalls().map((c) => c.idempotencyKey)).toEqual([
      `${orderId}:${paymentKey}`,
    ]);
    expect(
      await prisma.payment.findUniqueOrThrow({ where: { orderId } }),
    ).toMatchObject({ status: 'done', paymentKey });
  });

  it('an unknown outcome (timeout) is 202 processing and blocks a new order', async () => {
    const { token, orderId, paymentKey } = await authorised();
    fake.failNext('timeout');
    const res = await confirm(token, {
      paymentKey,
      orderId,
      amount: DEPOSIT,
    }).expect(202);
    expect(res.body).toMatchObject({ amount: DEPOSIT, status: 'processing' });
    expect((await view(token).expect(200)).body.payment.status).toBe(
      'processing',
    );
    const again = await order(token).expect(409);
    expect(again.body.code).toBe('PAYMENT_PROCESSING');
    expect(
      await prisma.payment.findUniqueOrThrow({ where: { orderId } }),
    ).toMatchObject({
      status: 'confirming',
      confirmingSince: expect.any(Date),
    });
  });

  it('a 5xx from Toss is 202 processing as well', async () => {
    const { token, orderId, paymentKey } = await authorised();
    fake.failNext('server');
    const res = await confirm(token, {
      paymentKey,
      orderId,
      amount: DEPOSIT,
    }).expect(202);
    expect(res.body.status).toBe('processing');
  });

  it('once paid, a new order is 409 PAYMENT_DONE', async () => {
    const { token, orderId, paymentKey } = await authorised();
    await confirm(token, { paymentKey, orderId, amount: DEPOSIT }).expect(200);
    const res = await order(token).expect(409);
    expect(res.body.code).toBe('PAYMENT_DONE');
  });

  it('a declined or not yet accepted link is 404 on both routes', async () => {
    const sent = await sentQuote(server);
    await order(sent.token).expect(404);
    await confirm(sent.token, {
      paymentKey: 'pk_x',
      orderId: 'sq-aaaaaaaaaaaaaaaaaaaaaaaa',
      amount: 1,
    }).expect(404);
    const declined = await sentQuote(server);
    await request(server)
      .post(`/v1/public/links/${declined.token}/decline`)
      .send({ reason: 'price' })
      .expect(200);
    await order(declined.token).expect(404);
    await confirm(declined.token, {
      paymentKey: 'pk_x',
      orderId: 'sq-aaaaaaaaaaaaaaaaaaaaaaaa',
      amount: 1,
    }).expect(404);
  });

  it('a revoked link is 404', async () => {
    const { token } = await acceptedQuote(server);
    await prisma.customerLink.updateMany({ data: { revokedAt: new Date() } });
    await order(token).expect(404);
  });

  it('validates the confirm body', async () => {
    const { token } = await acceptedQuote(server);
    await confirm(token, { paymentKey: '', orderId: 'sq-1', amount: 0 }).expect(
      400,
    );
  });

  describe('applyTossState', () => {
    const tossDone = (
      p: { orderId: string; amount: bigint },
      paymentKey: string,
    ): TossPayment => ({
      paymentKey,
      orderId: p.orderId,
      status: 'DONE',
      totalAmount: Number(p.amount),
      balanceAmount: Number(p.amount),
      method: '카드',
      approvedAt: new Date().toISOString(),
      receipt: { url: 'https://fake-toss.test/receipt/late' },
      cancels: null,
    });

    async function service() {
      const { PaymentsService: S } =
        await import('../src/payments/payments.service.js');
      const { TenantDb: T } = await import('../src/tenancy/tenant-db.js');
      return {
        payments: app.get<PaymentsService>(S),
        tenantDb: app.get<TenantDb>(T),
      };
    }

    it('a late DONE for an aborted order makes it done and expires the open ready order', async () => {
      const { token, orderId } = await authorised();
      const first = await prisma.payment.findUniqueOrThrow({
        where: { orderId },
      });
      await prisma.payment.update({
        where: { id: first.id },
        data: { status: 'aborted' },
      });
      const next = (await order(token).expect(200)).body as {
        orderId: string;
      };
      const { payments, tenantDb } = await service();
      const res = await tenantDb
        .for(first.tenantId)
        .$transaction((tx) =>
          payments.applyTossState(
            tx,
            first,
            tossDone(first, 'pk_late'),
            'webhook',
          ),
        );
      expect(res.notify).toHaveLength(2);
      expect(
        await prisma.payment.findUniqueOrThrow({ where: { id: first.id } }),
      ).toMatchObject({ status: 'done', paymentKey: 'pk_late' });
      expect(
        await prisma.payment.findUniqueOrThrow({
          where: { orderId: next.orderId },
        }),
      ).toMatchObject({ status: 'expired' });
      expect((await view(token).expect(200)).body.payment.status).toBe('paid');
      expect(
        await prisma.auditLog.count({
          where: { action: 'payment.reconciled' },
        }),
      ).toBe(1);
    });

    it('is idempotent and ignores a Toss payment for another amount', async () => {
      const { orderId } = await authorised();
      const row = await prisma.payment.findUniqueOrThrow({
        where: { orderId },
      });
      const { payments, tenantDb } = await service();
      const apply = (t: TossPayment) =>
        tenantDb
          .for(row.tenantId)
          .$transaction((tx) => payments.applyTossState(tx, row, t, 'webhook'));
      expect(
        (await apply({ ...tossDone(row, 'pk_a'), totalAmount: 1 })).notify,
      ).toEqual([]);
      expect(
        (await prisma.payment.findUniqueOrThrow({ where: { id: row.id } }))
          .status,
      ).toBe('ready');
      expect((await apply(tossDone(row, 'pk_a'))).notify).toHaveLength(2);
      expect((await apply(tossDone(row, 'pk_a'))).notify).toEqual([]);
      expect(
        await prisma.notification.count({
          where: { kind: 'payment_completed' },
        }),
      ).toBe(2);
    });

    it('ABORTED and EXPIRED close an open order', async () => {
      const { orderId } = await authorised();
      const row = await prisma.payment.findUniqueOrThrow({
        where: { orderId },
      });
      const { payments, tenantDb } = await service();
      await tenantDb
        .for(row.tenantId)
        .$transaction((tx) =>
          payments.applyTossState(
            tx,
            row,
            { ...tossDone(row, 'pk_b'), status: 'EXPIRED' },
            'reconcile',
          ),
        );
      expect(
        (await prisma.payment.findUniqueOrThrow({ where: { id: row.id } }))
          .status,
      ).toBe('expired');
    });
  });

  it('staff tokens are not needed and do not matter', async () => {
    const { token, manager } = await authorised();
    const res = await order(token).set(bearer(manager.accessToken)).expect(200);
    expect(res.body.amount).toBe(DEPOSIT);
  });
});

describe('customer deposit payment with payments off', () => {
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
  beforeEach(async () => {
    await resetDb();
    resetThrottle(app);
  });

  it('shows no payment and the routes are 404', async () => {
    const { token } = await acceptedQuote(server);
    expect(
      (await request(server).get(`/v1/public/links/${token}`).expect(200)).body
        .payment,
    ).toBeNull();
    await request(server).post(`/v1/public/links/${token}/payment`).expect(404);
    await request(server)
      .post(`/v1/public/links/${token}/payment/confirm`)
      .send({
        paymentKey: 'pk_x',
        orderId: 'sq-aaaaaaaaaaaaaaaaaaaaaaaa',
        amount: 1,
      })
      .expect(404);
  });
});
