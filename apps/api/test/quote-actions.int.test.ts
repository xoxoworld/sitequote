import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './helpers/app.js';
import { bearer } from './helpers/auth.js';
import { addMember, companyWithMember } from './helpers/company.js';
import { resetDb } from './helpers/db.js';
import { createQuote, inDays, ITEMS, saveContent } from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';

describe('allowed actions on quote versions', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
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
  const actions = async (token: string, quoteId: string) =>
    (
      await request(server)
        .get(`/v1/quotes/${quoteId}/versions/1`)
        .set(bearer(token))
        .expect(200)
    ).body.allowedActions as string[];
  const canStart = async (token: string, quoteId: string) =>
    (
      await request(server)
        .get(`/v1/quotes/${quoteId}`)
        .set(bearer(token))
        .expect(200)
    ).body.canStartNewVersion as boolean;

  async function team() {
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
    return { owner, manager, estimator, quoteId };
  }

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp({ SIGNUP_ENABLED: 'true' }));
    server = app.getHttpServer();
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });
  beforeEach(async () => {
    await resetDb();
    resetThrottle(app);
  });

  it('an estimator sees edit and submit on their draft, nothing on the in-review version', async () => {
    const { estimator, quoteId } = await team();
    expect(await actions(estimator.accessToken, quoteId)).toEqual([
      'edit',
      'submit',
    ]);
    await act(estimator.accessToken, quoteId, 'submit').expect(201);
    expect(await actions(estimator.accessToken, quoteId)).toEqual([]);
  });

  it("a manager sees approve and reject on an estimator's submitted version", async () => {
    const { manager, estimator, quoteId } = await team();
    expect(await actions(manager.accessToken, quoteId)).toEqual([]);
    await act(estimator.accessToken, quoteId, 'submit').expect(201);
    expect(await actions(manager.accessToken, quoteId)).toEqual([
      'approve',
      'reject',
    ]);
  });

  it('after a rejection the author sees edit again', async () => {
    const { manager, estimator, quoteId } = await team();
    await act(estimator.accessToken, quoteId, 'submit').expect(201);
    await act(manager.accessToken, quoteId, 'reject', {
      reason: '단가 확인',
    }).expect(201);
    expect(await actions(estimator.accessToken, quoteId)).toEqual([
      'edit',
      'submit',
    ]);
  });

  it('canStartNewVersion is true only when the live version is ready_to_send', async () => {
    const { manager, estimator, quoteId } = await team();
    expect(await canStart(estimator.accessToken, quoteId)).toBe(false);
    await act(estimator.accessToken, quoteId, 'submit').expect(201);
    expect(await canStart(estimator.accessToken, quoteId)).toBe(false);
    await act(manager.accessToken, quoteId, 'approve').expect(201);
    expect(await canStart(estimator.accessToken, quoteId)).toBe(true);
  });

  it('versions carry their author', async () => {
    const { estimator, quoteId } = await team();
    const v = await request(server)
      .get(`/v1/quotes/${quoteId}/versions/1`)
      .set(bearer(estimator.accessToken))
      .expect(200);
    expect(v.body.author).toEqual({ id: estimator.id, name: 'estimator' });
    const q = await request(server)
      .get(`/v1/quotes/${quoteId}`)
      .set(bearer(estimator.accessToken))
      .expect(200);
    expect(q.body.versions[0].author).toEqual({
      id: estimator.id,
      name: 'estimator',
    });
  });
});
