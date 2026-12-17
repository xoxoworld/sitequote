import type { INestApplication } from '@nestjs/common';
import { DEMO_LIMIT_REACHED } from '@sitequote/shared';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { DEMO_TENANT_ID, DEMO_USER_IDS } from '../src/demo/demo.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import type { StorageService } from '../src/storage/storage.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer, signUp } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { demoTokens, seedDemoCompany, sentDemoQuote } from './helpers/demo.js';
import { REQUEST_BODY } from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';

const PNG = readFileSync(new URL('./fixtures/photo.png', import.meta.url));
const HOUR = 3_600_000;

describe('demo daily limits', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let storage: StorageService;
  let server: App;
  let t: Awaited<ReturnType<typeof demoTokens>>;

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp({ SIGNUP_ENABLED: 'true' }));
    server = app.getHttpServer();
    prisma = app.get(
      (await import('../src/prisma/prisma.service.js')).PrismaService,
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
    await seedDemoCompany(app);
    await prisma.demoState.create({
      data: {
        tenantId: DEMO_TENANT_ID,
        resetAt: new Date(Date.now() - HOUR),
        pendingVersionId: crypto.randomUUID(),
        progressVersionId: crypto.randomUUID(),
      },
    });
    t = await demoTokens(server);
  });
  afterEach(() => vi.restoreAllMocks());

  const addRequests = (
    count: number,
    over: {
      tenantId?: string;
      createdAt?: Date;
      source?: 'staff' | 'integration';
    } = {},
  ) =>
    prisma.quoteRequest.createMany({
      data: Array.from({ length: count }, () => ({
        tenantId: DEMO_TENANT_ID,
        customerName: '고객',
        customerPhone: '01000000000',
        region: '서울',
        category: '욕실',
        description: '방수',
        ...over,
      })),
    });
  const postRequest = (token: string) =>
    request(server)
      .post('/v1/quote-requests')
      .set(bearer(token))
      .send(REQUEST_BODY);

  it('takes the 50th request and refuses the 51st', async () => {
    await addRequests(49);
    await postRequest(t.estimator).expect(201);
    const res = await postRequest(t.estimator).expect(403);
    expect(res.body.message).toBe(DEMO_LIMIT_REACHED);
    expect(await prisma.quoteRequest.count()).toBe(50);
  });

  it('counts neither requests from before the reset nor integration requests', async () => {
    await addRequests(50, { createdAt: new Date(Date.now() - 2 * HOUR) });
    await addRequests(50, { source: 'integration' });
    await postRequest(t.estimator).expect(201);
  });

  it('does not limit another company', async () => {
    const other = await signUp(server);
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: other.email },
    });
    await addRequests(51, { tenantId: user.tenantId });
    await postRequest(other.accessToken).expect(201);
  });

  /** An accepted demo quote: its id, version and first step. */
  const accepted = async () => {
    const { quoteId, token } = await sentDemoQuote(server, t);
    await request(server).post(`/v1/public/links/${token}/accept`).expect(200);
    const step = await prisma.progressStep.findFirstOrThrow();
    return { quoteId, versionId: step.versionId, stepId: step.id };
  };
  const upload = (stepId: string) =>
    request(server)
      .post(`/v1/progress/steps/${stepId}/photos`)
      .set(bearer(t.estimator))
      .attach('file', PNG, 'photo.png');
  const addPhotoJobs = (versionId: string, count: number) =>
    prisma.outboxMessage.createMany({
      data: Array.from({ length: count }, () => ({
        tenantId: DEMO_TENANT_ID,
        kind: 'step_photo' as const,
        versionId,
        dedupeKey: crypto.randomUUID(),
        payload: {},
        processedAt: new Date(),
      })),
    });

  it('refuses the 101st photo before storing anything, and deleting one frees no place', async () => {
    const { versionId, stepId } = await accepted();
    await addPhotoJobs(versionId, 99);
    const photo = await upload(stepId).expect(201);
    await request(server)
      .delete(`/v1/progress/photos/${photo.body.id}`)
      .set(bearer(t.estimator))
      .expect(204);

    const put = vi.spyOn(storage, 'put');
    const res = await upload(stepId).expect(403);
    expect(res.body.message).toBe(DEMO_LIMIT_REACHED);
    expect(put).not.toHaveBeenCalled();
  });

  it('takes the 50th added step and refuses the 51st; the steps of an acceptance do not count', async () => {
    const { quoteId } = await accepted();
    await prisma.auditLog.createMany({
      data: Array.from({ length: 49 }, () => ({
        tenantId: DEMO_TENANT_ID,
        actorId: DEMO_USER_IDS.manager,
        action: 'progress.step_added',
        targetId: crypto.randomUUID(),
      })),
    });
    const add = () =>
      request(server)
        .post(`/v1/quotes/${quoteId}/progress/steps`)
        .set(bearer(t.manager))
        .send({ name: '청소' });
    await add().expect(201);
    const res = await add().expect(403);
    expect(res.body.message).toBe(DEMO_LIMIT_REACHED);
  });
});
