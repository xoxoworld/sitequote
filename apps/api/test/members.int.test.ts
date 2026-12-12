import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer } from './helpers/auth.js';
import { companyWithMember } from './helpers/company.js';
import { resetDb } from './helpers/db.js';
import { resetThrottle } from './helpers/throttle.js';

describe('members', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let server: App;

  const setRole = (token: string, id: string, role: string) =>
    request(server)
      .patch(`/v1/members/${id}/role`)
      .set(bearer(token))
      .send({ role });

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

  it("lists only this company's members", async () => {
    const a = await companyWithMember(server);
    await companyWithMember(server);
    const res = await request(server)
      .get('/v1/members')
      .set(bearer(a.member.accessToken))
      .expect(200);
    expect(res.body.map((m: { id: string }) => m.id).sort()).toEqual(
      [a.owner.id, a.member.id].sort(),
    );
    expect(res.body[0]).not.toHaveProperty('passwordHash');
  });

  it("owner changes a member's role and it is audited", async () => {
    const { owner, member } = await companyWithMember(server);
    const res = await setRole(owner.accessToken, member.id, 'estimator').expect(
      200,
    );
    expect(res.body).toMatchObject({ id: member.id, role: 'estimator' });
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'member.role_changed' },
    });
    expect(log).toMatchObject({
      actorId: owner.id,
      targetId: member.id,
      data: { from: 'manager', to: 'estimator' },
    });
  });

  it('owner cannot change their own role', async () => {
    const { owner } = await companyWithMember(server);
    const res = await setRole(owner.accessToken, owner.id, 'manager').expect(
      409,
    );
    expect(res.body.message).toBe('You cannot change your own role');
  });

  it('a manager cannot change roles', async () => {
    const { owner, member } = await companyWithMember(server);
    await setRole(member.accessToken, owner.id, 'estimator').expect(403);
  });

  it('a lowered role applies to the very next request', async () => {
    const { owner, member } = await companyWithMember(server);
    await setRole(owner.accessToken, member.id, 'owner').expect(200);
    const invite = () =>
      request(server)
        .post('/v1/invitations')
        .set(bearer(member.accessToken))
        .send({ email: 'n@example.com', role: 'estimator' });
    await invite().expect(201);
    await setRole(owner.accessToken, member.id, 'manager').expect(200);
    await invite().expect(403);
  });

  it('two owners demoting each other at once leave the company with an owner', async () => {
    for (let run = 0; run < 5; run++) {
      await resetDb();
      resetThrottle(app);
      const { owner, member } = await companyWithMember(server);
      await setRole(owner.accessToken, member.id, 'owner').expect(200);
      const results = await Promise.all([
        setRole(owner.accessToken, member.id, 'estimator'),
        setRole(member.accessToken, owner.id, 'estimator'),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
      expect(await prisma.user.count({ where: { role: 'owner' } })).toBe(1);
    }
  });
});
