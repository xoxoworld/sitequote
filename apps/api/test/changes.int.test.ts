import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { acceptedQuote, sentQuote } from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';

/** ITEMS make 철거 1,200,000 and 타일 562,500: supply 1,762,500, VAT 176,250, total 1,938,750. */
const LINES = [
  { name: '타일', description: '고급형으로', amount: 300_000 },
  { name: '전기', amount: 200_000 },
];

describe('contract changes', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let server: App;

  const base = (quoteId: string) => `/v1/quotes/${quoteId}/versions/1/changes`;
  const create = (
    quoteId: string,
    token: string,
    body: object = { title: '욕실 변경', lines: LINES },
  ) => request(server).post(base(quoteId)).set(bearer(token)).send(body);
  const act = (
    quoteId: string,
    token: string,
    no: number,
    action: string,
    body: object = {},
  ) =>
    request(server)
      .post(`${base(quoteId)}/${no}/${action}`)
      .set(bearer(token))
      .send(body);
  const notices = (kind: string) =>
    prisma.notification.findMany({
      where: { kind: kind as never },
      select: { recipientId: true },
    });

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp({ SIGNUP_ENABLED: 'true' }));
    server = app.getHttpServer();
    prisma = app.get(
      (await import('../src/prisma/prisma.service.js')).PrismaService,
    );
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });
  beforeEach(async () => {
    await resetDb();
    resetThrottle(app);
  });

  it('the author drafts a change; the server computes the amounts', async () => {
    const q = await acceptedQuote(server);
    const res = await create(q.quoteId, q.estimator.accessToken).expect(201);
    expect(res.body).toMatchObject({
      changeNo: 1,
      status: 'draft',
      title: '욕실 변경',
      supplyDelta: 500_000,
      vatDelta: 50_000,
      totalDelta: 550_000,
      supplyAfter: 2_262_500,
      vatAfter: 226_250,
      totalAfter: 2_488_750,
      allowedActions: ['save', 'submit', 'withdraw'],
      lines: [
        { name: '타일', description: '고급형으로', amount: 300_000 },
        { name: '전기', description: null, amount: 200_000 },
      ],
    });
    const list = (
      await request(server)
        .get(base(q.quoteId))
        .set(bearer(q.manager.accessToken))
        .expect(200)
    ).body;
    expect(list.contract).toEqual({
      revision: 0,
      supply: 1_762_500,
      vat: 176_250,
      total: 1_938_750,
      originalTotal: 1_938_750,
    });
    expect(list.stepNames).toEqual(['철거', '타일']);
    expect(list.canCreate).toBe(false);
    expect(list.changes).toHaveLength(1);
  });

  it('saving replaces the title and lines while a draft', async () => {
    const q = await acceptedQuote(server);
    await create(q.quoteId, q.estimator.accessToken).expect(201);
    const res = await request(server)
      .put(`${base(q.quoteId)}/1`)
      .set(bearer(q.estimator.accessToken))
      .send({ title: '가구 제외', lines: [{ name: '철거', amount: -200_000 }] })
      .expect(200);
    expect(res.body).toMatchObject({
      title: '가구 제외',
      supplyDelta: -200_000,
      totalAfter: 1_718_750,
    });
    await request(server)
      .put(`${base(q.quoteId)}/1`)
      .set(bearer(q.manager.accessToken))
      .send({ title: 'x', lines: LINES })
      .expect(403);
  });

  it('one change in progress per version', async () => {
    const q = await acceptedQuote(server);
    await create(q.quoteId, q.estimator.accessToken).expect(201);
    const res = await create(q.quoteId, q.estimator.accessToken).expect(409);
    expect(res.body.message).toBe('진행 중인 변경 견적이 있습니다');
  });

  it('submit, reject with a reason, resubmit, approve: each notifies', async () => {
    const q = await acceptedQuote(server);
    await create(q.quoteId, q.estimator.accessToken).expect(201);
    await act(q.quoteId, q.estimator.accessToken, 1, 'submit').expect(201);
    expect(
      (await notices('change_submitted')).map((n) => n.recipientId).sort(),
    ).toEqual([q.owner.id, q.manager.id].sort());
    await act(q.quoteId, q.manager.accessToken, 1, 'reject').expect(400);
    const rejected = await act(q.quoteId, q.manager.accessToken, 1, 'reject', {
      reason: '금액 확인',
    }).expect(201);
    expect(rejected.body.status).toBe('draft');
    expect(rejected.body.events.at(-1)).toMatchObject({
      action: 'reject',
      reason: '금액 확인',
    });
    expect(await notices('change_rejected')).toEqual([
      { recipientId: q.estimator.id },
    ]);
    await act(q.quoteId, q.estimator.accessToken, 1, 'submit').expect(201);
    await act(q.quoteId, q.estimator.accessToken, 1, 'approve').expect(403);
    const approved = await act(
      q.quoteId,
      q.manager.accessToken,
      1,
      'approve',
    ).expect(201);
    expect(approved.body).toMatchObject({
      status: 'ready_to_send',
      allowedActions: ['send', 'withdraw'],
    });
    expect(await notices('change_approved')).toEqual([
      { recipientId: q.estimator.id },
    ]);
    await act(q.quoteId, q.manager.accessToken, 1, 'approve').expect(409);
  });

  it('a version that is not accepted has no changes', async () => {
    const q = await sentQuote(server);
    await request(server)
      .get(base(q.quoteId))
      .set(bearer(q.manager.accessToken))
      .expect(404);
    await create(q.quoteId, q.estimator.accessToken).expect(404);
  });

  it("another company's quote is 404", async () => {
    const a = await acceptedQuote(server);
    const b = await acceptedQuote(server);
    await request(server)
      .get(base(a.quoteId))
      .set(bearer(b.manager.accessToken))
      .expect(404);
    await create(a.quoteId, b.estimator.accessToken).expect(404);
  });

  it('refuses a cut below zero and a total below the deposit received', async () => {
    const q = await acceptedQuote(server);
    const cut = await create(q.quoteId, q.estimator.accessToken, {
      title: 'x',
      lines: [{ name: '타일', amount: -600_000 }],
    }).expect(400);
    expect(cut.body.message).toBe('공종 금액이 0보다 작아집니다');
    const version = await prisma.quoteVersion.findFirstOrThrow({
      where: { quoteId: q.quoteId },
    });
    await prisma.$executeRawUnsafe(
      `INSERT INTO payments (id, tenant_id, version_id, order_id, order_name, amount, status, refunded_amount, updated_at)
       VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 'o-1', 'n', 1900000, 'done', 0, now())`,
      version.tenantId,
      version.id,
    );
    const below = await create(q.quoteId, q.estimator.accessToken, {
      title: 'x',
      lines: [{ name: '철거', amount: -100_000 }],
    }).expect(400);
    expect(below.body.message).toBe('계약 총액이 받은 계약금보다 작아집니다');
  });

  it('a trade name matches the priced step, then a zero-won step', async () => {
    const q = await acceptedQuote(server);
    const version = await prisma.quoteVersion.findFirstOrThrow({
      where: { quoteId: q.quoteId },
    });
    await prisma.progressStep.create({
      data: {
        tenantId: version.tenantId,
        versionId: version.id,
        position: 2,
        name: '타일',
        contractAmount: 1n,
      },
    });
    const dup = await create(q.quoteId, q.estimator.accessToken).expect(400);
    expect(dup.body.message).toBe('같은 이름의 금액 있는 공정이 둘 이상입니다');
  });

  it.each([
    ['an empty title', { title: ' ', lines: LINES }],
    ['no lines', { title: 'x', lines: [] }],
    ['a blank trade', { title: 'x', lines: [{ name: ' ', amount: 1 }] }],
    ['a zero amount', { title: 'x', lines: [{ name: '타일', amount: 0 }] }],
    ['a fraction', { title: 'x', lines: [{ name: '타일', amount: 1.5 }] }],
    [
      'a trade twice',
      {
        title: 'x',
        lines: [
          { name: '타일', amount: 1 },
          { name: ' 타일', amount: 2 },
        ],
      },
    ],
    [
      '51 lines',
      {
        title: 'x',
        lines: Array.from({ length: 51 }, (_, i) => ({
          name: `t${i}`,
          amount: 1,
        })),
      },
    ],
    [
      'a long description',
      {
        title: 'x',
        lines: [{ name: '타일', amount: 1, description: 'a'.repeat(201) }],
      },
    ],
  ])('refuses %s', async (_label, body) => {
    const q = await acceptedQuote(server);
    await create(q.quoteId, q.estimator.accessToken, body).expect(400);
  });
});
