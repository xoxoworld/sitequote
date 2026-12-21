import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { bearer } from './helpers/auth.js';
import { startBillingApp, type BillingApp } from './helpers/billing.js';
import { createTestApp } from './helpers/app.js';
import { acceptedQuote } from './helpers/quotes.js';

const item = (name: string, unitPrice: number) => ({
  name,
  unit: '식',
  quantity: '1',
  unitPrice,
});
/** Supply 1,000,000 (철거 200,000 + 골조 800,000), VAT 100,000, total 1,100,000. */
const ITEMS = [item('철거', 200_000), item('골조', 800_000)];

describe('staff billing api', () => {
  let b: BillingApp;
  type Company = Awaited<ReturnType<typeof acceptedQuote>>;

  beforeAll(async () => {
    b = await startBillingApp();
  });
  afterAll(() => b.close());
  beforeEach(() => b.reset());

  const path = (q: Company) => `/v1/quotes/${q.quoteId}/versions/1/billing`;
  const stepIds = async (q: Company) =>
    (
      await b.prisma.progressStep.findMany({
        where: { version: { quoteId: q.quoteId } },
        orderBy: { position: 'asc' },
      })
    ).map((s) => s.id);
  const setPercent = (q: Company, stepId: string, percent: number) =>
    request(b.server)
      .patch(`/v1/progress/steps/${stepId}`)
      .set(bearer(q.estimator.accessToken))
      .send(
        percent === 100
          ? { status: 'done' }
          : { status: 'in_progress', percent },
      )
      .expect(200);
  const create = (
    q: Company,
    key = randomUUID(),
    token = q.manager.accessToken,
  ) =>
    request(b.server)
      .post(`${path(q)}/claims`)
      .set(bearer(token))
      .set('idempotency-key', key);
  const auditCount = (action: string) =>
    b.prisma.auditLog.count({ where: { action } });

  it('a manager creates a claim from the steps’ amounts and percents', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    const [demo, frame] = await stepIds(q);
    await setPercent(q, demo!, 100);
    await setPercent(q, frame!, 50);
    await request(b.server)
      .post(`/v1/quotes/${q.quoteId}/progress/steps`)
      .set(bearer(q.owner.accessToken))
      .send({ name: '추가 공정' })
      .expect(201);
    const res = await create(q).expect(201);
    expect(res.body).toMatchObject({
      round: 1,
      status: 'issued',
      supply: 600_000,
      vat: 60_000,
      gross: 660_000,
      depositDeduction: 0,
      amountDue: 660_000,
      allowedActions: ['mark_paid', 'cancel_claim'],
    });
    const version = await b.prisma.quoteVersion.findFirstOrThrow({
      where: { quoteId: q.quoteId },
    });
    const sent = b.fake.calls[0]!.body;
    expect(sent).toMatchObject({
      tenantId: version.tenantId,
      versionId: version.id,
      actorId: q.manager.id,
      contract: { supply: 1_000_000, vat: 100_000, total: 1_100_000 },
      depositHeld: 0,
      trades: [
        { stepId: demo, name: '철거', amount: 200_000, percent: 100 },
        { stepId: frame, name: '골조', amount: 800_000, percent: 50 },
      ],
    });
    expect(await auditCount('billing.claim_created')).toBe(1);
    const view = (
      await request(b.server)
        .get(path(q))
        .set(bearer(q.estimator.accessToken))
        .expect(200)
    ).body;
    expect(view).toMatchObject({
      available: true,
      summary: { contractTotal: 1_100_000, claimedGross: 660_000 },
      claims: [{ round: 1, allowedActions: [] }],
      allowedActions: [],
    });
  });

  it('the same Idempotency-Key twice gives one claim and one audit entry', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    await setPercent(q, (await stepIds(q))[0]!, 100);
    const key = randomUUID();
    const first = await create(q, key).expect(201);
    const again = await create(q, key).expect(200);
    expect(again.body.id).toBe(first.body.id);
    expect(await auditCount('billing.claim_created')).toBe(1);
  });

  it('a claim billing saved but whose answer was lost is audited on the retry, once', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    await setPercent(q, (await stepIds(q))[0]!, 100);
    const key = randomUUID();
    b.fake.loseNext();
    await create(q, key).expect(503);
    expect(await auditCount('billing.claim_created')).toBe(0);
    const again = await create(q, key).expect(200);
    expect(again.body.round).toBe(1);
    expect(await auditCount('billing.claim_created')).toBe(1);
    await create(q, key).expect(200);
    expect(await auditCount('billing.claim_created')).toBe(1);
  });

  it('roles: an estimator reads but cannot create, mark paid or cancel; a missing key is 400', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    await setPercent(q, (await stepIds(q))[0]!, 100);
    await create(q, randomUUID(), q.estimator.accessToken).expect(403);
    await request(b.server)
      .post(`${path(q)}/claims`)
      .set(bearer(q.manager.accessToken))
      .expect(400);
    const made = await create(q).expect(201);
    await request(b.server)
      .post(`${path(q)}/claims/${made.body.id}/paid`)
      .set(bearer(q.estimator.accessToken))
      .expect(403);
    await request(b.server)
      .post(`${path(q)}/claims/${made.body.id}/cancel`)
      .set(bearer(q.estimator.accessToken))
      .send({ reason: 'x' })
      .expect(403);
  });

  it('depositHeld is the paid deposit minus refunds; a fully refunded one is 0', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    await setPercent(q, (await stepIds(q))[0]!, 100);
    const version = await b.prisma.quoteVersion.findFirstOrThrow({
      where: { quoteId: q.quoteId },
    });
    const payment = await b.prisma.payment.create({
      data: {
        tenantId: version.tenantId,
        versionId: version.id,
        orderId: `sq-${randomUUID()}`,
        orderName: '계약금',
        amount: 110_000n,
        status: 'partial_refunded',
        refundedAmount: 50_000n,
      },
    });
    await create(q).expect(201);
    expect(b.fake.calls.at(-1)!.body.depositHeld).toBe(60_000);
    await b.prisma.payment.update({
      where: { id: payment.id },
      data: { status: 'refunded', refundedAmount: 110_000n },
    });
    await setPercent(q, (await stepIds(q))[1]!, 50);
    await create(q).expect(201);
    expect(b.fake.calls.at(-1)!.body.depositHeld).toBe(0);
  });

  it('billing asleep: GET is available:false, POST is 503', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    await setPercent(q, (await stepIds(q))[0]!, 100);
    b.fake.setDelay(6_000);
    expect(
      (
        await request(b.server)
          .get(path(q))
          .set(bearer(q.manager.accessToken))
          .expect(200)
      ).body,
    ).toEqual({ available: false });
    b.fake.setDelay(0);
    b.fake.failNext(503);
    const res = await create(q).expect(503);
    expect(res.body.message).toBe(
      '청구 서비스를 깨우는 중입니다. 잠시 뒤 다시 시도해 주세요.',
    );
  }, 15_000);

  it('billing refusals map to the staff’s words', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    expect((await create(q).expect(400)).body.message).toBe(
      '청구할 금액이 없습니다',
    );
    await setPercent(q, (await stepIds(q))[0]!, 100);
    b.fake.failNext(400, 'trades_mismatch');
    expect((await create(q).expect(400)).body.message).toBe(
      '공정 금액이 견적 공급가액과 맞지 않습니다',
    );
  });

  it('an item named only with spaces: no blank step, and a claim says the amounts do not match', async () => {
    const q = await acceptedQuote(b.server, {
      items: [...ITEMS, item('   ', 100_000)],
    });
    const steps = await b.prisma.progressStep.findMany({
      where: { version: { quoteId: q.quoteId } },
    });
    expect(steps.map((s) => s.name).sort()).toEqual(['골조', '철거']);
    await setPercent(q, (await stepIds(q))[0]!, 100);
    expect((await create(q).expect(400)).body.message).toBe(
      '공정 금액이 견적 공급가액과 맞지 않습니다',
    );
  });

  it('cancel the latest round with a reason, then mark another paid', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    const [demo, frame] = await stepIds(q);
    await setPercent(q, demo!, 100);
    const first = (await create(q).expect(201)).body;
    await setPercent(q, frame!, 50);
    const second = (await create(q).expect(201)).body;
    await request(b.server)
      .post(`${path(q)}/claims/${first.id}/cancel`)
      .set(bearer(q.owner.accessToken))
      .send({ reason: '확인 필요' })
      .expect(409);
    await request(b.server)
      .post(`${path(q)}/claims/${second.id}/cancel`)
      .set(bearer(q.owner.accessToken))
      .send({ reason: '  ' })
      .expect(400);
    const canceled = await request(b.server)
      .post(`${path(q)}/claims/${second.id}/cancel`)
      .set(bearer(q.owner.accessToken))
      .send({ reason: ' 진행률 오류 ' })
      .expect(200);
    expect(canceled.body).toMatchObject({
      status: 'canceled',
      cancelReason: '진행률 오류',
    });
    expect(b.fake.calls.at(-1)!.body.reason).toBe('진행률 오류');
    const paid = await request(b.server)
      .post(`${path(q)}/claims/${first.id}/paid`)
      .set(bearer(q.manager.accessToken))
      .expect(200);
    expect(paid.body).toMatchObject({ status: 'paid', allowedActions: [] });
    expect(await auditCount('billing.claim_canceled')).toBe(1);
    expect(await auditCount('billing.claim_paid')).toBe(1);
  });

  it('another company’s quote is 404 and billing is never asked', async () => {
    const q = await acceptedQuote(b.server, { items: ITEMS });
    const other = await acceptedQuote(b.server, { items: ITEMS });
    await request(b.server)
      .get(`/v1/quotes/${q.quoteId}/versions/1/billing`)
      .set(bearer(other.manager.accessToken))
      .expect(404);
    expect(b.fake.calls).toHaveLength(0);
  });

  describe('with contract changes (stage 11)', () => {
    const versionOf = (q: Company) =>
      b.prisma.quoteVersion.findFirstOrThrow({ where: { quoteId: q.quoteId } });
    /** What an accepted change that cut 골조 to 480,000 leaves behind. */
    const cutFrame = async (q: Company) => {
      const v = await versionOf(q);
      const [, frame] = await stepIds(q);
      await b.prisma.progressStep.update({
        where: { id: frame! },
        data: { contractAmount: 480_000n },
      });
      await b.prisma.quoteVersion.update({
        where: { id: v.id },
        data: {
          contractSupply: 680_000n,
          contractVat: 68_000n,
          contractTotal: 748_000n,
          contractRevision: 1,
        },
      });
    };
    const sentChange = async (q: Company) => {
      const base = `/v1/quotes/${q.quoteId}/versions/1/changes`;
      await request(b.server)
        .post(base)
        .set(bearer(q.estimator.accessToken))
        .send({ title: 'x', lines: [{ name: '골조', amount: 100_000 }] })
        .expect(201);
      await request(b.server)
        .post(`${base}/1/submit`)
        .set(bearer(q.estimator.accessToken))
        .expect(201);
      await request(b.server)
        .post(`${base}/1/approve`)
        .set(bearer(q.manager.accessToken))
        .expect(201);
      await request(b.server)
        .post(`${base}/1/send`)
        .set(bearer(q.manager.accessToken))
        .expect(201);
    };

    it('a change with the customer blocks claims', async () => {
      const q = await acceptedQuote(b.server, { items: ITEMS });
      const [demo] = await stepIds(q);
      await setPercent(q, demo!, 100);
      await sentChange(q);
      const res = await create(q).expect(409);
      expect(res.body.message).toBe('고객이 검토 중인 변경 견적이 있습니다');
      const view = (
        await request(b.server)
          .get(path(q))
          .set(bearer(q.manager.accessToken))
          .expect(200)
      ).body;
      expect(view.allowedActions).toEqual([]);
    });

    it('a claim sends the current contract and its revision, and clears the in-flight mark', async () => {
      const q = await acceptedQuote(b.server, { items: ITEMS });
      const [demo, frame] = await stepIds(q);
      await setPercent(q, demo!, 100);
      await setPercent(q, frame!, 60);
      await create(q).expect(201);
      expect(
        b.fake.calls.find((c) => c.method === 'POST')!.body.contract,
      ).toEqual({
        supply: 1_000_000,
        vat: 100_000,
        total: 1_100_000,
        revision: 0,
      });
      expect((await versionOf(q)).claimStartedAt).toBeNull();
      b.fake.failNext(503);
      await setPercent(q, frame!, 70);
      await create(q).expect(503);
      expect((await versionOf(q)).claimStartedAt).toBeNull();
    });

    it('marks the version while billing works on the claim', async () => {
      const q = await acceptedQuote(b.server, { items: ITEMS });
      const [demo] = await stepIds(q);
      await setPercent(q, demo!, 100);
      b.fake.setDelay(600);
      const pending = create(q).then((r) => r.status);
      await new Promise((r) => setTimeout(r, 300));
      expect((await versionOf(q)).claimStartedAt).not.toBeNull();
      expect(await pending).toBe(201);
      b.fake.setDelay(0);
    });

    it('the summary total is the current contract, before and after billing learns it', async () => {
      const q = await acceptedQuote(b.server, { items: ITEMS });
      const [demo, frame] = await stepIds(q);
      await setPercent(q, demo!, 100);
      await setPercent(q, frame!, 60);
      await create(q).expect(201);
      await cutFrame(q);
      const view = (
        await request(b.server)
          .get(path(q))
          .set(bearer(q.manager.accessToken))
          .expect(200)
      ).body;
      expect(view.summary).toMatchObject({
        contractTotal: 748_000,
        remainingContract: 0,
      });
    });

    it('after a cut, the cut trade claims nothing', async () => {
      const q = await acceptedQuote(b.server, { items: ITEMS });
      const [demo, frame] = await stepIds(q);
      await setPercent(q, demo!, 100);
      await setPercent(q, frame!, 60);
      await create(q).expect(201);
      await cutFrame(q);
      const res = await create(q).expect(400);
      expect(res.body.message).toBe('청구할 금액이 없습니다');
      const v = await versionOf(q);
      // Billing never learned the cut: nothing was claimed at revision 1.
      expect(b.fake.contractOf(v.tenantId, v.id)).toMatchObject({
        revision: 0,
      });
    });

    it.each([
      [
        'stale_contract',
        '계약 금액이 바뀌었습니다. 새로 고친 뒤 다시 시도해 주세요.',
      ],
      [
        'contract_below_claimed',
        '변경 후 공종 금액이 이미 청구한 금액보다 작습니다.',
      ],
    ])('%s is 409 in the staff words', async (code, message) => {
      const q = await acceptedQuote(b.server, { items: ITEMS });
      const [demo] = await stepIds(q);
      await setPercent(q, demo!, 100);
      b.fake.failNext(409, code);
      const res = await create(q).expect(409);
      expect(res.body.message).toBe(message);
    });
  });
});

describe('billing off', () => {
  it('every billing path is 404 without BILLING_URL', async () => {
    const { app, restoreEnv } = await createTestApp({ SIGNUP_ENABLED: 'true' });
    try {
      const server = app.getHttpServer();
      const q = await acceptedQuote(server, { items: ITEMS });
      await request(server)
        .get(`/v1/quotes/${q.quoteId}/versions/1/billing`)
        .set(bearer(q.manager.accessToken))
        .expect(404);
    } finally {
      await app.close();
      restoreEnv();
    }
  });
});
