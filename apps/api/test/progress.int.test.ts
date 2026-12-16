import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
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
});
