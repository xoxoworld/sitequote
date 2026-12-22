import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { bearer } from './helpers/auth.js';
import { startBillingApp, type BillingApp } from './helpers/billing.js';
import { createTestApp } from './helpers/app.js';
import { resetDb } from './helpers/db.js';
import { acceptedQuote } from './helpers/quotes.js';

const item = (name: string, unitPrice: number) => ({
  name,
  unit: '식',
  quantity: '1',
  unitPrice,
});
/** Supply 1,000,000 (철거 200,000 + 골조 800,000), VAT 100,000, total 1,100,000. */
const ITEMS = [item('철거', 200_000), item('골조', 800_000)];
type Company = Awaited<ReturnType<typeof acceptedQuote>>;

describe('sending a contract change', () => {
  let b: BillingApp;

  beforeAll(async () => {
    b = await startBillingApp();
  });
  afterAll(() => b.close());
  beforeEach(() => b.reset());

  const base = (q: Company) => `/v1/quotes/${q.quoteId}/versions/1/changes`;
  const act = (
    q: Company,
    action: string,
    no = 1,
    token = q.manager.accessToken,
  ) =>
    request(b.server)
      .post(`${base(q)}/${no}/${action}`)
      .set(bearer(token))
      .send({});
  /** A change written, submitted and approved: ready to send. */
  const ready = async (q: Company, lines: object[]) => {
    await request(b.server)
      .post(base(q))
      .set(bearer(q.estimator.accessToken))
      .send({ title: '변경', lines })
      .expect(201);
    await act(q, 'submit', 1, q.estimator.accessToken).expect(201);
    await act(q, 'approve').expect(201);
  };
  const steps = async (q: Company) =>
    b.prisma.progressStep.findMany({
      where: { version: { quoteId: q.quoteId } },
      orderBy: { position: 'asc' },
    });
  const version = (q: Company) =>
    b.prisma.quoteVersion.findFirstOrThrow({ where: { quoteId: q.quoteId } });
  /** 철거 100%, 골조 60%: one round claims 680,000 supply (골조 480,000). */
  const claimOnce = async (q: Company) => {
    const [demo, frame] = await steps(q);
    for (const [id, body] of [
      [demo!.id, { status: 'done' }],
      [frame!.id, { status: 'in_progress', percent: 60 }],
    ] as const)
      await request(b.server)
        .patch(`/v1/progress/steps/${id}`)
        .set(bearer(q.estimator.accessToken))
        .send(body)
        .expect(200);
    await request(b.server)
      .post(`/v1/quotes/${q.quoteId}/versions/1/billing/claims`)
      .set(bearer(q.manager.accessToken))
      .set('idempotency-key', randomUUID())
      .expect(201);
  };

  it('sends: status sent, and an email row when the customer has an address', async () => {
    const q = await acceptedQuote(b.server, {
      items: ITEMS,
      customerEmail: 'kim@example.com',
    });
    await ready(q, [{ name: '골조', amount: 100_000 }]);
    const res = await act(q, 'send').expect(201);
    expect(res.body).toMatchObject({
      status: 'sent',
      allowedActions: ['withdraw'],
    });
    const rows = await b.prisma.outboxMessage.findMany({
      where: { kind: 'contract_change_email' },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.payload).toEqual({ changeNo: '1', title: '변경' });
    const worker = b.app.get(
      (await import('../src/outbox/outbox.worker.js')).OutboxWorker,
    );
    const mailer = b.app.get<{
      sent: { to: string; subject: string; text: string }[];
    }>((await import('../src/mail/mailer.js')).MAILER);
    mailer.sent.length = 0;
    await worker.process(rows[0]!.id);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({ to: 'kim@example.com' });
    expect(mailer.sent[0]!.subject).toContain('계약 변경 1번을 확인해 주세요');
    expect(mailer.sent[0]!.text).toMatch(/\/q\/[A-Za-z0-9_-]{43}/);
  });

  it('no address, no email row; an estimator may not send', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    await ready(q, [{ name: '골조', amount: 100_000 }]);
    await act(q, 'send', 1, q.estimator.accessToken).expect(403);
    await act(q, 'send').expect(201);
    expect(
      await b.prisma.outboxMessage.count({
        where: { kind: 'contract_change_email' },
      }),
    ).toBe(0);
  });

  it('send waits for a claim in flight', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    await ready(q, [{ name: '골조', amount: 100_000 }]);
    const v = await version(q);
    await b.prisma.quoteVersion.update({
      where: { id: v.id },
      data: { claimStartedAt: new Date() },
    });
    const res = await act(q, 'send').expect(409);
    expect(res.body.message).toBe(
      '청구를 만드는 중입니다. 잠시 뒤 다시 보내 주세요.',
    );
    await b.prisma.quoteVersion.update({
      where: { id: v.id },
      data: { claimStartedAt: new Date(Date.now() - 31_000) },
    });
    await act(q, 'send').expect(201);
  });

  it('a trade cut below what was claimed for it is 409', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    await claimOnce(q);
    await ready(q, [{ name: '골조', amount: -400_000 }]);
    const res = await act(q, 'send').expect(409);
    expect(res.body.message).toBe(
      '변경 후 공종 금액이 이미 청구한 금액보다 작습니다.',
    );
    // Not a dead end: a manager drops it and a smaller cut goes through.
    await act(q, 'withdraw').expect(201);
    await request(b.server)
      .post(base(q))
      .set(bearer(q.estimator.accessToken))
      .send({ title: '다시', lines: [{ name: '골조', amount: -100_000 }] })
      .expect(201);
    await act(q, 'submit', 2, q.estimator.accessToken).expect(201);
    await act(q, 'approve', 2).expect(201);
    await act(q, 'send', 2).expect(201);
  });

  it('no step is renamed while the customer decides; other edits go on', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    await ready(q, [{ name: '골조', amount: -100_000 }]);
    await act(q, 'send').expect(201);
    const frame = (await steps(q))[1]!;
    const patch = (body: object) =>
      request(b.server)
        .patch(`/v1/progress/steps/${frame.id}`)
        .set(bearer(q.manager.accessToken))
        .send(body);
    const res = await patch({ name: '골조 공사' }).expect(409);
    expect(res.body.message).toBe(
      '고객이 변경 견적을 검토하는 동안에는 공정 이름을 바꿀 수 없습니다.',
    );
    await patch({ name: '골조', memo: '메모' }).expect(200);
    await act(q, 'withdraw').expect(201);
    await patch({ name: '골조 공사' }).expect(200);
  });

  it('a step renamed while send reads billing stops the send', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    await ready(q, [{ name: '골조', amount: 100_000 }]);
    const frame = (await steps(q))[1]!;
    const client = b.app.get(
      (await import('../src/billing/billing.client.js')).BillingClient,
    );
    const real = client.listClaims.bind(client);
    const spy = vi
      .spyOn(client, 'listClaims')
      .mockImplementationOnce(async (...args) => {
        await b.prisma.progressStep.update({
          where: { id: frame.id },
          data: { name: '골조 공사' },
        });
        return real(...args);
      });
    const res = await act(q, 'send').expect(409);
    spy.mockRestore();
    expect(res.body.message).toBe(
      '공정이 그사이 바뀌었습니다. 다시 보내 주세요.',
    );
  });

  it('a deposit paid after the change was sent does not block later claims', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    await claimOnce(q);
    // Claimed 748,000 gross of 1,100,000; the cut leaves 22,000, less than the deposit paid below.
    await ready(q, [{ name: '골조', amount: -300_000 }]);
    await act(q, 'send').expect(201);
    const v = await version(q);
    await b.prisma.$executeRawUnsafe(
      `INSERT INTO payments (id, tenant_id, version_id, order_id, order_name, amount, status, refunded_amount, updated_at)
       VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 'o-1', 'n', 110000, 'done', 0, now())`,
      v.tenantId,
      v.id,
    );
    await request(b.server)
      .post(`/v1/public/links/${q.token}/changes/1/accept`)
      .expect(200);
    await request(b.server)
      .patch(`/v1/progress/steps/${(await steps(q))[1]!.id}`)
      .set(bearer(q.estimator.accessToken))
      .send({ status: 'done' })
      .expect(200);
    const claim = await request(b.server)
      .post(`/v1/quotes/${q.quoteId}/versions/1/billing/claims`)
      .set(bearer(q.manager.accessToken))
      .set('idempotency-key', randomUUID())
      .expect(201);
    expect(claim.body).toMatchObject({
      gross: 22_000,
      depositDeduction: 22_000,
      amountDue: 0,
    });
  });

  it('a cut leaving less of the contract than the deposit still to deduct is 409', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    const v = await version(q);
    await b.prisma.$executeRawUnsafe(
      `INSERT INTO payments (id, tenant_id, version_id, order_id, order_name, amount, status, refunded_amount, updated_at)
       VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 'o-1', 'n', 110000, 'done', 0, now())`,
      v.tenantId,
      v.id,
    );
    // Round 1 deducts 74,800 of the 110,000; cutting 골조 to its claimed 480,000 leaves no work.
    await claimOnce(q);
    await ready(q, [{ name: '골조', amount: -320_000 }]);
    const res = await act(q, 'send').expect(409);
    expect(res.body.message).toBe(
      '남은 계약 금액이 아직 차감하지 않은 계약금보다 작아집니다.',
    );
  });

  it('billing asleep: 503, still ready to send', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    await ready(q, [{ name: '골조', amount: 100_000 }]);
    b.fake.failNext(503);
    await act(q, 'send').expect(503);
    const list = (
      await request(b.server)
        .get(base(q))
        .set(bearer(q.manager.accessToken))
        .expect(200)
    ).body;
    expect(list.changes[0].status).toBe('ready_to_send');
  });

  it('withdraw: withdrawn, and a new change may start', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    await ready(q, [{ name: '골조', amount: 100_000 }]);
    await act(q, 'send').expect(201);
    const res = await act(q, 'withdraw').expect(201);
    expect(res.body).toMatchObject({ status: 'withdrawn', allowedActions: [] });
    await request(b.server)
      .post(base(q))
      .set(bearer(q.estimator.accessToken))
      .send({ title: '다시', lines: [{ name: '철거', amount: 50_000 }] })
      .expect(201);
  });
});

describe('sending a contract change with billing off', () => {
  it('skips the claim check', async () => {
    const { app, restoreEnv } = await createTestApp({ SIGNUP_ENABLED: 'true' });
    try {
      await resetDb();
      const server = app.getHttpServer();
      const q = await acceptedQuote(server, { items: ITEMS });
      const base = `/v1/quotes/${q.quoteId}/versions/1/changes`;
      await request(server)
        .post(base)
        .set(bearer(q.estimator.accessToken))
        .send({ title: 'x', lines: [{ name: '골조', amount: -100_000 }] })
        .expect(201);
      await request(server)
        .post(`${base}/1/submit`)
        .set(bearer(q.estimator.accessToken))
        .expect(201);
      await request(server)
        .post(`${base}/1/approve`)
        .set(bearer(q.manager.accessToken))
        .expect(201);
      await request(server)
        .post(`${base}/1/send`)
        .set(bearer(q.manager.accessToken))
        .expect(201);
    } finally {
      await app.close();
      restoreEnv();
    }
  });
});
