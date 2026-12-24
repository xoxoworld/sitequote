import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { acceptedQuote, sentQuote } from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';

/** ITEMS: 철거 1,200,000 and 타일 562,500 (supply 1,762,500, total 1,938,750). */
const LINES = [
  { name: '타일', description: '고급형', amount: 300_000 },
  { name: '전기', amount: 200_000 },
];
type Company = Awaited<ReturnType<typeof acceptedQuote>>;

describe('customer decisions on a contract change', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let server: App;

  const base = (q: Company) => `/v1/quotes/${q.quoteId}/versions/1/changes`;
  const link = (q: Company, path = '') => `/v1/public/links/${q.token}${path}`;
  const staff = (q: Company, action: string, token = q.manager.accessToken) =>
    request(server)
      .post(`${base(q)}/1/${action}`)
      .set(bearer(token))
      .send({});
  const sendChange = async (q: Company, lines: object[] = LINES) => {
    await request(server)
      .post(base(q))
      .set(bearer(q.estimator.accessToken))
      .send({ title: '욕실 변경', lines })
      .expect(201);
    await staff(q, 'submit', q.estimator.accessToken).expect(201);
    await staff(q, 'approve').expect(201);
    await staff(q, 'send').expect(201);
  };
  const steps = (q: Company) =>
    prisma.progressStep.findMany({
      where: { version: { quoteId: q.quoteId } },
      orderBy: { position: 'asc' },
    });
  const version = (q: Company) =>
    prisma.quoteVersion.findFirstOrThrow({ where: { quoteId: q.quoteId } });
  const accept = (q: Company) =>
    request(server).post(link(q, '/changes/1/accept'));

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

  it('the customer sees the pending change, without staff details', async () => {
    const q = await acceptedQuote(server);
    await sendChange(q);
    const res = await request(server).get(link(q)).expect(200);
    expect(res.body.contract).toEqual({
      originalTotal: 1_938_750,
      currentTotal: 1_938_750,
      accepted: [],
      pending: {
        changeNo: 1,
        title: '욕실 변경',
        lines: [
          { name: '타일', description: '고급형', amount: 300_000 },
          { name: '전기', description: null, amount: 200_000 },
        ],
        supplyDelta: 500_000,
        vatDelta: 50_000,
        totalDelta: 550_000,
        supplyAfter: 2_262_500,
        vatAfter: 226_250,
        totalAfter: 2_488_750,
      },
    });
    const raw = JSON.stringify(res.body.contract);
    for (const key of [
      'authorName',
      'events',
      'allowedActions',
      'declineReason',
    ])
      expect(raw).not.toContain(key);
  });

  it('accept: steps, contract and revision change together; audited and notified', async () => {
    const q = await acceptedQuote(server);
    await sendChange(q);
    const res = await accept(q).expect(200);
    expect(res.body.contract).toMatchObject({
      currentTotal: 2_488_750,
      pending: null,
      accepted: [{ changeNo: 1, title: '욕실 변경', totalDelta: 550_000 }],
    });
    const s = await steps(q);
    expect(
      s.map((x) => [x.name, x.contractAmount, x.status, x.percent]),
    ).toEqual([
      ['철거', 1_200_000n, 'pending', 0],
      ['타일', 862_500n, 'pending', 0],
      ['전기', 200_000n, 'pending', 0],
    ]);
    const v = await version(q);
    expect([
      v.contractSupply,
      v.contractVat,
      v.contractTotal,
      v.contractRevision,
    ]).toEqual([2_262_500n, 226_250n, 2_488_750n, 1]);
    expect(s.reduce((sum, x) => sum + x.contractAmount, 0n)).toBe(
      v.contractSupply,
    );
    expect(
      await prisma.auditLog.count({
        where: { action: 'contract_change.accepted' },
      }),
    ).toBe(1);
    const told = await prisma.notification.findMany({
      where: { kind: 'change_accepted' },
      select: { recipientId: true },
    });
    expect(told.map((n) => n.recipientId).sort()).toEqual(
      [q.owner.id, q.manager.id, q.estimator.id].sort(),
    );
    const change = await prisma.contractChange.findFirstOrThrow();
    expect(change.status).toBe('accepted');
    expect(change.decidedAt).not.toBeNull();
  });

  it('accepting the quote sets the contract, whatever an older server left there', async () => {
    const q = await sentQuote(server);
    await prisma.quoteVersion.updateMany({
      data: { contractSupply: 0n, contractVat: 0n, contractTotal: 0n },
    });
    await request(server)
      .post(`/v1/public/links/${q.token}/accept`)
      .expect(200);
    const v = await prisma.quoteVersion.findFirstOrThrow();
    expect([v.contractSupply, v.contractVat, v.contractTotal]).toEqual([
      v.subtotal,
      v.vat,
      v.total,
    ]);
    expect(v.contractTotal).toBe(1_938_750n);
  });

  it('the quote list shows the current contract total', async () => {
    const q = await acceptedQuote(server);
    await sendChange(q);
    await accept(q).expect(200);
    const list = await request(server)
      .get('/v1/quotes')
      .set(bearer(q.manager.accessToken))
      .expect(200);
    expect(list.body.items[0].progress.total).toBe(2_488_750);
  });

  it('accept twice applies once', async () => {
    const q = await acceptedQuote(server);
    await sendChange(q);
    const [a, b] = await Promise.all([accept(q), accept(q)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    await accept(q).expect(200);
    expect((await version(q)).contractRevision).toBe(1);
    expect(await steps(q)).toHaveLength(3);
    expect(
      await prisma.auditLog.count({
        where: { action: 'contract_change.accepted' },
      }),
    ).toBe(1);
  });

  it('a stale base revision is 409 and changes nothing', async () => {
    const q = await acceptedQuote(server);
    await sendChange(q);
    const v = await version(q);
    await prisma.quoteVersion.update({
      where: { id: v.id },
      data: { contractRevision: 3 },
    });
    const res = await accept(q).expect(409);
    expect(res.body.message).toBe(
      '계약이 그사이 바뀌었습니다. 새 변경 견적을 만들어 주세요.',
    );
    expect((await steps(q)).map((s) => s.contractAmount)).toEqual([
      1_200_000n,
      562_500n,
    ]);
    expect((await prisma.contractChange.findFirstOrThrow()).status).toBe(
      'sent',
    );
  });

  it('decline with a reason: contract unchanged, notified; accept afterwards is 409', async () => {
    const q = await acceptedQuote(server);
    await sendChange(q);
    const res = await request(server)
      .post(link(q, '/changes/1/decline'))
      .send({ reason: '예산 초과' })
      .expect(200);
    expect(res.body.contract.pending).toBeNull();
    expect((await version(q)).contractRevision).toBe(0);
    const change = await prisma.contractChange.findFirstOrThrow();
    expect([change.status, change.declineReason]).toEqual([
      'declined',
      '예산 초과',
    ]);
    expect(
      await prisma.notification.count({ where: { kind: 'change_declined' } }),
    ).toBe(3);
    expect(
      await prisma.auditLog.count({
        where: { action: 'contract_change.declined' },
      }),
    ).toBe(1);
    await accept(q).expect(409);
    await request(server)
      .post(link(q, '/changes/1/decline'))
      .send({})
      .expect(200);
  });

  it('only a sent change can be decided; a draft is 404', async () => {
    const q = await acceptedQuote(server);
    await request(server)
      .post(base(q))
      .set(bearer(q.estimator.accessToken))
      .send({ title: 'x', lines: LINES })
      .expect(201);
    await accept(q).expect(404);
    expect(
      (await request(server).get(link(q)).expect(200)).body.contract.pending,
    ).toBeNull();
    await staff(q, 'submit', q.estimator.accessToken).expect(201);
    await staff(q, 'approve').expect(201);
    await staff(q, 'send').expect(201);
    await staff(q, 'withdraw').expect(201);
    expect(
      (await request(server).get(link(q)).expect(200)).body.contract.pending,
    ).toBeNull();
    await accept(q).expect(409);
  });

  it('a change or version number past int4 is 404, not a server error', async () => {
    const q = await acceptedQuote(server);
    const big = '9999999999';
    for (const action of ['accept', 'decline'])
      await request(server)
        .post(link(q, `/changes/${big}/${action}`))
        .send({})
        .expect(404);
    const auth = bearer(q.manager.accessToken);
    await request(server)
      .post(`${base(q)}/${big}/submit`)
      .set(auth)
      .expect(404);
    await request(server)
      .get(`/v1/quotes/${q.quoteId}/versions/${big}/changes`)
      .set(auth)
      .expect(404);
  });

  it('a link to a version that is not accepted has no contract', async () => {
    const q = await sentQuote(server);
    expect(
      (await request(server).get(`/v1/public/links/${q.token}`).expect(200))
        .body.contract,
    ).toBeNull();
    await request(server)
      .post(`/v1/public/links/${q.token}/changes/1/accept`)
      .expect(404);
  });

  it('only in-progress steps whose amount moved show the notice, until their percent is saved', async () => {
    const q = await acceptedQuote(server);
    const [demo, tile] = await steps(q);
    for (const [id, percent] of [
      [demo!.id, 50],
      [tile!.id, 40],
    ] as const)
      await request(server)
        .patch(`/v1/progress/steps/${id}`)
        .set(bearer(q.estimator.accessToken))
        .send({ status: 'in_progress', percent })
        .expect(200);
    await sendChange(q);
    await accept(q).expect(200);
    const progress = async () =>
      (
        await request(server)
          .get(`/v1/quotes/${q.quoteId}/progress`)
          .set(bearer(q.manager.accessToken))
          .expect(200)
      ).body.steps as { name: string; amountChanged: boolean }[];
    expect((await progress()).map((s) => [s.name, s.amountChanged])).toEqual([
      ['철거', false],
      ['타일', true],
      ['전기', false],
    ]);
    await request(server)
      .patch(`/v1/progress/steps/${tile!.id}`)
      .set(bearer(q.estimator.accessToken))
      .send({ status: 'in_progress', percent: 40 })
      .expect(200);
    expect(
      (await progress()).find((s) => s.name === '타일')!.amountChanged,
    ).toBe(false);
  });

  it('a new trade reopens a finished job', async () => {
    const q = await acceptedQuote(server);
    for (const s of await steps(q))
      await request(server)
        .patch(`/v1/progress/steps/${s.id}`)
        .set(bearer(q.estimator.accessToken))
        .send({ status: 'done' })
        .expect(200);
    expect((await version(q)).progressCompletedAt).not.toBeNull();
    await sendChange(q);
    await accept(q).expect(200);
    const v = await version(q);
    expect(v.progressCompletedAt).toBeNull();
    expect(v.progressFirstCompletedAt).not.toBeNull();
  });
});
