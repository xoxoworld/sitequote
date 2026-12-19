import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PaymentsReconcileService } from '../src/payments/payments-reconcile.service.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { bearer, signUp } from './helpers/auth.js';
import {
  authorised,
  confirmPayment,
  startPaymentsApp,
  timedOutConfirm,
  type PaymentsApp,
} from './helpers/payments.js';
import { createQuote, sentQuote } from './helpers/quotes.js';
import type { FakeToss } from './fake-toss.mjs';

const MINUTE = 60_000;
const later = (minutes: number) => new Date(Date.now() + minutes * MINUTE);

// 5,000,000 + 10% VAT = 5,500,000 → deposit 550,000.
const BIG_ITEMS = [
  { name: '공사', unit: '식', quantity: '1', unitPrice: 5_000_000 },
];
const PAID = 550_000;

const statusChanged = (data: object) => ({
  eventType: 'PAYMENT_STATUS_CHANGED',
  createdAt: new Date().toISOString(),
  data,
});

describe('staff deposit view and refunds', () => {
  let t: PaymentsApp;
  let fake: FakeToss;
  let prisma: PrismaService;
  let server: App;
  let reconcile: PaymentsReconcileService;

  const refund = (
    token: string,
    quoteId: string,
    body: object,
    key: string | null = randomUUID(),
  ) => {
    const req = request(server)
      .post(`/v1/quotes/${quoteId}/versions/1/payment/refunds`)
      .set(bearer(token));
    return (key === null ? req : req.set('Idempotency-Key', key)).send(body);
  };
  const versionView = async (token: string, quoteId: string) =>
    (
      await request(server)
        .get(`/v1/quotes/${quoteId}/versions/1`)
        .set(bearer(token))
        .expect(200)
    ).body;
  const cancels = () => fake.calls.filter((c) => c.path.endsWith('/cancel'));
  const audits = (action: string) =>
    prisma.auditLog.count({ where: { action } });
  const refundedTo = (recipientId: string) =>
    prisma.notification.count({
      where: { kind: 'payment_refunded', recipientId },
    });
  const paymentOf = (orderId: string) =>
    prisma.payment.findUniqueOrThrow({ where: { orderId } });

  /** An accepted quote whose 550,000 won deposit is paid. */
  async function paid() {
    const a = await authorised(server, fake, { items: BIG_ITEMS });
    await confirmPayment(server, a.token, {
      paymentKey: a.paymentKey,
      orderId: a.orderId,
      amount: PAID,
    }).expect(200);
    fake.calls.length = 0;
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

  it('an owner refunds part, then the rest: audited, the author and approver are told, the actor is not', async () => {
    const a = await paid();
    const ownerName = (
      await prisma.user.findUniqueOrThrow({ where: { id: a.owner.id } })
    ).name;
    const key = randomUUID();

    const first = await refund(
      a.owner.accessToken,
      a.quoteId,
      { amount: 300_000, reason: '일정 변경' },
      key,
    ).expect(201);
    expect(first.body).toMatchObject({
      amount: PAID,
      status: 'partially_refunded',
      refundedAmount: 300_000,
      refunds: [
        {
          amount: 300_000,
          reason: '일정 변경',
          source: 'staff',
          actorName: ownerName,
          status: 'done',
          error: null,
        },
      ],
    });
    expect(cancels()).toHaveLength(1);
    expect(cancels()[0]).toMatchObject({
      path: `/v1/payments/${a.paymentKey}/cancel`,
      idempotencyKey: key,
      body: { cancelAmount: 300_000, cancelReason: '일정 변경' },
    });
    const view = await versionView(a.owner.accessToken, a.quoteId);
    expect(view.allowedActions).toContain('refund');
    expect(view.deposit.refundedAmount).toBe(300_000);

    const rest = await refund(a.manager.accessToken, a.quoteId, {
      amount: 250_000,
      reason: '계약 취소',
    }).expect(201);
    expect(rest.body.status).toBe('refunded');
    expect(rest.body.refundedAmount).toBe(PAID);
    expect(rest.body.refunds.map((r: { amount: number }) => r.amount)).toEqual([
      300_000, 250_000,
    ]);
    expect(await paymentOf(a.orderId)).toMatchObject({
      status: 'refunded',
      refundedAmount: BigInt(PAID),
    });
    expect(
      (await versionView(a.owner.accessToken, a.quoteId)).allowedActions,
    ).not.toContain('refund');

    expect(await audits('payment.refund_requested')).toBe(2);
    expect(await audits('payment.refunded')).toBe(2);
    // The estimator wrote the version, the manager approved it.
    expect(await refundedTo(a.estimator.id)).toBe(2);
    expect(await refundedTo(a.manager.id)).toBe(1); // not for their own refund
    expect(await refundedTo(a.owner.id)).toBe(0);

    await refund(a.owner.accessToken, a.quoteId, {
      amount: 1,
      reason: '더',
    }).expect(422);
  });

  it('the same Idempotency-Key twice is the same refund and one cancel at Toss', async () => {
    const a = await paid();
    const key = randomUUID();
    const body = { amount: 100_000, reason: '부분 환불' };
    const one = await refund(a.owner.accessToken, a.quoteId, body, key).expect(
      201,
    );
    const two = await refund(a.owner.accessToken, a.quoteId, body, key).expect(
      201,
    );
    expect(two.body).toEqual(one.body);
    expect(cancels()).toHaveLength(1);
    expect(await prisma.paymentRefund.count()).toBe(1);
    expect((await paymentOf(a.orderId)).refundedAmount).toBe(100_000n);
  });

  it('the same Idempotency-Key with another amount or reason is 422 IDEMPOTENCY_KEY_MISMATCH, no Toss call', async () => {
    const a = await paid();
    const key = randomUUID();
    const body = { amount: 100_000, reason: '부분 환불' };
    await refund(a.owner.accessToken, a.quoteId, body, key).expect(201);
    for (const changed of [
      { ...body, amount: 200_000 },
      { ...body, reason: '다른 사유' },
    ]) {
      const res = await refund(
        a.owner.accessToken,
        a.quoteId,
        changed,
        key,
      ).expect(422);
      expect(res.body.code).toBe('IDEMPOTENCY_KEY_MISMATCH');
    }
    expect(cancels()).toHaveLength(1);
    expect(await prisma.paymentRefund.count()).toBe(1);
    await refund(a.owner.accessToken, a.quoteId, body, key).expect(201);
    expect(cancels()).toHaveLength(1);
  });

  it('refuses over the balance, other roles, a missing key, bad bodies and other companies', async () => {
    const a = await paid();
    const over = await refund(a.owner.accessToken, a.quoteId, {
      amount: PAID + 1,
      reason: '초과',
    }).expect(422);
    expect(over.body.code).toBe('REFUND_TOO_LARGE');
    await refund(a.estimator.accessToken, a.quoteId, {
      amount: 1,
      reason: '권한',
    }).expect(403);
    await refund(
      a.owner.accessToken,
      a.quoteId,
      { amount: 1, reason: '키 없음' },
      null,
    ).expect(400);
    await refund(
      a.owner.accessToken,
      a.quoteId,
      { amount: 1, reason: '키' },
      'not-a-uuid',
    ).expect(400);
    for (const body of [
      { amount: 0, reason: '영' },
      { amount: 1.5, reason: '소수' },
      { amount: 1, reason: '' },
      { amount: 1, reason: 'x'.repeat(201) },
    ])
      await refund(a.owner.accessToken, a.quoteId, body).expect(400);
    const stranger = await signUp(server);
    await refund(stranger.accessToken, a.quoteId, {
      amount: 1,
      reason: '남의 회사',
    }).expect(404);

    expect(cancels()).toHaveLength(0);
    expect(await prisma.paymentRefund.count()).toBe(0);
    expect(
      (await versionView(a.estimator.accessToken, a.quoteId)).allowedActions,
    ).not.toContain('refund');
  });

  it('refuses a version without a paid deposit', async () => {
    const s = await sentQuote(server, { items: BIG_ITEMS });
    await refund(s.owner.accessToken, s.quoteId, {
      amount: 1,
      reason: '미결제',
    }).expect(404);
  });

  it('concurrent refunds: two keys for the whole balance at once → one refund, one cancel', async () => {
    const a = await paid();
    const results = await Promise.all(
      [randomUUID(), randomUUID()].map((key) =>
        refund(
          a.owner.accessToken,
          a.quoteId,
          { amount: PAID, reason: '동시' },
          key,
        ),
      ),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses[0]).toBe(201);
    expect([409, 422]).toContain(statuses[1]);
    const loser = results.find((r) => r.status !== 201)!;
    expect(['REFUND_IN_PROGRESS', 'REFUND_TOO_LARGE']).toContain(
      loser.body.code,
    );
    expect(cancels()).toHaveLength(1);
    expect(
      await prisma.paymentRefund.findMany({ select: { status: true } }),
    ).toEqual([{ status: 'done' }]);
    expect(await paymentOf(a.orderId)).toMatchObject({
      status: 'refunded',
      refundedAmount: BigInt(PAID),
    });
  });

  it('a cancel that times out is 202 and requested; the reconcile re-sends the same key and settles it', async () => {
    const a = await paid();
    const key = randomUUID();
    fake.failNext('timeout', '/cancel');
    const res = await refund(
      a.owner.accessToken,
      a.quoteId,
      { amount: 200_000, reason: '지연' },
      key,
    ).expect(202);
    expect(res.body.refunds).toMatchObject([{ status: 'requested' }]);
    expect(res.body.refundedAmount).toBe(0);
    expect(
      (await versionView(a.owner.accessToken, a.quoteId)).allowedActions,
    ).not.toContain('refund');
    const busy = await refund(a.manager.accessToken, a.quoteId, {
      amount: 1,
      reason: '또',
    }).expect(409);
    expect(busy.body.code).toBe('REFUND_IN_PROGRESS');

    await reconcile.run(later(1));
    expect(cancels()).toHaveLength(1);

    const result = await reconcile.run(later(3));
    expect(result.refunds).toBe(1);
    expect(cancels().map((c) => c.idempotencyKey)).toEqual([key, key]);
    expect(fake.payments.get(a.paymentKey)!.cancels).toHaveLength(1);
    const row = await prisma.paymentRefund.findFirstOrThrow();
    expect(row).toMatchObject({
      status: 'done',
      tossTransactionKey: fake.payments.get(a.paymentKey)!.cancels[0]!
        .transactionKey,
    });
    expect(await paymentOf(a.orderId)).toMatchObject({
      status: 'partial_refunded',
      refundedAmount: 200_000n,
    });
    expect(await audits('payment.refunded')).toBe(1);
    expect(
      (await versionView(a.owner.accessToken, a.quoteId)).allowedActions,
    ).toContain('refund');

    await reconcile.run(later(8));
    expect(cancels()).toHaveLength(2);
  });

  it('a cancel Toss did but whose answer was lost: a webhook meanwhile adds no external refund; the retry matches by transaction', async () => {
    const a = await paid();
    fake.failNext('lost', '/cancel');
    await refund(a.owner.accessToken, a.quoteId, {
      amount: 150_000,
      reason: '응답 유실',
    }).expect(202);
    expect(fake.payments.get(a.paymentKey)!.status).toBe('PARTIAL_CANCELED');

    await request(server)
      .post('/v1/webhooks/toss')
      .send(statusChanged({ orderId: a.orderId, paymentKey: a.paymentKey }))
      .expect(200);
    expect(
      await prisma.paymentRefund.findMany({
        select: { source: true, status: true },
      }),
    ).toEqual([{ source: 'staff', status: 'requested' }]);
    expect((await paymentOf(a.orderId)).refundedAmount).toBe(0n);

    await reconcile.run(later(3));
    const tossCancels = fake.payments.get(a.paymentKey)!.cancels;
    expect(tossCancels).toHaveLength(1);
    expect(
      await prisma.paymentRefund.findMany({
        select: { source: true, status: true, tossTransactionKey: true },
      }),
    ).toEqual([
      {
        source: 'staff',
        status: 'done',
        tossTransactionKey: tossCancels[0]!.transactionKey,
      },
    ]);
    expect(await paymentOf(a.orderId)).toMatchObject({
      status: 'partial_refunded',
      refundedAmount: 150_000n,
    });
  });

  it('a refund still requested after 24 h is failed REFUND_UNRESOLVED, not sent again, and frees the payment', async () => {
    const a = await paid();
    fake.failNext('uncancelled', '/cancel');
    await refund(a.owner.accessToken, a.quoteId, {
      amount: 100_000,
      reason: '답 없음',
    }).expect(202);

    fake.failNext('uncancelled', '/cancel');
    await reconcile.run(later(3));
    expect(cancels()).toHaveLength(2);
    expect((await prisma.paymentRefund.findFirstOrThrow()).status).toBe(
      'requested',
    );

    const result = await reconcile.run(later(25 * 60));
    expect(result.refunds).toBe(0);
    expect(cancels()).toHaveLength(2);
    expect(await prisma.paymentRefund.findFirstOrThrow()).toMatchObject({
      status: 'failed',
      lastError: 'REFUND_UNRESOLVED',
    });
    expect(await audits('payment.refund_failed')).toBe(1);
    expect(await paymentOf(a.orderId)).toMatchObject({
      status: 'done',
      refundedAmount: 0n,
    });

    const next = await refund(a.owner.accessToken, a.quoteId, {
      amount: 100_000,
      reason: '다시',
    }).expect(201);
    expect(next.body.refundedAmount).toBe(100_000);
  });

  it('a refund is re-sent at 23 h 59 min and given up at exactly 24 h', async () => {
    const a = await paid();
    fake.failNext('uncancelled', '/cancel');
    await refund(a.owner.accessToken, a.quoteId, {
      amount: 100_000,
      reason: '경계',
    }).expect(202);
    const { createdAt } = await prisma.paymentRefund.findFirstOrThrow();
    const at = (minutes: number) =>
      new Date(createdAt.getTime() + minutes * MINUTE);

    fake.failNext('uncancelled', '/cancel');
    expect(await reconcile.run(at(24 * 60 - 1))).toMatchObject({ refunds: 1 });
    expect(cancels()).toHaveLength(2);
    expect((await prisma.paymentRefund.findFirstOrThrow()).status).toBe(
      'requested',
    );

    expect(await reconcile.run(at(24 * 60))).toMatchObject({ refunds: 0 });
    expect(cancels()).toHaveLength(2);
    expect(await prisma.paymentRefund.findFirstOrThrow()).toMatchObject({
      status: 'failed',
      lastError: 'REFUND_UNRESOLVED',
    });
  });

  it('a refund given up after 24 h records what Toss did as an external refund', async () => {
    const a = await paid();
    fake.failNext('lost', '/cancel');
    await refund(a.owner.accessToken, a.quoteId, {
      amount: 150_000,
      reason: '응답 유실',
    }).expect(202);

    // No answer to the lookup: the refund is kept (not failed, not re-sent) for the next sweep.
    fake.failNext('server', `/v1/payments/${a.paymentKey}`);
    await reconcile.run(later(25 * 60));
    expect(cancels()).toHaveLength(1);
    expect(
      await prisma.paymentRefund.findMany({
        select: { source: true, status: true },
      }),
    ).toEqual([{ source: 'staff', status: 'requested' }]);
    expect(await audits('payment.refund_failed')).toBe(0);

    await reconcile.run(later(25 * 60));
    expect(cancels()).toHaveLength(1);
    expect(
      await prisma.paymentRefund.findMany({
        select: { source: true, status: true, amount: true },
        orderBy: { createdAt: 'asc' },
      }),
    ).toEqual([
      { source: 'staff', status: 'failed', amount: 150_000n },
      { source: 'external', status: 'done', amount: 150_000n },
    ]);
    expect(await paymentOf(a.orderId)).toMatchObject({
      status: 'partial_refunded',
      refundedAmount: BigInt(
        PAID - fake.payments.get(a.paymentKey)!.balanceAmount,
      ),
    });
  });

  it('a cancel Toss rejects is failed with the code; the balance stays', async () => {
    const a = await paid();
    fake.failNext('reject', '/cancel');
    const res = await refund(a.owner.accessToken, a.quoteId, {
      amount: 100_000,
      reason: '거절',
    }).expect(201);
    expect(res.body).toMatchObject({
      status: 'paid',
      refundedAmount: 0,
      refunds: [{ status: 'failed', error: 'REJECT_CARD_COMPANY' }],
    });
    expect(await paymentOf(a.orderId)).toMatchObject({
      status: 'done',
      refundedAmount: 0n,
    });
    expect(await audits('payment.refund_failed')).toBe(1);
    expect(await audits('payment.refunded')).toBe(0);
    expect(
      (await versionView(a.owner.accessToken, a.quoteId)).allowedActions,
    ).toContain('refund');
    expect(await reconcile.run(later(3))).toMatchObject({ refunds: 0 });
  });

  it('a cancel made at Toss itself is recorded once as an external refund', async () => {
    const a = await paid();
    fake.cancelExternally(a.paymentKey, 100_000, '테스트 취소');
    const hook = () =>
      request(server)
        .post('/v1/webhooks/toss')
        .send(statusChanged({ orderId: a.orderId, paymentKey: a.paymentKey }))
        .expect(200);
    await hook();
    await hook();

    const rows = await prisma.paymentRefund.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: 'external',
      status: 'done',
      amount: 100_000n,
      reason: '테스트 취소',
      actorId: null,
      idempotencyKey: null,
      tossTransactionKey: fake.payments.get(a.paymentKey)!.cancels[0]!
        .transactionKey,
    });
    const quote = await request(server)
      .get(`/v1/quotes/${a.quoteId}`)
      .set(bearer(a.estimator.accessToken))
      .expect(200);
    expect(quote.body.versions[0].deposit).toMatchObject({
      status: 'partially_refunded',
      refundedAmount: 100_000,
      refunds: [
        {
          source: 'external',
          actorName: null,
          reason: '테스트 취소',
          amount: 100_000,
          status: 'done',
        },
      ],
    });
    expect(await refundedTo(a.estimator.id)).toBe(1);
    expect(await refundedTo(a.manager.id)).toBe(1);
    expect(
      await prisma.notification.count({
        where: { kind: 'payment_refunded', actorId: null },
      }),
    ).toBe(2);
    expect(await audits('payment.reconciled')).toBe(1);

    // Staff can still refund what is left.
    await refund(a.owner.accessToken, a.quoteId, {
      amount: PAID - 100_000,
      reason: '나머지',
    }).expect(201);
    expect(await paymentOf(a.orderId)).toMatchObject({
      status: 'refunded',
      refundedAmount: BigInt(PAID),
    });
    expect(await prisma.paymentRefund.count()).toBe(2);
  });

  it('a confirming order Toss reports cancelled is paid, then refunded by the reconcile', async () => {
    const a = await timedOutConfirm(server, fake);
    const deposit = fake.payments.get(a.paymentKey)!.totalAmount;
    fake.cancelExternally(a.paymentKey, deposit, '바로 취소');

    expect(await reconcile.run(later(3))).toMatchObject({ confirmed: 1 });
    expect(await paymentOf(a.orderId)).toMatchObject({
      status: 'refunded',
      refundedAmount: BigInt(deposit),
      paymentKey: a.paymentKey,
    });
    expect(
      await prisma.paymentRefund.findMany({
        select: { source: true, amount: true },
      }),
    ).toEqual([{ source: 'external', amount: BigInt(deposit) }]);
    expect(
      await prisma.notification.count({ where: { kind: 'payment_completed' } }),
    ).toBe(2);
    expect(
      await prisma.notification.count({ where: { kind: 'payment_refunded' } }),
    ).toBe(2);
    expect(await audits('payment.completed')).toBe(1);
  });

  it('a confirming order Toss reports partly cancelled is partly refunded', async () => {
    const a = await timedOutConfirm(server, fake);
    fake.cancelExternally(a.paymentKey, 10_000, '일부 취소');
    await reconcile.run(later(3));
    expect(await paymentOf(a.orderId)).toMatchObject({
      status: 'partial_refunded',
      refundedAmount: 10_000n,
    });
  });

  it('GET /quotes/:id shows the deposit of the accepted version only', async () => {
    const a = await paid();
    const quote = await request(server)
      .get(`/v1/quotes/${a.quoteId}`)
      .set(bearer(a.estimator.accessToken))
      .expect(200);
    expect(quote.body.versions[0]).toMatchObject({
      status: 'accepted',
      deposit: {
        amount: PAID,
        status: 'paid',
        refundedAmount: 0,
        refunds: [],
        receiptUrl: expect.stringContaining(a.paymentKey),
      },
    });

    const draftId = await createQuote(server, a.estimator.accessToken);
    const draft = await request(server)
      .get(`/v1/quotes/${draftId}`)
      .set(bearer(a.estimator.accessToken))
      .expect(200);
    expect(draft.body.versions[0].deposit).toBeNull();
    expect(
      (await versionView(a.estimator.accessToken, draftId)).deposit,
    ).toBeNull();
  });

  it('an accepted version not yet paid shows the unpaid deposit and no refund action', async () => {
    const a = await authorised(server, fake, { items: BIG_ITEMS });
    const view = await versionView(a.owner.accessToken, a.quoteId);
    expect(view.deposit).toMatchObject({
      amount: PAID,
      status: 'unpaid',
      refunds: [],
    });
    expect(view.allowedActions).not.toContain('refund');
  });
});
