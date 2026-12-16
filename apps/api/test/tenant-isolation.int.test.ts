import type { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './helpers/app.js';
import { bearer } from './helpers/auth.js';
import { companyWithMember } from './helpers/company.js';
import { resetDb } from './helpers/db.js';
import { acceptedQuote } from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';

const PNG = readFileSync(new URL('./fixtures/photo.png', import.meta.url));

/**
 * Company A's owner aims every route at company B's rows. Each later stage adds its routes
 * here: id routes must answer 404, list routes must hold no B rows.
 */
describe('tenant isolation', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let server: App;
  let a: Awaited<ReturnType<typeof companyWithMember>>;
  let b: Awaited<ReturnType<typeof companyWithMember>>;
  let bPendingInvitationId: string;
  let bRequestId: string;
  let bQuoteId: string;
  let bFreeRequestId: string;
  /** Another company's accepted quote and one of its steps. */
  let cAcceptedQuoteId: string;
  let cStepId: string;
  let cPhotoId: string;

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp({ SIGNUP_ENABLED: 'true' }));
    server = app.getHttpServer();
    await resetDb();
    resetThrottle(app);
    a = await companyWithMember(server);
    b = await companyWithMember(server);
    const inv = await request(server)
      .post('/v1/invitations')
      .set(bearer(b.owner.accessToken))
      .send({ email: 'pending.b@example.com', role: 'estimator' })
      .expect(201);
    bPendingInvitationId = inv.body.id;
    const req = await request(server)
      .post('/v1/quote-requests')
      .set(bearer(b.owner.accessToken))
      .send({
        customerName: 'B고객',
        customerPhone: '01000000000',
        region: 'r',
        category: 'c',
        description: 'd',
      })
      .expect(201);
    bRequestId = req.body.id;
    bQuoteId = (
      await request(server)
        .post(`/v1/quote-requests/${bRequestId}/quote`)
        .set(bearer(b.owner.accessToken))
        .expect(201)
    ).body.id;
    bFreeRequestId = (
      await request(server)
        .post('/v1/quote-requests')
        .set(bearer(b.owner.accessToken))
        .send({
          customerName: 'B고객2',
          customerPhone: '01000000000',
          region: 'r',
          category: 'c',
          description: 'd',
        })
        .expect(201)
    ).body.id;
    const c = await acceptedQuote(server);
    cAcceptedQuoteId = c.quoteId;
    cStepId = (
      await request(server)
        .get(`/v1/quotes/${c.quoteId}/progress`)
        .set(bearer(c.owner.accessToken))
        .expect(200)
    ).body.steps[0].id;
    cPhotoId = (
      await request(server)
        .post(`/v1/progress/steps/${cStepId}/photos`)
        .set(bearer(c.owner.accessToken))
        .attach('file', PNG, 'p.png')
        .expect(201)
    ).body.id;
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });

  const asA = () => bearer(a.owner.accessToken);

  it.each([
    [
      'PATCH /members/:id/role',
      () =>
        request(server)
          .patch(`/v1/members/${b.member.id}/role`)
          .set(asA())
          .send({ role: 'estimator' }),
    ],
    [
      'PATCH /members/:id/role (B owner)',
      () =>
        request(server)
          .patch(`/v1/members/${b.owner.id}/role`)
          .set(asA())
          .send({ role: 'estimator' }),
    ],
    [
      'DELETE /invitations/:id',
      () =>
        request(server)
          .delete(`/v1/invitations/${bPendingInvitationId}`)
          .set(asA()),
    ],
    [
      'GET /quote-requests/:id',
      () => request(server).get(`/v1/quote-requests/${bRequestId}`).set(asA()),
    ],
    [
      'GET /quotes/:id',
      () => request(server).get(`/v1/quotes/${bQuoteId}`).set(asA()),
    ],
    [
      'GET /quotes/:id/versions/1',
      () => request(server).get(`/v1/quotes/${bQuoteId}/versions/1`).set(asA()),
    ],
    [
      'PUT /quotes/:id/versions/1/content',
      () =>
        request(server)
          .put(`/v1/quotes/${bQuoteId}/versions/1/content`)
          .set(asA())
          .send({ validUntil: '2099-01-01', items: [] }),
    ],
    [
      'POST /quote-requests/:id/quote',
      () =>
        request(server)
          .post(`/v1/quote-requests/${bFreeRequestId}/quote`)
          .set(asA()),
    ],
    [
      'POST /quotes/:id/versions',
      () => request(server).post(`/v1/quotes/${bQuoteId}/versions`).set(asA()),
    ],
    [
      'POST /quotes/:id/versions/1/submit',
      () =>
        request(server)
          .post(`/v1/quotes/${bQuoteId}/versions/1/submit`)
          .set(asA()),
    ],
    [
      'POST /quotes/:id/versions/1/approve',
      () =>
        request(server)
          .post(`/v1/quotes/${bQuoteId}/versions/1/approve`)
          .set(asA()),
    ],
    [
      'POST /quotes/:id/versions/1/reject',
      () =>
        request(server)
          .post(`/v1/quotes/${bQuoteId}/versions/1/reject`)
          .set(asA())
          .send({ reason: 'x' }),
    ],
    [
      'GET /quotes/:id/progress',
      () =>
        request(server)
          .get(`/v1/quotes/${cAcceptedQuoteId}/progress`)
          .set(asA()),
    ],
    [
      'POST /quotes/:id/progress/steps',
      () =>
        request(server)
          .post(`/v1/quotes/${cAcceptedQuoteId}/progress/steps`)
          .set(asA())
          .send({ name: '추가' }),
    ],
    [
      'PUT /quotes/:id/progress/order',
      () =>
        request(server)
          .put(`/v1/quotes/${cAcceptedQuoteId}/progress/order`)
          .set(asA())
          .send({ stepIds: [cStepId] }),
    ],
    [
      'PATCH /progress/steps/:id',
      () =>
        request(server)
          .patch(`/v1/progress/steps/${cStepId}`)
          .set(asA())
          .send({ memo: 'x' }),
    ],
    [
      'POST /progress/steps/:id/photos',
      () =>
        request(server)
          .post(`/v1/progress/steps/${cStepId}/photos`)
          .set(asA())
          .attach('file', PNG, 'p.png'),
    ],
    [
      'GET /progress/photos/:id/original',
      () =>
        request(server)
          .get(`/v1/progress/photos/${cPhotoId}/original`)
          .set(asA()),
    ],
    [
      'DELETE /progress/photos/:id',
      () =>
        request(server).delete(`/v1/progress/photos/${cPhotoId}`).set(asA()),
    ],
    [
      'DELETE /progress/steps/:id',
      () => request(server).delete(`/v1/progress/steps/${cStepId}`).set(asA()),
    ],
  ])("%s on company B's id is 404", async (_name, call) => {
    await call().expect(404);
  });

  it.each([
    ['GET /members', '/v1/members', () => [b.owner.id, b.member.id]],
    ['GET /invitations', '/v1/invitations', () => [bPendingInvitationId]],
    ['GET /quote-requests', '/v1/quote-requests', () => [bRequestId]],
    ['GET /quotes', '/v1/quotes', () => [bQuoteId]],
  ])('%s holds no company B rows', async (_name, path, bIds) => {
    const res = await request(server).get(path).set(asA()).expect(200);
    // Lists are either an array or a page: { items, nextCursor }.
    const rows = (Array.isArray(res.body) ? res.body : res.body.items) as {
      id: string;
    }[];
    const ids = rows.map((r) => r.id);
    for (const id of bIds()) expect(ids).not.toContain(id);
  });

  it("company B's rows are untouched", async () => {
    const res = await request(server)
      .get('/v1/members')
      .set(bearer(b.owner.accessToken))
      .expect(200);
    expect(
      res.body.find((m: { id: string }) => m.id === b.member.id).role,
    ).toBe('manager');
    const inv = await request(server)
      .get('/v1/invitations')
      .set(bearer(b.owner.accessToken))
      .expect(200);
    expect(inv.body.map((i: { id: string }) => i.id)).toContain(
      bPendingInvitationId,
    );
  });
});
