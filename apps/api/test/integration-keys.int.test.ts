import type { INestApplication } from '@nestjs/common';
import { DEMO_REFUSED } from '@sitequote/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { hashIntegrationKey } from '../src/integrations/integration-key.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer, signUp } from './helpers/auth.js';
import { addMember, companyWithMember } from './helpers/company.js';
import { resetDb } from './helpers/db.js';
import { demoTokens, seedDemoCompany } from './helpers/demo.js';
import { resetThrottle } from './helpers/throttle.js';

describe('integration keys', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let server: App;

  const create = (token: string, name = 'jayeon 홈페이지') =>
    request(server)
      .post('/v1/integration-keys')
      .set(bearer(token))
      .send({ name });
  const list = (token: string) =>
    request(server).get('/v1/integration-keys').set(bearer(token));
  const revoke = (token: string, id: string) =>
    request(server)
      .post(`/v1/integration-keys/${id}/revoke`)
      .set(bearer(token));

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

  it('the owner makes a key that is shown once and stored only as a hash', async () => {
    const { accessToken } = await signUp(server);
    const made = (await create(accessToken).expect(201)).body;
    expect(made.key).toMatch(/^sq_/);
    expect(made).toMatchObject({
      name: 'jayeon 홈페이지',
      prefix: made.key.slice(0, 8),
      lastUsedAt: null,
      revokedAt: null,
    });
    const row = await prisma.integrationKey.findUniqueOrThrow({
      where: { id: made.id },
    });
    expect(row.hash).toBe(hashIntegrationKey(made.key));
    expect(JSON.stringify(row)).not.toContain(made.key);

    const listed = (await list(accessToken).expect(200)).body;
    expect(listed).toHaveLength(1);
    expect(listed[0]).not.toHaveProperty('key');
    expect(listed[0].id).toBe(made.id);
  });

  it('lists newest first', async () => {
    const { accessToken } = await signUp(server);
    const first = (await create(accessToken, 'first').expect(201)).body;
    const second = (await create(accessToken, 'second').expect(201)).body;
    const listed = (await list(accessToken).expect(200)).body;
    expect(listed.map((k: { id: string }) => k.id)).toEqual([
      second.id,
      first.id,
    ]);
  });

  it('managers and estimators cannot see or make keys', async () => {
    const { owner, member: manager } = await companyWithMember(server);
    const estimator = await addMember(
      server,
      owner.accessToken,
      'estimator',
      `estimator.${owner.email}`,
    );
    for (const token of [manager.accessToken, estimator.accessToken]) {
      await list(token).expect(403);
      await create(token).expect(403);
    }
  });

  it('revoking twice is fine and keeps the first time', async () => {
    const { accessToken } = await signUp(server);
    const made = (await create(accessToken).expect(201)).body;
    await revoke(accessToken, made.id).expect(204);
    const first = await prisma.integrationKey.findUniqueOrThrow({
      where: { id: made.id },
    });
    expect(first.revokedAt).not.toBeNull();
    await revoke(accessToken, made.id).expect(204);
    const again = await prisma.integrationKey.findUniqueOrThrow({
      where: { id: made.id },
    });
    expect(again.revokedAt).toEqual(first.revokedAt);
  });

  it("another company's key is 404", async () => {
    const a = await signUp(server);
    const b = await signUp(server);
    const made = (await create(a.accessToken).expect(201)).body;
    await revoke(b.accessToken, made.id).expect(404);
  });

  it('the demo owner can do nothing with keys', async () => {
    await seedDemoCompany(app);
    const { owner } = await demoTokens(server);
    const other = await signUp(server);
    const made = (await create(other.accessToken).expect(201)).body;
    for (const res of [
      await list(owner),
      await create(owner),
      await revoke(owner, made.id),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.message).toBe(DEMO_REFUSED);
    }
  });

  it('making and revoking are audited', async () => {
    const { accessToken } = await signUp(server);
    const made = (await create(accessToken).expect(201)).body;
    await revoke(accessToken, made.id).expect(204);
    const actions = (
      await prisma.auditLog.findMany({
        where: { targetId: made.id },
        orderBy: { createdAt: 'asc' },
      })
    ).map((a) => a.action);
    expect(actions).toEqual([
      'integration_key.created',
      'integration_key.revoked',
    ]);
  });
});
