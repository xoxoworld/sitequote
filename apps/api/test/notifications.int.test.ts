import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer, signUp } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import {
  createQuote,
  inDays,
  ITEMS,
  readyToSend,
  saveContent,
} from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';

describe('notifications', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let server: App;

  const rows = (kind?: string) =>
    prisma.notification.findMany({
      where: kind ? { kind: kind as never } : {},
      orderBy: { createdAt: 'asc' },
    });
  const act = (token: string, quoteId: string, action: string, body = {}) =>
    request(server)
      .post(`/v1/quotes/${quoteId}/versions/1/${action}`)
      .set(bearer(token))
      .send(body);

  /** readyToSend, then sent; returns the link token too. */
  async function sent() {
    const company = await readyToSend(server);
    const res = await act(company.manager.accessToken, company.quoteId, 'send')
      .send({})
      .expect(201);
    const token = /\/q\/([A-Za-z0-9_-]{43})$/.exec(res.body.linkUrl)![1]!;
    return { ...company, token };
  }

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

  it('submit writes one row for each owner and manager, none for the author', async () => {
    const { owner, manager, estimator } = await readyToSend(server);
    const submitted = await rows('submitted');
    expect(submitted.map((r) => r.recipientId).sort()).toEqual(
      [owner.id, manager.id].sort(),
    );
    expect(submitted.every((r) => r.actorId === estimator.id)).toBe(true);
  });

  it('approve and reject notify the author only', async () => {
    const { estimator, manager } = await readyToSend(server);
    const approved = await rows('approved');
    expect(approved).toHaveLength(1);
    expect(approved[0]).toMatchObject({
      recipientId: estimator.id,
      actorId: manager.id,
    });

    const other = await readyToSend(server);
    const quoteId = await createQuote(server, other.estimator.accessToken);
    await saveContent(server, other.estimator.accessToken, quoteId, 1, {
      validUntil: inDays(14),
      items: ITEMS,
    }).expect(200);
    await act(other.estimator.accessToken, quoteId, 'submit').expect(201);
    await act(other.manager.accessToken, quoteId, 'reject', {
      reason: '단가 확인',
    }).expect(201);
    const rejected = await rows('rejected');
    expect(rejected.map((r) => r.recipientId)).toEqual([other.estimator.id]);
  });

  it('a customer decision notifies the author and the approver', async () => {
    const { token, estimator, manager } = await sent();
    await request(server)
      .post(`/v1/public/links/${token}/accept`)
      .send({})
      .expect(200);
    const accepted = await rows('customer_accepted');
    expect(accepted.map((r) => r.recipientId).sort()).toEqual(
      [estimator.id, manager.id].sort(),
    );
    expect(accepted.every((r) => r.actorId === null)).toBe(true);
  });

  it('a transition that loses a race writes no notification', async () => {
    const company = await readyToSend(server);
    const quoteId = await createQuote(server, company.estimator.accessToken);
    await saveContent(server, company.estimator.accessToken, quoteId, 1, {
      validUntil: inDays(14),
      items: ITEMS,
    }).expect(200);
    await act(company.estimator.accessToken, quoteId, 'submit').expect(201);
    const before = (await rows('approved')).length;
    const results = await Promise.all([
      act(company.manager.accessToken, quoteId, 'approve'),
      act(company.owner.accessToken, quoteId, 'approve'),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await rows('approved')).length - before).toBe(1);
  });

  it('an owner approving their own version (sole approver) notifies no one', async () => {
    const owner = await signUp(server);
    const quoteId = await createQuote(server, owner.accessToken);
    await saveContent(server, owner.accessToken, quoteId, 1, {
      validUntil: inDays(14),
      items: ITEMS,
    }).expect(200);
    await act(owner.accessToken, quoteId, 'submit').expect(201);
    await act(owner.accessToken, quoteId, 'approve').expect(201);
    expect(await rows()).toEqual([]);
  });
});
