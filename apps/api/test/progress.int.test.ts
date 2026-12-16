import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { acceptedQuote, sentQuote } from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';

const item = (name: string) => ({
  name,
  unit: '식',
  quantity: '1',
  unitPrice: 100_000,
});
/** Five lines, three trade names. */
const MIXED = [
  item('철거'),
  item('타일'),
  item(' 타일 '),
  item('도배'),
  item('철거'),
];

describe('progress', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let server: App;

  const stepsOf = (quoteId: string) =>
    prisma.progressStep.findMany({
      where: { version: { quoteId, versionNo: 1 } },
      orderBy: { position: 'asc' },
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

  describe('steps on acceptance', () => {
    it('accepting creates one step per trade name in item order', async () => {
      const q = await acceptedQuote(server, { items: MIXED });
      const steps = await stepsOf(q.quoteId);
      expect(steps.map((s) => [s.position, s.name])).toEqual([
        [0, '철거'],
        [1, '타일'],
        [2, '도배'],
      ]);
      for (const s of steps) {
        expect(s).toMatchObject({
          status: 'pending',
          percent: 0,
          startDate: null,
          endDate: null,
          memo: null,
        });
      }
    });

    it('accepting twice (double click) creates the steps once', async () => {
      const q = await sentQuote(server, { items: MIXED });
      const accept = () =>
        request(server).post(`/v1/public/links/${q.token}/accept`);
      const [a, b] = await Promise.all([accept(), accept()]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(await stepsOf(q.quoteId)).toHaveLength(3);
    });

    it('request_changes and decline create no steps', async () => {
      const changes = await sentQuote(server);
      await request(server)
        .post(`/v1/public/links/${changes.token}/request-changes`)
        .send({ reason: '욕조를 빼 주세요' })
        .expect(200);
      const declined = await sentQuote(server);
      await request(server)
        .post(`/v1/public/links/${declined.token}/decline`)
        .send({ reason: 'price' })
        .expect(200);
      expect(await prisma.progressStep.count()).toBe(0);
    });
  });

  describe('staff step api', () => {
    type Company = Awaited<ReturnType<typeof acceptedQuote>>;
    const progress = (q: Company, token = q.manager.accessToken) =>
      request(server)
        .get(`/v1/quotes/${q.quoteId}/progress`)
        .set(bearer(token));
    const patch = (stepId: string, token: string, body: object) =>
      request(server)
        .patch(`/v1/progress/steps/${stepId}`)
        .set(bearer(token))
        .send(body);
    const stepIds = async (q: Company) =>
      (await progress(q).expect(200)).body.steps.map(
        (s: { id: string }) => s.id,
      ) as string[];

    it('GET progress lists the steps with overall 0 and memo', async () => {
      const q = await acceptedQuote(server, { items: MIXED });
      const res = await progress(q).expect(200);
      expect(res.body).toMatchObject({
        versionNo: 1,
        overall: 0,
        completedAt: null,
        closesAt: null,
        closedAt: null,
      });
      expect(res.body.steps).toHaveLength(3);
      expect(res.body.steps[0]).toMatchObject({
        name: '철거',
        startDate: null,
        endDate: null,
        status: 'pending',
        percent: 0,
        memo: null,
        photos: [],
      });
    });

    it('PATCH sets dates, status and memo; done makes percent 100; overall follows', async () => {
      const q = await acceptedQuote(server, { items: MIXED });
      const [first, second] = await stepIds(q);
      const res = await patch(first!, q.estimator.accessToken, {
        startDate: '2027-01-04',
        endDate: '2027-01-05',
        status: 'done',
        memo: '폐기물 반출 완료',
      }).expect(200);
      expect(res.body).toMatchObject({
        startDate: '2027-01-04',
        endDate: '2027-01-05',
        status: 'done',
        percent: 100,
        memo: '폐기물 반출 완료',
      });
      await patch(second!, q.estimator.accessToken, {
        status: 'in_progress',
        percent: 50,
      }).expect(200);
      expect((await progress(q).expect(200)).body.overall).toBe(50);
      const cleared = await patch(first!, q.estimator.accessToken, {
        memo: null,
        startDate: null,
        endDate: null,
      }).expect(200);
      expect(cleared.body).toMatchObject({
        memo: null,
        startDate: null,
        endDate: null,
      });
    });

    it('PATCH refuses percent while pending, start after end and a 101-char name', async () => {
      const q = await acceptedQuote(server);
      const [first] = await stepIds(q);
      await patch(first!, q.manager.accessToken, { percent: 30 }).expect(400);
      await patch(first!, q.manager.accessToken, {
        startDate: '2027-01-05',
        endDate: '2027-01-04',
      }).expect(400);
      await patch(first!, q.manager.accessToken, {
        name: 'x'.repeat(101),
      }).expect(400);
      await patch(first!, q.manager.accessToken, {
        startDate: '2027-02-30',
      }).expect(400);
    });

    it('an estimator records progress but cannot rename, add, delete or reorder', async () => {
      const q = await acceptedQuote(server);
      const ids = await stepIds(q);
      const est = q.estimator.accessToken;
      await patch(ids[0]!, est, { status: 'in_progress' }).expect(200);
      await patch(ids[0]!, est, { name: '새 이름' }).expect(403);
      await request(server)
        .post(`/v1/quotes/${q.quoteId}/progress/steps`)
        .set(bearer(est))
        .send({ name: '추가' })
        .expect(403);
      await request(server)
        .delete(`/v1/progress/steps/${ids[0]}`)
        .set(bearer(est))
        .expect(403);
      await request(server)
        .put(`/v1/quotes/${q.quoteId}/progress/order`)
        .set(bearer(est))
        .send({ stepIds: [...ids].reverse() })
        .expect(403);
    });

    it('POST appends a step at the end; DELETE removes it', async () => {
      const q = await acceptedQuote(server, { items: MIXED });
      const added = await request(server)
        .post(`/v1/quotes/${q.quoteId}/progress/steps`)
        .set(bearer(q.owner.accessToken))
        .send({ name: '  준공 청소 ' })
        .expect(201);
      expect(added.body).toMatchObject({
        name: '준공 청소',
        status: 'pending',
      });
      expect((await progress(q).expect(200)).body.steps.at(-1).id).toBe(
        added.body.id,
      );
      await request(server)
        .delete(`/v1/progress/steps/${added.body.id}`)
        .set(bearer(q.manager.accessToken))
        .expect(204);
      expect(await stepIds(q)).toHaveLength(3);
    });

    it('PUT order reorders; a stale id set → 409', async () => {
      const q = await acceptedQuote(server, { items: MIXED });
      const ids = await stepIds(q);
      const reversed = [...ids].reverse();
      const res = await request(server)
        .put(`/v1/quotes/${q.quoteId}/progress/order`)
        .set(bearer(q.manager.accessToken))
        .send({ stepIds: reversed })
        .expect(200);
      expect(res.body.steps.map((s: { id: string }) => s.id)).toEqual(reversed);
      await request(server)
        .post(`/v1/quotes/${q.quoteId}/progress/steps`)
        .set(bearer(q.manager.accessToken))
        .send({ name: '추가' })
        .expect(201);
      await request(server)
        .put(`/v1/quotes/${q.quoteId}/progress/order`)
        .set(bearer(q.manager.accessToken))
        .send({ stepIds: ids })
        .expect(409);
    });

    it('a quote that is not accepted: GET progress 404, adding a step 409', async () => {
      const q = await sentQuote(server);
      await progress(q as unknown as Company).expect(404);
      await request(server)
        .post(`/v1/quotes/${q.quoteId}/progress/steps`)
        .set(bearer(q.manager.accessToken))
        .send({ name: '추가' })
        .expect(409);
    });
  });
});
