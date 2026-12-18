import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer, signUp } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { companyId, keyFor, sendInquiry } from './helpers/integration.js';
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

  describe('the API', () => {
    const list = (token: string, query = '') =>
      request(server).get(`/v1/notifications${query}`).set(bearer(token));
    const unread = async (token: string) =>
      (
        await request(server)
          .get('/v1/notifications/unread-count')
          .set(bearer(token))
          .expect(200)
      ).body.unread as number;

    it('lists my notifications newest first with quote number, version, customer and actor names', async () => {
      const { estimator, manager, quoteId } = await readyToSend(server);
      const res = await list(estimator.accessToken).expect(200);
      const quote = await prisma.quote.findUniqueOrThrow({
        where: { id: quoteId },
        include: { request: true },
      });
      const managerRow = await prisma.user.findUniqueOrThrow({
        where: { id: manager.id },
      });
      expect(res.body).toEqual({
        items: [
          {
            id: expect.any(String),
            kind: 'approved',
            quoteId,
            quoteNumber: quote.number,
            versionNo: 1,
            requestId: null,
            customerName: quote.request.customerName,
            actorName: managerRow.name,
            createdAt: expect.any(String),
            readAt: null,
          },
        ],
        nextCursor: null,
      });
    });

    it('a partner inquiry notifies everyone in that company, and lists next to quote notices', async () => {
      const { owner, manager, estimator } = await readyToSend(server);
      const other = await signUp(server);
      const tenantId = await companyId(server, owner.accessToken);
      const requestId = await sendInquiry(server, await keyFor(app, tenantId));

      const received = await rows('request_received');
      expect(received.map((r) => r.recipientId).sort()).toEqual(
        [owner.id, manager.id, estimator.id].sort(),
      );
      expect(
        received.every(
          (r) =>
            r.requestId === requestId &&
            r.versionId === null &&
            r.actorId === null &&
            r.readAt === null,
        ),
      ).toBe(true);

      const items = (await list(estimator.accessToken).expect(200)).body.items;
      expect(items.map((n: { kind: string }) => n.kind)).toEqual([
        'request_received',
        'approved',
      ]);
      expect(items[0]).toEqual({
        id: expect.any(String),
        kind: 'request_received',
        quoteId: null,
        quoteNumber: null,
        versionNo: null,
        requestId,
        customerName: '홍길동',
        actorName: null,
        createdAt: expect.any(String),
        readAt: null,
      });
      expect((await list(other.accessToken).expect(200)).body.items).toEqual(
        [],
      );
    });

    it('the unread count drops after reading one and after read-all', async () => {
      const company = await readyToSend(server);
      const second = await createQuote(server, company.estimator.accessToken);
      await saveContent(server, company.estimator.accessToken, second, 1, {
        validUntil: inDays(14),
        items: ITEMS,
      }).expect(200);
      await act(company.estimator.accessToken, second, 'submit').expect(201);
      expect(await unread(company.manager.accessToken)).toBe(2);
      const first = (await list(company.manager.accessToken).expect(200)).body
        .items[0];
      await request(server)
        .post(`/v1/notifications/${first.id}/read`)
        .set(bearer(company.manager.accessToken))
        .expect(204);
      await request(server)
        .post(`/v1/notifications/${first.id}/read`)
        .set(bearer(company.manager.accessToken))
        .expect(204);
      expect(await unread(company.manager.accessToken)).toBe(1);
      await request(server)
        .post('/v1/notifications/read-all')
        .set(bearer(company.manager.accessToken))
        .expect(204);
      expect(await unread(company.manager.accessToken)).toBe(0);
      expect(await unread(company.owner.accessToken)).toBe(2);
    });

    it("reading another user's notification is 404, also in another company", async () => {
      const company = await readyToSend(server);
      const mine = (await list(company.manager.accessToken).expect(200)).body
        .items[0];
      await request(server)
        .post(`/v1/notifications/${mine.id}/read`)
        .set(bearer(company.estimator.accessToken))
        .expect(404);
      const stranger = await signUp(server);
      await request(server)
        .post(`/v1/notifications/${mine.id}/read`)
        .set(bearer(stranger.accessToken))
        .expect(404);
      expect(await unread(company.manager.accessToken)).toBe(1);
      expect((await list(stranger.accessToken).expect(200)).body.items).toEqual(
        [],
      );
    });

    it('pages with a cursor', async () => {
      const company = await readyToSend(server);
      for (let i = 0; i < 2; i++) {
        const q = await createQuote(server, company.estimator.accessToken);
        await saveContent(server, company.estimator.accessToken, q, 1, {
          validUntil: inDays(14),
          items: ITEMS,
        }).expect(200);
        await act(company.estimator.accessToken, q, 'submit').expect(201);
      }
      const first = (
        await list(company.manager.accessToken, '?limit=2').expect(200)
      ).body;
      expect(first.items).toHaveLength(2);
      expect(first.nextCursor).toEqual(expect.any(String));
      const second = (
        await list(
          company.manager.accessToken,
          `?limit=2&cursor=${first.nextCursor}`,
        ).expect(200)
      ).body;
      expect(second.items).toHaveLength(1);
      expect(second.nextCursor).toBeNull();
    });
  });
});
