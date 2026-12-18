import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { DEMO_TENANT_ID } from '../src/demo/demo.js';
import { generateIntegrationKey } from '../src/integrations/integration-key.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer, signUp } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { seedDemoCompany } from './helpers/demo.js';
import { resetThrottle } from './helpers/throttle.js';

const HOUR = 3_600_000;

export const INQUIRY = {
  name: '홍길동',
  phone: '010-1234-5678',
  category: '주거',
  region: '경기 화성시',
  description: '30평 아파트 욕실 두 곳 리모델링 상담 부탁드립니다.',
};

describe('partner inquiries', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let server: App;

  /** A key for the company, made the way the script makes it. */
  const keyFor = async (tenantId: string, revoked = false) => {
    const made = generateIntegrationKey();
    await prisma.integrationKey.create({
      data: {
        tenantId,
        name: 'jayeon',
        prefix: made.prefix,
        hash: made.hash,
        revokedAt: revoked ? new Date() : null,
      },
    });
    return made.key;
  };
  /** A signed-up company's id, owner token and key. */
  const company = async () => {
    const owner = await signUp(server);
    const me = await request(server)
      .get('/v1/me')
      .set(bearer(owner.accessToken))
      .expect(200);
    const tenantId = me.body.company.id as string;
    return { tenantId, token: owner.accessToken, key: await keyFor(tenantId) };
  };
  const send = (
    key: string | null,
    body: object = INQUIRY,
    idempotencyKey: string | null = crypto.randomUUID(),
  ) => {
    const req = request(server).post('/v1/integrations/inquiries');
    if (key !== null) req.set(bearer(key));
    if (idempotencyKey !== null) req.set('Idempotency-Key', idempotencyKey);
    return req.send(body);
  };
  const rows = (tenantId: string) =>
    prisma.quoteRequest.findMany({ where: { tenantId } });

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

  it('a missing, unknown or revoked key is 401, all alike', async () => {
    const { tenantId } = await company();
    const revoked = await keyFor(tenantId, true);
    const answers = [
      await send(null),
      await send('sq_unknown'),
      await send(revoked),
    ];
    for (const res of answers) expect(res.status).toBe(401);
    expect(new Set(answers.map((r) => JSON.stringify(r.body))).size).toBe(1);
    expect(await rows(tenantId)).toHaveLength(0);
  });

  it('the Idempotency-Key header is required and at most 100 characters', async () => {
    const { key } = await company();
    await send(key, INQUIRY, null).expect(400);
    await send(key, INQUIRY, 'x'.repeat(101)).expect(400);
    await send(key, INQUIRY, 'x'.repeat(100)).expect(201);
  });

  it('creates a request that came from the partner', async () => {
    const { tenantId, key } = await company();
    const res = await send(key, INQUIRY, 'inquiry-1').expect(201);
    const [row] = await rows(tenantId);
    expect(res.body).toEqual({ id: row!.id });
    expect(row).toMatchObject({
      customerName: '홍길동',
      customerPhone: '01012345678',
      customerEmail: null,
      category: '주거',
      region: '경기 화성시',
      source: 'integration',
      externalKey: 'inquiry-1',
      createdById: null,
    });
  });

  it('an empty category or region is stored as 미지정', async () => {
    const { tenantId, key } = await company();
    await send(key, { ...INQUIRY, category: '', region: undefined }).expect(
      201,
    );
    const [row] = await rows(tenantId);
    expect(row).toMatchObject({ category: '미지정', region: '미지정' });
  });

  it('the same Idempotency-Key again answers 200 with the same request', async () => {
    const { tenantId, key } = await company();
    const first = await send(key, INQUIRY, 'inquiry-1').expect(201);
    const again = await send(
      key,
      { ...INQUIRY, name: '다른이름' },
      'inquiry-1',
    ).expect(200);
    expect(again.body).toEqual(first.body);
    expect(await rows(tenantId)).toHaveLength(1);
  });

  it('concurrent duplicates make one request', async () => {
    const { tenantId, key } = await company();
    const answers = await Promise.all([
      send(key, INQUIRY, 'inquiry-1'),
      send(key, INQUIRY, 'inquiry-1'),
    ]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(answers[0]!.body).toEqual(answers[1]!.body);
    expect(await rows(tenantId)).toHaveLength(1);
  });

  it('the company comes from the key, never from anything else', async () => {
    const a = await company();
    const b = await company();
    await send(a.key, { ...INQUIRY, tenantId: b.tenantId }).expect(201);
    expect(await rows(a.tenantId)).toHaveLength(1);
    expect(await rows(b.tenantId)).toHaveLength(0);
    const seen = await request(server)
      .get('/v1/quote-requests')
      .set(bearer(b.token))
      .expect(200);
    expect(seen.body.items).toHaveLength(0);
  });

  it('the demo company stores only masked personal data', async () => {
    await seedDemoCompany(app);
    const key = await keyFor(DEMO_TENANT_ID);
    await send(key, {
      ...INQUIRY,
      email: 'a@b.co',
      description: '010-1234-5678 로 연락 주세요',
    }).expect(201);
    const [row] = await rows(DEMO_TENANT_ID);
    expect(row).toMatchObject({
      customerName: '홍*동',
      customerPhone: '010****5678',
      customerEmail: null,
      description: '[가림] 로 연락 주세요',
    });
    const stored = JSON.stringify(row);
    expect(stored).not.toContain('홍길동');
    expect(stored).not.toContain('12345678');
    expect(stored).not.toContain('a@b.co');
  });

  it('another company stores what was sent', async () => {
    const { tenantId, key } = await company();
    await send(key, { ...INQUIRY, email: 'A@B.co' }).expect(201);
    const [row] = await rows(tenantId);
    expect(row).toMatchObject({
      customerName: '홍길동',
      customerEmail: 'a@b.co',
    });
  });

  it('rejects what jayeon would never send', async () => {
    const { key } = await company();
    await send(key, { ...INQUIRY, description: '짧은 내용입니다' }).expect(422);
    await send(key, { ...INQUIRY, phone: '12345' }).expect(422);
    await send(key, { ...INQUIRY, name: '' }).expect(422);
    await send(key, {
      ...INQUIRY,
      description: '가'.repeat(11 * 1024),
    }).expect(413);
  });

  it('the demo company takes 100 partner requests between resets, staff ones not counted', async () => {
    await seedDemoCompany(app);
    await prisma.demoState.create({
      data: {
        tenantId: DEMO_TENANT_ID,
        resetAt: new Date(Date.now() - HOUR),
        pendingVersionId: crypto.randomUUID(),
        progressVersionId: crypto.randomUUID(),
      },
    });
    const filler = (source: 'staff' | 'integration', count: number) =>
      prisma.quoteRequest.createMany({
        data: Array.from({ length: count }, () => ({
          tenantId: DEMO_TENANT_ID,
          customerName: '고객',
          customerPhone: '01000000000',
          region: '서울',
          category: '욕실',
          description: '방수 공사 문의입니다',
          source,
        })),
      });
    await filler('staff', 50);
    await filler('integration', 99);
    const key = await keyFor(DEMO_TENANT_ID);
    await send(key).expect(201);
    const refused = await send(key).expect(429);
    const retryAfter = Number(refused.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(24 * 3600);
  });

  it('60 calls an hour per key', async () => {
    const { key } = await company();
    const other = await company();
    resetThrottle(app);
    // With an email in the body: the per-account sign-in limit must not apply here.
    const withEmail = { ...INQUIRY, email: 'a@b.co' };
    for (let i = 0; i < 60; i++) await send(key, withEmail).expect(201);
    const limited = await send(key).expect(429);
    // jayeon backs off by Retry-After (the throttler alone would name it Retry-After-integration).
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    await send(other.key).expect(201);
  });

  it("the limit holds whatever the letter case of the path", async () => {
    const { key } = await company();
    resetThrottle(app);
    for (let i = 0; i < 60; i++) await send(key).expect(201);
    await request(server)
      .post("/V1/Integrations/Inquiries")
      .set(bearer(key))
      .set("Idempotency-Key", crypto.randomUUID())
      .send(INQUIRY)
      .expect(429);
  });

  it('marks the key as used and never echoes it', async () => {
    const { tenantId, key } = await company();
    const res = await send(key).expect(201);
    expect(JSON.stringify(res.body)).not.toContain(key);
    const stored = await prisma.integrationKey.findFirstOrThrow({
      where: { tenantId },
    });
    expect(stored.lastUsedAt).not.toBeNull();
  });
});
