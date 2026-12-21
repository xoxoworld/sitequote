import type { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { OutboxWorker } from '../src/outbox/outbox.worker.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import type { StorageService } from '../src/storage/storage.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { acceptedQuote } from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

describe('step photos', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let worker: OutboxWorker;
  let storage: StorageService;
  let server: App;

  type Company = Awaited<ReturnType<typeof acceptedQuote>>;
  const firstStep = async (q: Company) =>
    (
      await request(server)
        .get(`/v1/quotes/${q.quoteId}/progress`)
        .set(bearer(q.manager.accessToken))
        .expect(200)
    ).body.steps[0].id as string;
  const upload = (stepId: string, token: string, body: Buffer, name: string) =>
    request(server)
      .post(`/v1/progress/steps/${stepId}/photos`)
      .set(bearer(token))
      .attach('file', body, name);
  const runJobs = async (kind: 'step_photo' | 'step_photo_delete') => {
    for (const row of await prisma.outboxMessage.findMany({ where: { kind } }))
      await worker.process(row.id);
  };

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp({ SIGNUP_ENABLED: 'true' }));
    server = app.getHttpServer();
    prisma = app.get(
      (await import('../src/prisma/prisma.service.js')).PrismaService,
    );
    worker = app.get(
      (await import('../src/outbox/outbox.worker.js')).OutboxWorker,
    );
    storage = app.get(
      (await import('../src/storage/storage.service.js')).StorageService,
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

  it('upload stores the original and answers processing; the job makes view and thumb; GET serves each size', async () => {
    const q = await acceptedQuote(server);
    const stepId = await firstStep(q);
    const res = await upload(
      stepId,
      q.estimator.accessToken,
      fixture('photo-exif.jpg'),
      'site.jpg',
    ).expect(201);
    expect(res.body).toMatchObject({ state: 'processing' });
    const get = (size: string) =>
      request(server)
        .get(`/v1/progress/photos/${res.body.id}/${size}`)
        .set(bearer(q.manager.accessToken));
    const original = await get('original').expect(200);
    expect(original.headers['content-type']).toBe('image/jpeg');
    expect(Buffer.from(original.body)).toEqual(fixture('photo-exif.jpg'));
    await get('thumb').expect(409);
    await runJobs('step_photo');
    for (const size of ['view', 'thumb']) {
      const r = await get(size).expect(200);
      expect(r.headers['content-type']).toBe('image/webp');
    }
    const steps = (
      await request(server)
        .get(`/v1/quotes/${q.quoteId}/progress`)
        .set(bearer(q.manager.accessToken))
    ).body.steps;
    expect(steps[0].photos).toEqual([
      expect.objectContaining({ id: res.body.id, state: 'ready' }),
    ]);
    await get('huge').expect(400);
  });

  it('refuses a pdf named photo.jpg (415), more than 10 MB (413) and the 31st photo (409)', async () => {
    const q = await acceptedQuote(server);
    const stepId = await firstStep(q);
    const token = q.manager.accessToken;
    await upload(
      stepId,
      token,
      fixture('not-an-image.pdf'),
      'photo.jpg',
    ).expect(415);
    const big = Buffer.alloc(10 * 1024 * 1024 + 1);
    fixture('photo-exif.jpg').copy(big);
    await upload(stepId, token, big, 'big.jpg').expect(413);
    const { tenantId } = await prisma.quote.findUniqueOrThrow({
      where: { id: q.quoteId },
    });
    await prisma.stepPhoto.createMany({
      data: Array.from({ length: 30 }, (_, i) => ({
        tenantId,
        stepId,
        contentType: 'image/jpeg',
        originalKey: `x/${i}`,
        createdById: q.manager.id,
      })),
    });
    await upload(stepId, token, fixture('photo.png'), 'p.png').expect(409);
  });

  it('refuses a small file that unpacks to more than 25 megapixels (413), and stores nothing', async () => {
    const q = await acceptedQuote(server);
    const stepId = await firstStep(q);
    const bomb = await sharp({
      create: { width: 5001, height: 5000, channels: 3, background: '#888' },
    })
      .jpeg()
      .toBuffer();
    expect(bomb.length).toBeLessThan(1024 * 1024);
    await upload(stepId, q.estimator.accessToken, bomb, 'big.jpg').expect(413);
    expect(await prisma.stepPhoto.count()).toBe(0);
    expect(
      await prisma.outboxMessage.count({ where: { kind: 'step_photo' } }),
    ).toBe(0);
  });

  it('a slow storage put (over the 5 s transaction limit) still uploads, and does not hold up step edits', async () => {
    const q = await acceptedQuote(server);
    const stepId = await firstStep(q);
    const put = storage.put.bind(storage);
    const spy = vi.spyOn(storage, 'put').mockImplementation(async (...args) => {
      await new Promise((r) => setTimeout(r, 6000));
      return put(...args);
    });
    try {
      const uploading = upload(
        stepId,
        q.manager.accessToken,
        fixture('photo.png'),
        'slow.png',
      );
      await new Promise((r) => setTimeout(r, 500));
      const started = Date.now();
      await request(server)
        .patch(`/v1/progress/steps/${stepId}`)
        .set(bearer(q.estimator.accessToken))
        .send({ memo: '업로드 중 수정' })
        .expect(200);
      expect(Date.now() - started).toBeLessThan(2000);
      const res = await uploading.expect(201);
      expect(res.body.state).toBe('processing');
    } finally {
      spy.mockRestore();
    }
  }, 20_000);

  it('a truncated jpeg is marked failed and the job does not retry', async () => {
    const q = await acceptedQuote(server);
    const stepId = await firstStep(q);
    const res = await upload(
      stepId,
      q.manager.accessToken,
      fixture('truncated.jpg'),
      't.jpg',
    ).expect(201);
    await runJobs('step_photo');
    const photo = await prisma.stepPhoto.findUniqueOrThrow({
      where: { id: res.body.id },
    });
    expect(photo.state).toBe('failed');
    const [job] = await prisma.outboxMessage.findMany({
      where: { kind: 'step_photo' },
    });
    expect(job).toMatchObject({ attempts: 0 });
    expect(job!.processedAt).not.toBeNull();
    await request(server)
      .get(`/v1/progress/photos/${res.body.id}/thumb`)
      .set(bearer(q.manager.accessToken))
      .expect(404);
  });

  it('deleting a photo removes the row at once and its files after the job', async () => {
    const q = await acceptedQuote(server);
    const stepId = await firstStep(q);
    const res = await upload(
      stepId,
      q.estimator.accessToken,
      fixture('photo.webp'),
      'p.webp',
    ).expect(201);
    await runJobs('step_photo');
    const photo = await prisma.stepPhoto.findUniqueOrThrow({
      where: { id: res.body.id },
    });
    await request(server)
      .delete(`/v1/progress/photos/${res.body.id}`)
      .set(bearer(q.estimator.accessToken))
      .expect(204);
    expect(await prisma.stepPhoto.count()).toBe(0);
    expect(await storage.get(photo.originalKey)).not.toBeNull();
    await runJobs('step_photo_delete');
    for (const key of [photo.originalKey, photo.viewKey!, photo.thumbKey!]) {
      expect(await storage.get(key)).toBeNull();
    }
  });

  it('deleting a step with photos queues one delete per photo; its queued thumbnail job finishes quietly', async () => {
    const q = await acceptedQuote(server);
    // Only a 0-won step (one staff added) can be deleted.
    const stepId = (
      await request(server)
        .post(`/v1/quotes/${q.quoteId}/progress/steps`)
        .set(bearer(q.manager.accessToken))
        .send({ name: '추가 공정' })
        .expect(201)
    ).body.id as string;
    for (const n of ['a.png', 'b.png'])
      await upload(
        stepId,
        q.manager.accessToken,
        fixture('photo.png'),
        n,
      ).expect(201);
    await request(server)
      .delete(`/v1/progress/steps/${stepId}`)
      .set(bearer(q.manager.accessToken))
      .expect(204);
    expect(
      await prisma.outboxMessage.count({
        where: { kind: 'step_photo_delete' },
      }),
    ).toBe(2);
    await runJobs('step_photo');
    await runJobs('step_photo_delete');
    const left = await prisma.outboxMessage.findMany({
      where: {
        processedAt: null,
        kind: { in: ['step_photo', 'step_photo_delete'] },
      },
    });
    expect(left).toEqual([]);
  });
});
