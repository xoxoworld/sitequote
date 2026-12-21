import type { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { MemoryMailer } from '../src/mail/mailer.js';
import type { OutboxWorker } from '../src/outbox/outbox.worker.js';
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
  let worker: OutboxWorker;
  let mailer: MemoryMailer;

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
    worker = app.get(
      (await import('../src/outbox/outbox.worker.js')).OutboxWorker,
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

  describe('completion', () => {
    type Company = Awaited<ReturnType<typeof acceptedQuote>>;
    const EMAIL = 'customer@example.com';
    const ids = async (q: Company) =>
      (
        await request(server)
          .get(`/v1/quotes/${q.quoteId}/progress`)
          .set(bearer(q.manager.accessToken))
          .expect(200)
      ).body.steps.map((s: { id: string }) => s.id) as string[];
    const setStatus = (q: Company, stepId: string, status: string) =>
      request(server)
        .patch(`/v1/progress/steps/${stepId}`)
        .set(bearer(q.estimator.accessToken))
        .send({ status })
        .expect(200);
    const emailRows = () =>
      prisma.outboxMessage.findMany({
        where: { kind: 'progress_complete_email' },
      });
    const version = (q: Company) =>
      prisma.quoteVersion.findFirstOrThrow({
        where: { quoteId: q.quoteId, versionNo: 1 },
      });

    it('the first full completion writes one email row; undo and redo writes none', async () => {
      const q = await acceptedQuote(server, { customerEmail: EMAIL });
      const [a, b] = await ids(q);
      await setStatus(q, a!, 'done');
      expect(await emailRows()).toHaveLength(0);
      await setStatus(q, b!, 'done');
      expect(await emailRows()).toHaveLength(1);
      const first = await version(q);
      expect(first.progressCompletedAt).not.toBeNull();
      expect(first.progressFirstCompletedAt).not.toBeNull();
      await setStatus(q, b!, 'in_progress');
      expect((await version(q)).progressCompletedAt).toBeNull();
      await setStatus(q, b!, 'done');
      expect(await emailRows()).toHaveLength(1);
      expect((await version(q)).progressFirstCompletedAt).toEqual(
        first.progressFirstCompletedAt,
      );
    });

    it('no customer email: first completion is recorded, no email row, later completions write none', async () => {
      const q = await acceptedQuote(server);
      const [a, b] = await ids(q);
      await setStatus(q, a!, 'done');
      await setStatus(q, b!, 'done');
      expect((await version(q)).progressFirstCompletedAt).not.toBeNull();
      await setStatus(q, b!, 'pending');
      await setStatus(q, b!, 'done');
      expect(await emailRows()).toHaveLength(0);
    });

    it('two staff finishing the last two steps at once: one first-completed time, one email row', async () => {
      const q = await acceptedQuote(server, { customerEmail: EMAIL });
      const [a, b] = await ids(q);
      await Promise.all([setStatus(q, a!, 'done'), setStatus(q, b!, 'done')]);
      expect(await emailRows()).toHaveLength(1);
      expect((await version(q)).progressCompletedAt).not.toBeNull();
    });

    it('deleting the only unfinished step completes the version; adding a step un-completes it', async () => {
      const q = await acceptedQuote(server, { customerEmail: EMAIL });
      const added = await request(server)
        .post(`/v1/quotes/${q.quoteId}/progress/steps`)
        .set(bearer(q.manager.accessToken))
        .send({ name: '추가' })
        .expect(201);
      for (const id of await ids(q))
        if (id !== added.body.id) await setStatus(q, id, 'done');
      expect((await version(q)).progressCompletedAt).toBeNull();
      await request(server)
        .delete(`/v1/progress/steps/${added.body.id}`)
        .set(bearer(q.manager.accessToken))
        .expect(204);
      expect((await version(q)).progressCompletedAt).not.toBeNull();
      expect(await emailRows()).toHaveLength(1);
      await request(server)
        .post(`/v1/quotes/${q.quoteId}/progress/steps`)
        .set(bearer(q.manager.accessToken))
        .send({ name: '보수' })
        .expect(201);
      expect((await version(q)).progressCompletedAt).toBeNull();
    });

    it('the worker sends the completion email with the link and closing date', async () => {
      const q = await acceptedQuote(server, { customerEmail: EMAIL });
      for (const id of await ids(q)) await setStatus(q, id, 'done');
      const [row] = await emailRows();
      await worker.process(row!.id);
      expect(mailer.sent).toHaveLength(1);
      const mail = mailer.sent[0]!;
      expect(mail.to).toBe(EMAIL);
      expect(mail.subject).toContain('공사가 완료되었습니다');
      expect(mail.text).toContain(`/q/${q.token}`);
      const closes = new Date(
        (await version(q)).progressCompletedAt!.getTime() + 90 * 86_400_000,
      );
      const closesOn = new Date(closes.getTime() + 9 * 3_600_000)
        .toISOString()
        .slice(0, 10);
      expect(mail.text).toContain(closesOn);
    });
  });

  describe('the customer progress view', () => {
    type Company = Awaited<ReturnType<typeof acceptedQuote>>;
    const MEMO = '내부 메모: 자재 단가 재협상';
    const DAY = 86_400_000;
    const PNG = readFileSync(new URL('./fixtures/photo.png', import.meta.url));
    const view = (token: string) =>
      request(server).get(`/v1/public/links/${token}`);
    const steps = async (q: Company) =>
      (
        await request(server)
          .get(`/v1/quotes/${q.quoteId}/progress`)
          .set(bearer(q.manager.accessToken))
          .expect(200)
      ).body.steps as { id: string }[];
    const uploadReady = async (q: Company, stepId: string) => {
      const res = await request(server)
        .post(`/v1/progress/steps/${stepId}/photos`)
        .set(bearer(q.manager.accessToken))
        .attach('file', PNG, 'p.png')
        .expect(201);
      for (const row of await prisma.outboxMessage.findMany({
        where: { kind: 'step_photo', processedAt: null },
      }))
        await worker.process(row.id);
      return res.body.id as string;
    };
    const completedDaysAgo = (q: Company, days: number) =>
      prisma.quoteVersion.updateMany({
        where: { quoteId: q.quoteId, versionNo: 1 },
        data: { progressCompletedAt: new Date(Date.now() - days * DAY) },
      });

    it('an accepted quote shows steps, overall and ready photos; never the memo', async () => {
      const q = await acceptedQuote(server);
      const [a, b] = await steps(q);
      await request(server)
        .patch(`/v1/progress/steps/${a!.id}`)
        .set(bearer(q.manager.accessToken))
        .send({ status: 'done', memo: MEMO, startDate: '2027-01-04' })
        .expect(200);
      const photoId = await uploadReady(q, a!.id);
      // A second photo still processing is not shown.
      await request(server)
        .post(`/v1/progress/steps/${b!.id}/photos`)
        .set(bearer(q.manager.accessToken))
        .attach('file', PNG, 'q.png')
        .expect(201);
      const res = await view(q.token).expect(200);
      expect(JSON.stringify(res.body)).not.toContain(MEMO);
      expect(res.body.progress).toEqual({
        overall: 50,
        completedAt: null,
        closesAt: null,
        steps: [
          {
            id: a!.id,
            name: expect.any(String),
            startDate: '2027-01-04',
            endDate: null,
            status: 'done',
            percent: 100,
            photos: [{ id: photoId }],
          },
          {
            id: b!.id,
            name: expect.any(String),
            startDate: null,
            endDate: null,
            status: 'pending',
            percent: 0,
            photos: [],
          },
        ],
      });
    });

    it('before acceptance progress is null', async () => {
      const q = await sentQuote(server);
      const res = await view(q.token).expect(200);
      expect(res.body.progress).toBeNull();
    });

    it('public photos: thumb and view are WebP; original and another version’s photo are 404', async () => {
      const q = await acceptedQuote(server);
      const other = await acceptedQuote(server);
      const [a] = await steps(q);
      const [o] = await steps(other);
      const mine = await uploadReady(q, a!.id);
      const theirs = await uploadReady(other, o!.id);
      const photo = (token: string, id: string, size: string) =>
        request(server).get(`/v1/public/links/${token}/photos/${id}/${size}`);
      for (const size of ['thumb', 'view']) {
        const r = await photo(q.token, mine, size).expect(200);
        expect(r.headers['content-type']).toBe('image/webp');
      }
      await photo(q.token, mine, 'original').expect(404);
      await photo(q.token, theirs, 'thumb').expect(404);
    });

    it('completed 91 days ago: the next view is 404 and records the closure; reopening keeps it closed', async () => {
      const q = await acceptedQuote(server);
      await completedDaysAgo(q, 91);
      await view(q.token).expect(404);
      const v = await prisma.quoteVersion.findFirstOrThrow({
        where: { quoteId: q.quoteId, versionNo: 1 },
      });
      expect(v.progressClosedAt).not.toBeNull();
      const [a] = await steps(q);
      // Staff routes still work on a closed version.
      await request(server)
        .patch(`/v1/progress/steps/${a!.id}`)
        .set(bearer(q.estimator.accessToken))
        .send({ status: 'in_progress', percent: 10 })
        .expect(200);
      const staff = await request(server)
        .get(`/v1/quotes/${q.quoteId}/progress`)
        .set(bearer(q.manager.accessToken))
        .expect(200);
      expect(staff.body.closedAt).not.toBeNull();
      await view(q.token).expect(404);
      await request(server).get(`/v1/public/links/${q.token}/pdf`).expect(404);
    });

    it('completed 91 days ago and nobody opened the link: a staff reopening still closes it', async () => {
      const q = await acceptedQuote(server);
      const [a, b] = await steps(q);
      for (const s of [a!, b!])
        await request(server)
          .patch(`/v1/progress/steps/${s.id}`)
          .set(bearer(q.manager.accessToken))
          .send({ status: 'done' })
          .expect(200);
      await completedDaysAgo(q, 91);
      await request(server)
        .patch(`/v1/progress/steps/${a!.id}`)
        .set(bearer(q.estimator.accessToken))
        .send({ status: 'in_progress', percent: 50 })
        .expect(200);
      const v = await prisma.quoteVersion.findFirstOrThrow({
        where: { quoteId: q.quoteId, versionNo: 1 },
      });
      expect(v.progressClosedAt).not.toBeNull();
      await view(q.token).expect(404);
    });

    it('completed 89 days ago: still open, with the closing date', async () => {
      const q = await acceptedQuote(server);
      await completedDaysAgo(q, 89);
      const res = await view(q.token).expect(200);
      expect(res.body.progress.closesAt).not.toBeNull();
    });
  });

  describe('the quote list', () => {
    it('carries progress only for an accepted quote', async () => {
      const q = await acceptedQuote(server);
      const sent = await sentQuote(server);
      const [a] = (
        await request(server)
          .get(`/v1/quotes/${q.quoteId}/progress`)
          .set(bearer(q.manager.accessToken))
          .expect(200)
      ).body.steps;
      await request(server)
        .patch(`/v1/progress/steps/${a.id}`)
        .set(bearer(q.manager.accessToken))
        .send({ status: 'done' })
        .expect(200);
      const list = async (token: string) =>
        (await request(server).get('/v1/quotes').set(bearer(token)).expect(200))
          .body.items;
      const [mine] = await list(q.manager.accessToken);
      expect(mine).toMatchObject({
        id: q.quoteId,
        liveVersion: null,
        progress: {
          versionNo: 1,
          overall: 50,
          completed: false,
          total: expect.any(Number),
        },
      });
      const [theirs] = await list(sent.manager.accessToken);
      expect(theirs).toMatchObject({ id: sent.quoteId, progress: null });
    });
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

    it('acceptance stores each step’s trade amount; they add up to the subtotal', async () => {
      const q = await acceptedQuote(server, { items: MIXED });
      const steps = await stepsOf(q.quoteId);
      expect(steps.map((s) => [s.name, s.contractAmount])).toEqual([
        ['철거', 200_000n],
        ['타일', 200_000n],
        ['도배', 100_000n],
      ]);
      const v = await prisma.quoteVersion.findFirstOrThrow({
        where: { quoteId: q.quoteId, versionNo: 1 },
      });
      expect(steps.reduce((sum, s) => sum + s.contractAmount, 0n)).toBe(
        v.subtotal,
      );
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

    it('a priced step cannot be deleted; renaming keeps its amount', async () => {
      const q = await acceptedQuote(server, { items: MIXED });
      const [first] = await stepIds(q);
      const res = await request(server)
        .delete(`/v1/progress/steps/${first}`)
        .set(bearer(q.owner.accessToken))
        .expect(409);
      expect(res.body.message).toBe('금액이 있는 공정은 지울 수 없습니다');
      await patch(first!, q.owner.accessToken, { name: '철거 공사' }).expect(200);
      const body = (await progress(q).expect(200)).body;
      expect(body.steps[0]).toMatchObject({
        name: '철거 공사',
        contractAmount: 200_000,
      });
      expect(body.steps).toHaveLength(3);
    });

    it('an added step is 0 won', async () => {
      const q = await acceptedQuote(server, { items: MIXED });
      const added = await request(server)
        .post(`/v1/quotes/${q.quoteId}/progress/steps`)
        .set(bearer(q.owner.accessToken))
        .send({ name: '준공 청소' })
        .expect(201);
      expect(added.body.contractAmount).toBe(0);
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
