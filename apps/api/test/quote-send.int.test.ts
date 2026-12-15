import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { hashLinkToken } from '../src/links/link-token.js';
import type { MemoryMailer } from '../src/mail/mailer.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { readyToSend } from './helpers/quotes.js';
import { waitFor } from './helpers/seed.js';
import { resetThrottle } from './helpers/throttle.js';

const WEB = 'https://quotes.example.kr';
const LINK = new RegExp(`^${WEB}/q/([A-Za-z0-9_-]{43})$`);

describe('sending a version to the customer', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let server: App;
  let mailer: MemoryMailer;

  const act = (
    token: string,
    quoteId: string,
    action: 'send' | 'withdraw' | 'resend',
    body: object = {},
  ) =>
    request(server)
      .post(`/v1/quotes/${quoteId}/versions/1/${action}`)
      .set(bearer(token))
      .send(body);

  const tokenOf = (linkUrl: string) => LINK.exec(linkUrl)![1]!;
  const linkByToken = (token: string) =>
    prisma.customerLink.findUnique({
      where: { tokenHash: hashLinkToken(token) },
    });

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp({
      SIGNUP_ENABLED: 'true',
      WORKER_ENABLED: 'true',
      PUBLIC_WEB_URL: WEB,
    }));
    server = app.getHttpServer();
    prisma = app.get(
      (await import('../src/prisma/prisma.service.js')).PrismaService,
    );
    mailer = app.get((await import('../src/mail/mailer.js')).MAILER);
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });
  beforeEach(async () => {
    await resetDb();
    resetThrottle(app);
    mailer.sent.length = 0;
  });

  it('manager sends: status sent, linkUrl under PUBLIC_WEB_URL/q/, one email to the request address', async () => {
    const { manager, quoteId } = await readyToSend(server, {
      customerEmail: 'Customer@Example.com',
    });
    const res = await act(manager.accessToken, quoteId, 'send').expect(201);
    expect(res.body.version.status).toBe('sent');
    expect(res.body.emailed).toBe(true);
    expect(res.body.linkUrl).toMatch(LINK);
    await waitFor(() => mailer.sent.length === 1);
    expect(mailer.sent[0]!.to).toBe('customer@example.com');
    expect(mailer.sent[0]!.text).toContain(res.body.linkUrl);
    const link = await linkByToken(tokenOf(res.body.linkUrl));
    expect(link?.revokedAt).toBeNull();
  });

  it('no email on the request: emailed false, no outbox row', async () => {
    const { manager, quoteId } = await readyToSend(server);
    const res = await act(manager.accessToken, quoteId, 'send').expect(201);
    expect(res.body.emailed).toBe(false);
    expect(await prisma.outboxMessage.count()).toBe(0);
  });

  it('customerEmail at send is saved on the request and emailed', async () => {
    const { owner, quoteId } = await readyToSend(server);
    const res = await act(owner.accessToken, quoteId, 'send', {
      customerEmail: ' New@Example.com ',
    }).expect(201);
    expect(res.body.emailed).toBe(true);
    const quote = await prisma.quote.findUniqueOrThrow({
      where: { id: quoteId },
      include: { request: true },
    });
    expect(quote.request.customerEmail).toBe('new@example.com');
    await waitFor(() => mailer.sent.length === 1);
    expect(mailer.sent[0]!.to).toBe('new@example.com');
  });

  it('a bad customerEmail is 400', async () => {
    const { manager, quoteId } = await readyToSend(server);
    await act(manager.accessToken, quoteId, 'send', {
      customerEmail: 'not-an-email',
    }).expect(400);
  });

  it('estimator cannot send (403)', async () => {
    const { estimator, quoteId } = await readyToSend(server);
    await act(estimator.accessToken, quoteId, 'send').expect(403);
  });

  it('two concurrent sends: one 201, one 409, one active link', async () => {
    const { owner, manager, quoteId } = await readyToSend(server);
    const results = await Promise.all([
      act(owner.accessToken, quoteId, 'send'),
      act(manager.accessToken, quoteId, 'send'),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.customerLink.count()).toBe(1);
  });

  it('withdraw revokes the link and writes audit quote.link_withdrawn', async () => {
    const { manager, quoteId } = await readyToSend(server);
    const sent = await act(manager.accessToken, quoteId, 'send').expect(201);
    const res = await act(manager.accessToken, quoteId, 'withdraw').expect(201);
    expect(res.body.status).toBe('withdrawn');
    const link = await linkByToken(tokenOf(sent.body.linkUrl));
    expect(link?.revokedAt).not.toBeNull();
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'quote.link_withdrawn' },
    });
    expect(audit.targetId).toBe(link!.id);
  });

  it('withdraw by an estimator is 403; withdraw of an unsent version is 409', async () => {
    const { manager, estimator, quoteId } = await readyToSend(server);
    await act(manager.accessToken, quoteId, 'withdraw').expect(409);
    await act(manager.accessToken, quoteId, 'send').expect(201);
    await act(estimator.accessToken, quoteId, 'withdraw').expect(403);
  });

  it('resend gives a new token; the old one no longer resolves', async () => {
    const { manager, quoteId } = await readyToSend(server, {
      customerEmail: 'c@example.com',
    });
    const first = await act(manager.accessToken, quoteId, 'send').expect(201);
    await act(manager.accessToken, quoteId, 'withdraw').expect(201);
    const second = await act(manager.accessToken, quoteId, 'resend').expect(
      201,
    );
    expect(second.body.version.status).toBe('sent');
    expect(second.body.linkUrl).not.toBe(first.body.linkUrl);
    expect(
      (await linkByToken(tokenOf(first.body.linkUrl)))?.revokedAt,
    ).not.toBeNull();
    expect(
      (await linkByToken(tokenOf(second.body.linkUrl)))?.revokedAt,
    ).toBeNull();
    await waitFor(() => mailer.sent.length === 2);
    expect(mailer.sent[1]!.text).toContain(second.body.linkUrl);
  });

  it('send after validity passed is 409 and the view no longer offers send', async () => {
    const { manager, quoteId } = await readyToSend(server);
    await prisma.quoteVersion.updateMany({
      where: { quoteId },
      data: { validUntil: new Date('2020-01-01T00:00:00Z') },
    });
    const res = await act(manager.accessToken, quoteId, 'send').expect(409);
    expect(res.body.message).toBe('Validity has passed; start a new version');
    expect(await prisma.customerLink.count()).toBe(0);
    const v = await request(server)
      .get(`/v1/quotes/${quoteId}/versions/1`)
      .set(bearer(manager.accessToken))
      .expect(200);
    expect(v.body.allowedActions).toEqual([]);
  });

  it('resend after validity passed is 409', async () => {
    const { manager, quoteId } = await readyToSend(server);
    await act(manager.accessToken, quoteId, 'send').expect(201);
    await act(manager.accessToken, quoteId, 'withdraw').expect(201);
    await prisma.quoteVersion.updateMany({
      where: { quoteId },
      data: { validUntil: new Date('2020-01-01T00:00:00Z') },
    });
    const res = await act(manager.accessToken, quoteId, 'resend').expect(409);
    expect(res.body.message).toBe('Validity has passed; start a new version');
  });

  it("another company's quote is 404 for send, withdraw and resend", async () => {
    const a = await readyToSend(server);
    const b = await readyToSend(server);
    for (const action of ['send', 'withdraw', 'resend'] as const) {
      await act(b.manager.accessToken, a.quoteId, action).expect(404);
    }
  });

  it('the version view offers send, then withdraw, then resend to a manager', async () => {
    const { manager, quoteId } = await readyToSend(server);
    const actions = async () =>
      (
        await request(server)
          .get(`/v1/quotes/${quoteId}/versions/1`)
          .set(bearer(manager.accessToken))
          .expect(200)
      ).body.allowedActions;
    expect(await actions()).toEqual(['send']);
    await act(manager.accessToken, quoteId, 'send').expect(201);
    expect(await actions()).toEqual(['withdraw']);
    await act(manager.accessToken, quoteId, 'withdraw').expect(201);
    expect(await actions()).toEqual(['resend']);
  });

  it('new version after withdrawn supersedes it and it cannot be resent', async () => {
    const { manager, estimator, quoteId } = await readyToSend(server);
    await act(manager.accessToken, quoteId, 'send').expect(201);
    await act(manager.accessToken, quoteId, 'withdraw').expect(201);
    await request(server)
      .post(`/v1/quotes/${quoteId}/versions`)
      .set(bearer(estimator.accessToken))
      .expect(201);
    const v1 = await prisma.quoteVersion.findFirstOrThrow({
      where: { quoteId, versionNo: 1 },
    });
    expect(v1.status).toBe('superseded');
    await act(manager.accessToken, quoteId, 'resend').expect(409);
  });

  it('new version from sent is 409', async () => {
    const { manager, estimator, quoteId } = await readyToSend(server);
    await act(manager.accessToken, quoteId, 'send').expect(201);
    await request(server)
      .post(`/v1/quotes/${quoteId}/versions`)
      .set(bearer(estimator.accessToken))
      .expect(409);
  });
});
