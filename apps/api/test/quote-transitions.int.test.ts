import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer, signUp } from './helpers/auth.js';
import { addMember, companyWithMember } from './helpers/company.js';
import { resetDb } from './helpers/db.js';
import { createQuote, inDays, ITEMS, saveContent } from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';

describe('quote transitions', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let server: App;

  const act = (
    token: string,
    quoteId: string,
    action: string,
    body: object = {},
  ) =>
    request(server)
      .post(`/v1/quotes/${quoteId}/versions/1/${action}`)
      .set(bearer(token))
      .send(body);
  const version = (token: string, quoteId: string) =>
    request(server)
      .get(`/v1/quotes/${quoteId}/versions/1`)
      .set(bearer(token))
      .expect(200);

  /** Owner + manager + estimator; the estimator has a submitted version with items. */
  async function submittedByEstimator() {
    const { owner, member: manager } = await companyWithMember(
      server,
      'manager',
    );
    const estimator = await addMember(
      server,
      owner.accessToken,
      'estimator',
      `est.${owner.email}`,
    );
    const quoteId = await createQuote(server, estimator.accessToken);
    await saveContent(server, estimator.accessToken, quoteId, 1, {
      validUntil: inDays(14),
      items: ITEMS,
    }).expect(200);
    await act(estimator.accessToken, quoteId, 'submit').expect(201);
    return { owner, manager, estimator, quoteId };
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

  it('estimator submits, manager approves: ready_to_send with two history rows', async () => {
    const { manager, estimator, quoteId } = await submittedByEstimator();
    const res = await act(manager.accessToken, quoteId, 'approve').expect(201);
    expect(res.body.status).toBe('ready_to_send');
    const v = await version(estimator.accessToken, quoteId);
    expect(
      v.body.history.map(
        (h: { action: string; fromStatus: string; toStatus: string }) => [
          h.action,
          h.fromStatus,
          h.toStatus,
        ],
      ),
    ).toEqual([
      ['submit', 'draft', 'in_review'],
      ['approve', 'in_review', 'ready_to_send'],
    ]);
    expect(v.body.history[1].actor).toEqual({ id: manager.id, name: 'Member' });
  });

  it('reject without a reason is 400; with one it returns to draft and is editable again', async () => {
    const { manager, estimator, quoteId } = await submittedByEstimator();
    await act(manager.accessToken, quoteId, 'reject').expect(400);
    await act(manager.accessToken, quoteId, 'reject', {
      reason: '단가 재확인 필요',
    }).expect(201);
    const v = await version(estimator.accessToken, quoteId);
    expect(v.body.status).toBe('draft');
    expect(v.body.history.at(-1)).toMatchObject({
      action: 'reject',
      reason: '단가 재확인 필요',
    });
    await saveContent(server, estimator.accessToken, quoteId, 1, {
      validUntil: inDays(14),
      items: [ITEMS[0]],
    }).expect(200);
  });

  it('two approvers approving at once: one 201, one 409, one history row', async () => {
    const { owner, manager, quoteId } = await submittedByEstimator();
    const results = await Promise.all([
      act(owner.accessToken, quoteId, 'approve'),
      act(manager.accessToken, quoteId, 'approve'),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.message).toBe(
      'Already handled',
    );
    expect(
      await prisma.quoteTransition.count({ where: { action: 'approve' } }),
    ).toBe(1);
  });

  it('the author cannot approve their own version', async () => {
    const { member: manager } = await companyWithMember(server, 'manager');
    const quoteId = await createQuote(server, manager.accessToken);
    await saveContent(server, manager.accessToken, quoteId, 1, {
      validUntil: inDays(14),
      items: ITEMS,
    }).expect(200);
    await act(manager.accessToken, quoteId, 'submit').expect(201);
    await act(manager.accessToken, quoteId, 'approve').expect(403);
  });

  it('a one-owner company: the owner approves their own version, selfApproved recorded', async () => {
    const { accessToken } = await signUp(server);
    const quoteId = await createQuote(server, accessToken);
    await saveContent(server, accessToken, quoteId, 1, {
      validUntil: inDays(14),
      items: ITEMS,
    }).expect(200);
    await act(accessToken, quoteId, 'submit').expect(201);
    await act(accessToken, quoteId, 'approve').expect(201);
    const v = await version(accessToken, quoteId);
    expect(v.body.history.at(-1)).toMatchObject({
      action: 'approve',
      selfApproved: true,
    });
  });

  it('approve on a draft is 409', async () => {
    const { owner, member: manager } = await companyWithMember(
      server,
      'manager',
    );
    const quoteId = await createQuote(server, owner.accessToken);
    const res = await act(manager.accessToken, quoteId, 'approve').expect(409);
    expect(res.body.status).toBe('draft');
  });

  it('submitting an empty version is 409', async () => {
    const { accessToken } = await signUp(server);
    const quoteId = await createQuote(server, accessToken);
    const res = await act(accessToken, quoteId, 'submit').expect(409);
    expect(res.body.message).toBe('Add at least one item before submitting');
  });

  it('an empty draft cannot be submitted, and the failed submit leaves it a draft with no history row', async () => {
    const { accessToken } = await signUp(server);
    const quoteId = await createQuote(server, accessToken);
    await saveContent(server, accessToken, quoteId, 1, {
      validUntil: inDays(14),
      items: ITEMS,
    }).expect(200);
    await prisma.quoteItem.deleteMany();
    const res = await act(accessToken, quoteId, 'submit').expect(409);
    expect(res.body.message).toBe('Add at least one item before submitting');
    expect((await prisma.quoteVersion.findFirstOrThrow()).status).toBe('draft');
    expect(
      await prisma.quoteTransition.count({ where: { action: 'submit' } }),
    ).toBe(0);
  });
});
