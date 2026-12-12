import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer, signUp } from './helpers/auth.js';
import { companyWithMember } from './helpers/company.js';
import { resetDb } from './helpers/db.js';
import {
  createQuote,
  createRequest,
  inDays,
  ITEMS,
  saveContent,
} from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';

describe('quotes', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let server: App;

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

  it('creating a quote numbers it and opens version 1 as a draft', async () => {
    const { accessToken } = await signUp(server);
    const requestId = await createRequest(server, accessToken);
    const res = await request(server)
      .post(`/v1/quote-requests/${requestId}/quote`)
      .set(bearer(accessToken))
      .expect(201);
    expect(res.body.number).toMatch(/^Q-\d{4}-0001$/);
    expect(res.body.versions).toEqual([
      expect.objectContaining({ versionNo: 1, status: 'draft' }),
    ]);
    const version = await request(server)
      .get(`/v1/quotes/${res.body.id}/versions/1`)
      .set(bearer(accessToken))
      .expect(200);
    expect(version.body).toMatchObject({
      versionNo: 1,
      status: 'draft',
      items: [],
      total: 0,
      validUntil: inDays(30),
    });
    const req = await request(server)
      .get(`/v1/quote-requests/${requestId}`)
      .set(bearer(accessToken))
      .expect(200);
    expect(req.body.quoteId).toBe(res.body.id);
  });

  it('two quotes created at once get consecutive numbers', async () => {
    const { accessToken } = await signUp(server);
    const [r1, r2] = [
      await createRequest(server, accessToken),
      await createRequest(server, accessToken),
    ];
    const results = await Promise.all(
      [r1, r2].map((id) =>
        request(server)
          .post(`/v1/quote-requests/${id}/quote`)
          .set(bearer(accessToken)),
      ),
    );
    const numbers = results.map((r) => r.body.number as string).sort();
    expect(numbers.map((n) => n.slice(-4))).toEqual(['0001', '0002']);
  });

  it('a request has at most one quote', async () => {
    const { accessToken } = await signUp(server);
    const requestId = await createRequest(server, accessToken);
    await request(server)
      .post(`/v1/quote-requests/${requestId}/quote`)
      .set(bearer(accessToken))
      .expect(201);
    await request(server)
      .post(`/v1/quote-requests/${requestId}/quote`)
      .set(bearer(accessToken))
      .expect(409);
  });

  it('the author saves items and the server computes totals', async () => {
    const { accessToken } = await signUp(server);
    const quoteId = await createQuote(server, accessToken);
    const res = await saveContent(server, accessToken, quoteId, 1, {
      validUntil: inDays(14),
      items: ITEMS,
    }).expect(200);
    // 1,200,000 + 12.5 × 45,000 = 1,762,500; VAT 176,250
    expect(res.body).toMatchObject({
      subtotal: 1_762_500,
      vat: 176_250,
      total: 1_938_750,
      validUntil: inDays(14),
    });
    expect(
      res.body.items.map((i: { amount: number; quantity: string }) => [
        i.quantity,
        i.amount,
      ]),
    ).toEqual([
      ['1', 1_200_000],
      ['12.5', 562_500],
    ]);
    const list = await request(server)
      .get('/v1/quotes')
      .set(bearer(accessToken))
      .expect(200);
    expect(list.body.items[0]).toMatchObject({
      id: quoteId,
      customerName: '홍길동',
      liveVersion: { versionNo: 1, status: 'draft', total: 1_938_750 },
    });
    const detail = await request(server)
      .get(`/v1/quotes/${quoteId}`)
      .set(bearer(accessToken))
      .expect(200);
    expect(detail.body.versions[0]).toMatchObject({
      versionNo: 1,
      total: 1_938_750,
    });
  });

  it('content of an in_review version cannot change', async () => {
    const { accessToken } = await signUp(server);
    const quoteId = await createQuote(server, accessToken);
    await saveContent(server, accessToken, quoteId, 1, {
      validUntil: inDays(14),
      items: ITEMS,
    }).expect(200);
    await prisma.quoteVersion.updateMany({ data: { status: 'in_review' } });
    const res = await saveContent(server, accessToken, quoteId, 1, {
      validUntil: inDays(14),
      items: [ITEMS[0]],
    }).expect(409);
    expect(res.body.message).toBe('Version is not editable');
    expect(await prisma.quoteItem.count()).toBe(2);
    expect((await prisma.quoteVersion.findFirstOrThrow()).total).toBe(
      1_938_750n,
    );
  });

  it("another staff member cannot edit the author's draft", async () => {
    const { owner, member } = await companyWithMember(server);
    const quoteId = await createQuote(server, owner.accessToken);
    await saveContent(server, member.accessToken, quoteId, 1, {
      validUntil: inDays(14),
      items: ITEMS,
    }).expect(403);
  });

  it('a past validUntil is 400', async () => {
    const { accessToken } = await signUp(server);
    const quoteId = await createQuote(server, accessToken);
    await saveContent(server, accessToken, quoteId, 1, {
      validUntil: inDays(-1),
      items: ITEMS,
    }).expect(400);
  });

  it('an impossible calendar date is 400', async () => {
    const { accessToken } = await signUp(server);
    const quoteId = await createQuote(server, accessToken);
    const year = Number(inDays(0).slice(0, 4)) + 1;
    await saveContent(server, accessToken, quoteId, 1, {
      validUntil: `${year}-02-30`,
      items: ITEMS,
    }).expect(400);
  });

  it('over-cap totals are 400', async () => {
    const { accessToken } = await signUp(server);
    const quoteId = await createQuote(server, accessToken);
    const res = await saveContent(server, accessToken, quoteId, 1, {
      validUntil: inDays(14),
      items: [
        { name: 'x', unit: '식', quantity: '999', unitPrice: 10_000_000_000 },
      ],
    }).expect(400);
    expect(res.body.message).toMatch(/total/i);
  });

  it('a version number beyond int32 is 404', async () => {
    const { accessToken } = await signUp(server);
    const quoteId = await createQuote(server, accessToken);
    await request(server)
      .get(`/v1/quotes/${quoteId}/versions/3000000000`)
      .set(bearer(accessToken))
      .expect(404);
    await request(server)
      .get(`/v1/quotes/${quoteId}/versions/abc`)
      .set(bearer(accessToken))
      .expect(400);
  });
});
