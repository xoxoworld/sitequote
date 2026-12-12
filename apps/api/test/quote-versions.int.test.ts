import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer } from './helpers/auth.js';
import { companyWithMember } from './helpers/company.js';
import { resetDb } from './helpers/db.js';
import { createQuote, inDays, ITEMS, saveContent } from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';

describe('quote versions', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let server: App;

  const act = (token: string, quoteId: string, no: number, action: string) =>
    request(server)
      .post(`/v1/quotes/${quoteId}/versions/${no}/${action}`)
      .set(bearer(token));
  const newVersion = (token: string, quoteId: string) =>
    request(server).post(`/v1/quotes/${quoteId}/versions`).set(bearer(token));

  /** Owner authors version 1; the manager approves it. */
  async function approvedQuote() {
    const { owner, member: manager } = await companyWithMember(
      server,
      'manager',
    );
    const quoteId = await createQuote(server, owner.accessToken);
    await saveContent(server, owner.accessToken, quoteId, 1, {
      validUntil: inDays(14),
      items: ITEMS,
    }).expect(200);
    await act(owner.accessToken, quoteId, 1, 'submit').expect(201);
    await act(manager.accessToken, quoteId, 1, 'approve').expect(201);
    return { owner, manager, quoteId };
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

  it('a new version supersedes the approved one and copies its items', async () => {
    const { owner, manager, quoteId } = await approvedQuote();
    const res = await newVersion(manager.accessToken, quoteId).expect(201);
    expect(res.body).toMatchObject({
      versionNo: 2,
      status: 'draft',
      authorId: manager.id,
      total: 1_938_750,
      validUntil: inDays(14),
    });
    expect(res.body.items.map((i: { name: string }) => i.name)).toEqual([
      '철거',
      '타일',
    ]);
    const v1 = await request(server)
      .get(`/v1/quotes/${quoteId}/versions/1`)
      .set(bearer(owner.accessToken))
      .expect(200);
    expect(v1.body.status).toBe('superseded');
    expect(v1.body.history.at(-1)).toMatchObject({
      action: 'supersede',
      fromStatus: 'ready_to_send',
      toStatus: 'superseded',
      actor: { id: manager.id },
    });
  });

  it('a past validUntil becomes today + 30 days', async () => {
    const { manager, quoteId } = await approvedQuote();
    await prisma.quoteVersion.updateMany({
      data: { validUntil: new Date('2020-01-01T00:00:00Z') },
    });
    const res = await newVersion(manager.accessToken, quoteId).expect(201);
    expect(res.body.validUntil).toBe(inDays(30));
  });

  it('a new version while a draft is live is 409', async () => {
    const { owner } = await companyWithMember(server, 'manager');
    const quoteId = await createQuote(server, owner.accessToken);
    const res = await newVersion(owner.accessToken, quoteId).expect(409);
    expect(res.body.message).toBe("A new version can't be started now");
  });

  it('two new-version requests at once create exactly one', async () => {
    const { owner, manager, quoteId } = await approvedQuote();
    const results = await Promise.all([
      newVersion(owner.accessToken, quoteId),
      newVersion(manager.accessToken, quoteId),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.quoteVersion.count()).toBe(2);
    expect(
      await prisma.quoteTransition.count({ where: { action: 'supersede' } }),
    ).toBe(1);
  });

  it('the database refuses a second live version', async () => {
    const { owner } = await companyWithMember(server, 'manager');
    const quoteId = await createQuote(server, owner.accessToken);
    const v1 = await prisma.quoteVersion.findFirstOrThrow();
    await expect(
      prisma.quoteVersion.create({
        data: {
          tenantId: v1.tenantId,
          quoteId,
          versionNo: 2,
          authorId: owner.id,
          validUntil: v1.validUntil,
          status: 'in_review',
        },
      }),
    ).rejects.toThrow(/quote_versions_one_live|Unique constraint/);
  });
});
