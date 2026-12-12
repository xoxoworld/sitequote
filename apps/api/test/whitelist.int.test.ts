import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './helpers/app.js';
import { bearer, PASSWORD } from './helpers/auth.js';
import { companyWithMember } from './helpers/company.js';
import { resetDb } from './helpers/db.js';
import { resetThrottle } from './helpers/throttle.js';

/** Fields the server sets itself are refused in bodies, never quietly honored. */
describe('body whitelist', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let server: App;
  const OTHER = '00000000-0000-0000-0000-000000000000';

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp({ SIGNUP_ENABLED: 'true' }));
    server = app.getHttpServer();
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });
  beforeEach(async () => {
    await resetDb();
    resetThrottle(app);
  });

  it('invite with tenantId or role owner is 400', async () => {
    const { owner } = await companyWithMember(server);
    const invite = (body: object) =>
      request(server)
        .post('/v1/invitations')
        .set(bearer(owner.accessToken))
        .send(body);
    await invite({
      email: 'x@example.com',
      role: 'manager',
      tenantId: OTHER,
    }).expect(400);
    await invite({ email: 'x@example.com', role: 'owner' }).expect(400);
  });

  it('accept with tenantId, role or email is 400', async () => {
    const { owner } = await companyWithMember(server);
    const inv = await request(server)
      .post('/v1/invitations')
      .set(bearer(owner.accessToken))
      .send({ email: 'x@example.com', role: 'estimator' })
      .expect(201);
    const accept = (extra: object) =>
      request(server)
        .post('/v1/invitations/accept')
        .send({
          token: inv.body.token,
          name: 'X',
          password: PASSWORD,
          ...extra,
        });
    await accept({ tenantId: OTHER }).expect(400);
    await accept({ role: 'owner' }).expect(400);
    await accept({ email: 'other@example.com' }).expect(400);
    await accept({}).expect(201);
  });

  it('role change with tenantId is 400', async () => {
    const { owner, member } = await companyWithMember(server);
    await request(server)
      .patch(`/v1/members/${member.id}/role`)
      .set(bearer(owner.accessToken))
      .send({ role: 'estimator', tenantId: OTHER })
      .expect(400);
  });
});
