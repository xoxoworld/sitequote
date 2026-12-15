import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { readyToSend } from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';

const UA = 'Mozilla/5.0 (test customer)';

describe('the customer link', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let server: App;

  const view = (token: string) =>
    request(server).get(`/v1/public/links/${token}`);
  const decide = (
    token: string,
    action: 'accept' | 'request-changes' | 'decline',
    body: object = {},
  ) =>
    request(server)
      .post(`/v1/public/links/${token}/${action}`)
      .set('User-Agent', UA)
      .send(body);

  /** A company whose version 1 is sent; returns the link token. */
  async function sentQuote() {
    const company = await readyToSend(server, {
      customerEmail: 'c@example.com',
    });
    const res = await request(server)
      .post(`/v1/quotes/${company.quoteId}/versions/1/send`)
      .set(bearer(company.manager.accessToken))
      .expect(201);
    const token = /\/q\/([A-Za-z0-9_-]{43})$/.exec(res.body.linkUrl)![1]!;
    return { ...company, token };
  }

  const version1 = (quoteId: string) =>
    prisma.quoteVersion.findFirstOrThrow({
      where: { quoteId, versionNo: 1 },
      include: { transitions: { orderBy: { createdAt: 'asc' } } },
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

  it('view shows company, number, items and totals without signing in', async () => {
    const { token, quoteId } = await sentQuote();
    const res = await view(token).expect(200);
    const quote = await prisma.quote.findUniqueOrThrow({
      where: { id: quoteId },
      include: { tenant: true },
    });
    expect(res.body).toMatchObject({
      quoteNumber: quote.number,
      versionNo: 1,
      companyName: quote.tenant.name,
      customerName: '홍길동',
      status: 'sent',
      notice: null,
      decidedAt: null,
      subtotal: 1_762_500,
      vat: 176_250,
      total: 1_938_750,
    });
    expect(res.body.items).toHaveLength(2);
    expect(res.body).not.toHaveProperty('customerPhone');
  });

  it('unknown, malformed and revoked tokens are 404 with the same body', async () => {
    const { token, manager, quoteId } = await sentQuote();
    await request(server)
      .post(`/v1/quotes/${quoteId}/versions/1/withdraw`)
      .set(bearer(manager.accessToken))
      .expect(201);
    const bodies = await Promise.all(
      [token, 'a'.repeat(43), 'not-a-token'].map(
        async (t) => (await view(t).expect(404)).body,
      ),
    );
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[2]).toEqual(bodies[0]);
    await decide(token, 'accept').expect(404);
  });

  it('accept: status accepted, snapshot stored, history actor null with ip and user agent', async () => {
    const { token, quoteId } = await sentQuote();
    const res = await decide(token, 'accept').expect(200);
    expect(res.body.status).toBe('accepted');
    expect(res.body.decidedAt).not.toBeNull();
    const v = await version1(quoteId);
    const last = v.transitions.at(-1)!;
    expect(last).toMatchObject({
      action: 'accept',
      fromStatus: 'sent',
      toStatus: 'accepted',
      actorId: null,
      userAgent: UA,
    });
    expect(last.clientIp).toBeTruthy();
    const snapshot = await prisma.quoteSnapshot.findFirstOrThrow({
      where: { versionId: v.id },
    });
    expect(snapshot.data).toMatchObject({
      versionNo: 1,
      customer: { name: '홍길동', email: 'c@example.com' },
      total: 1_938_750,
    });
    expect((snapshot.data as { items: unknown[] }).items).toHaveLength(2);
  });

  it('two concurrent accepts: both 200 accepted, one transition, one snapshot', async () => {
    const { token, quoteId } = await sentQuote();
    const results = await Promise.all([
      decide(token, 'accept'),
      decide(token, 'accept'),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(results.map((r) => r.body.status)).toEqual(['accepted', 'accepted']);
    const v = await version1(quoteId);
    expect(v.transitions.filter((t) => t.action === 'accept')).toHaveLength(1);
    expect(await prisma.quoteSnapshot.count()).toBe(1);
  });

  it('accept then decline is 409', async () => {
    const { token } = await sentQuote();
    await decide(token, 'accept').expect(200);
    const res = await decide(token, 'decline', { reason: 'price' }).expect(409);
    expect(res.body.message).toBe('Already handled');
  });

  it('request-changes needs a reason (400 without); with one it is recorded', async () => {
    const { token, quoteId } = await sentQuote();
    await decide(token, 'request-changes').expect(400);
    const res = await decide(token, 'request-changes', {
      reason: '타일을 바꿔 주세요',
    }).expect(200);
    expect(res.body.status).toBe('changes_requested');
    const v = await version1(quoteId);
    expect(v.transitions.at(-1)!.reason).toBe('타일을 바꿔 주세요');
  });

  it('decline other needs detail; a known reason is stored as its code', async () => {
    const a = await sentQuote();
    await decide(a.token, 'decline', { reason: 'other' }).expect(400);
    await decide(a.token, 'decline', { reason: 'nope' }).expect(400);
    await decide(a.token, 'decline', {
      reason: 'other',
      detail: '내년에 다시',
    }).expect(200);
    expect((await version1(a.quoteId)).transitions.at(-1)!.reason).toBe(
      'other: 내년에 다시',
    );
    const b = await sentQuote();
    const res = await decide(b.token, 'decline', { reason: 'price' }).expect(
      200,
    );
    expect(res.body.notice).toBe('declined');
    expect((await version1(b.quoteId)).transitions.at(-1)!.reason).toBe(
      'price',
    );
  });

  it('expired while asleep: view notice expired, accept 409, history has expire', async () => {
    const { token, quoteId } = await sentQuote();
    await prisma.quoteVersion.updateMany({
      where: { quoteId },
      data: { validUntil: new Date('2020-01-01T00:00:00Z') },
    });
    const res = await view(token).expect(200);
    expect(res.body.status).toBe('expired');
    expect(res.body.notice).toBe('expired');
    await decide(token, 'accept').expect(409);
    const v = await version1(quoteId);
    expect(v.transitions.at(-1)).toMatchObject({
      action: 'expire',
      actorId: null,
    });
  });

  it('after a new version the old link shows newer_version and accept is 409', async () => {
    const { token, quoteId, estimator } = await sentQuote();
    await decide(token, 'request-changes', { reason: '수정' }).expect(200);
    await request(server)
      .post(`/v1/quotes/${quoteId}/versions`)
      .set(bearer(estimator.accessToken))
      .expect(201);
    const res = await view(token).expect(200);
    expect(res.body.notice).toBe('newer_version');
    await decide(token, 'accept').expect(409);
  });

  it('accepted link keeps opening read-only', async () => {
    const { token } = await sentQuote();
    await decide(token, 'accept').expect(200);
    const res = await view(token).expect(200);
    expect(res.body.status).toBe('accepted');
    expect(res.body.notice).toBeNull();
  });

  it('31st request in a minute from one IP is 429', async () => {
    const { token } = await sentQuote();
    resetThrottle(app);
    for (let i = 0; i < 30; i++) await view(token).expect(200);
    await view(token).expect(429);
  });

  it('company A token cannot touch company B', async () => {
    const a = await sentQuote();
    const b = await sentQuote();
    const res = await view(a.token).expect(200);
    const quoteA = await prisma.quote.findUniqueOrThrow({
      where: { id: a.quoteId },
      include: { tenant: true },
    });
    expect(res.body.companyName).toBe(quoteA.tenant.name);
    await decide(a.token, 'accept').expect(200);
    expect((await version1(b.quoteId)).status).toBe('sent');
  });
});
