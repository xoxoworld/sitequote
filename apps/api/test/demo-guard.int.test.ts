import type { INestApplication } from '@nestjs/common';
import { DEMO_REFUSED } from '@sitequote/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { DEMO_TENANT_ID, DEMO_USER_IDS } from '../src/demo/demo.js';
import type { MemoryMailer } from '../src/mail/mailer.js';
import type { OutboxWorker } from '../src/outbox/outbox.worker.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer } from './helpers/auth.js';
import { companyWithMember } from './helpers/company.js';
import { resetDb } from './helpers/db.js';
import { demoTokens, seedDemoCompany } from './helpers/demo.js';
import {
  createQuote,
  inDays,
  ITEMS,
  saveContent,
  sentQuote,
} from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';

describe('demo accounts', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let mailer: MemoryMailer;
  let worker: OutboxWorker;
  let server: App;

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp({ SIGNUP_ENABLED: 'true' }));
    server = app.getHttpServer();
    prisma = app.get(
      (await import('../src/prisma/prisma.service.js')).PrismaService,
    );
    mailer = app.get((await import('../src/mail/mailer.js')).MAILER);
    worker = app.get(
      (await import('../src/outbox/outbox.worker.js')).OutboxWorker,
    );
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

  it('the owner cannot invite, cancel an invitation or change a role', async () => {
    await seedDemoCompany(app);
    const { owner } = await demoTokens(server);
    const invitation = await prisma.invitation.create({
      data: {
        tenantId: DEMO_TENANT_ID,
        email: 'waiting@example.com',
        role: 'manager',
        tokenHash: 'h',
        invitedById: DEMO_USER_IDS.owner,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });

    const refused = [
      await request(server)
        .post('/v1/invitations')
        .set(bearer(owner))
        .send({ email: 'friend@example.com', role: 'manager' }),
      await request(server)
        .delete(`/v1/invitations/${invitation.id}`)
        .set(bearer(owner)),
      await request(server)
        .patch(`/v1/members/${DEMO_USER_IDS.estimator}/role`)
        .set(bearer(owner))
        .send({ role: 'manager' }),
    ];
    for (const res of refused) {
      expect(res.status).toBe(403);
      expect(res.body.message).toBe(DEMO_REFUSED);
    }
    expect(await prisma.invitation.count()).toBe(1);
    const estimator = await prisma.user.findUniqueOrThrow({
      where: { id: DEMO_USER_IDS.estimator },
    });
    expect(estimator.role).toBe('estimator');
  });

  it('the owner can still list members and invitations', async () => {
    await seedDemoCompany(app);
    const { owner } = await demoTokens(server);
    for (const path of ['/v1/members', '/v1/invitations'])
      await request(server).get(path).set(bearer(owner)).expect(200);
  });

  it("another company's owner can still invite and change roles", async () => {
    const { owner, member } = await companyWithMember(server);
    await request(server)
      .post('/v1/invitations')
      .set(bearer(owner.accessToken))
      .send({ email: 'friend@example.com', role: 'manager' })
      .expect(201);
    await request(server)
      .patch(`/v1/members/${member.id}/role`)
      .set(bearer(owner.accessToken))
      .send({ role: 'estimator' })
      .expect(200);
  });

  const runLinkEmail = async () => {
    const row = await prisma.outboxMessage.findFirstOrThrow({
      where: { kind: 'quote_link_email' },
    });
    await worker.process(row.id);
    return prisma.outboxMessage.findUniqueOrThrow({ where: { id: row.id } });
  };

  it('a demo link email is marked done and never sent', async () => {
    await seedDemoCompany(app);
    const t = await demoTokens(server);
    const quoteId = await createQuote(server, t.estimator, {
      customerEmail: 'customer@example.com',
    });
    await saveContent(server, t.estimator, quoteId, 1, {
      validUntil: inDays(14),
      items: ITEMS,
    }).expect(200);
    for (const [action, token] of [
      ['submit', t.estimator],
      ['approve', t.manager],
      ['send', t.manager],
    ] as const)
      await request(server)
        .post(`/v1/quotes/${quoteId}/versions/1/${action}`)
        .set(bearer(token))
        .expect(201);

    const row = await runLinkEmail();
    expect(row.processedAt).not.toBeNull();
    expect(mailer.sent).toEqual([]);
  });

  it("another company's link email is sent", async () => {
    await sentQuote(server, { customerEmail: 'customer@example.com' });
    await runLinkEmail();
    expect(mailer.sent).toHaveLength(1);
  });
});
