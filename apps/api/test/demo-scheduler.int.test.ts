import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { demoTokens } from './helpers/demo.js';

const linkFor = (server: App, kind: string) =>
  request(server).get(`/v1/public/demo/links/${kind}`);

describe('an API started with the demo on', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let server: App;

  beforeAll(async () => {
    await resetDb();
    ({ app, restoreEnv } = await createTestApp({ DEMO_ENABLED: 'true' }));
    server = app.getHttpServer();
    prisma = app.get(
      (await import('../src/prisma/prisma.service.js')).PrismaService,
    );
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });

  it('serves the demo at once', async () => {
    const t = await demoTokens(server);
    const res = await request(server)
      .get('/v1/quotes')
      .set(bearer(t.estimator))
      .expect(200);
    expect(res.body.items).toHaveLength(7);
  });

  it('the progress link shows the steps and their photos', async () => {
    const { body } = await linkFor(server, 'progress').expect(200);
    const view = await request(server)
      .get(`/v1/public/links/${body.token}`)
      .expect(200);
    expect(view.body.status).toBe('accepted');
    expect(view.body.progress.steps).toHaveLength(4);
    expect(
      view.body.progress.steps.flatMap((s: { photos: unknown[] }) => s.photos),
    ).toHaveLength(4);
  });

  it('the pending link opens a quote to decide on; once withdrawn it is 404', async () => {
    const { body } = await linkFor(server, 'pending').expect(200);
    const view = await request(server)
      .get(`/v1/public/links/${body.token}`)
      .expect(200);
    expect(view.body).toMatchObject({ status: 'sent', notice: null });

    const { manager } = await demoTokens(server);
    const quote = await prisma.quote.findFirstOrThrow({
      where: { number: view.body.quoteNumber },
    });
    await request(server)
      .post(`/v1/quotes/${quote.id}/versions/1/withdraw`)
      .set(bearer(manager))
      .expect(201);
    await linkFor(server, 'pending').expect(404);
  });

  it('an unknown kind is 404', async () => {
    await linkFor(server, 'everything').expect(404);
  });

  it('health/live is not rate limited', async () => {
    for (let i = 0; i < 150; i++)
      await request(server).get('/v1/health/live').expect(200);
  });
});

describe('other starts', () => {
  beforeEach(() => resetDb());

  it('resets with Redis unreachable too', async () => {
    const { app, restoreEnv } = await createTestApp({
      DEMO_ENABLED: 'true',
      REDIS_URL: 'redis://localhost:6399',
    });
    try {
      await linkFor(app.getHttpServer(), 'pending').expect(200);
    } finally {
      await app.close();
      restoreEnv();
    }
  });

  it('with the demo off there is no demo company and no example link', async () => {
    const { app, restoreEnv } = await createTestApp();
    try {
      const prisma = app.get(
        (await import('../src/prisma/prisma.service.js')).PrismaService,
      );
      expect(await prisma.tenant.count()).toBe(0);
      await linkFor(app.getHttpServer(), 'pending').expect(404);
    } finally {
      await app.close();
      restoreEnv();
    }
  });
});
