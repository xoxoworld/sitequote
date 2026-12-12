import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer, PASSWORD, signIn, signUp } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { resetThrottle } from './helpers/throttle.js';

async function startApp(env: Record<string, string> = {}) {
  const { app, restoreEnv } = await createTestApp({
    SIGNUP_ENABLED: 'true',
    ...env,
  });
  const prisma: PrismaService = app.get(
    (await import('../src/prisma/prisma.service.js')).PrismaService,
  );
  return { app, restoreEnv, prisma, server: app.getHttpServer() as App };
}

describe('auth', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let server: App;

  beforeAll(async () => {
    ({ app, restoreEnv, prisma, server } = await startApp());
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });
  beforeEach(async () => {
    await resetDb();
    resetThrottle(app);
  });

  it('sign-up creates a company and an owner, then /me shows them', async () => {
    const { accessToken, refreshToken, email } = await signUp(server, {
      companyName: '자연건설',
    });
    expect(typeof refreshToken).toBe('string');
    const me = await request(server)
      .get('/v1/me')
      .set(bearer(accessToken))
      .expect(200);
    expect(me.body).toMatchObject({
      email,
      role: 'owner',
      company: { name: '자연건설' },
    });
    expect(me.body).not.toHaveProperty('passwordHash');
  });

  it('sign-up is 404 and writes nothing when SIGNUP_ENABLED is false', async () => {
    const off = await startApp({ SIGNUP_ENABLED: 'false' });
    try {
      await request(off.server)
        .post('/v1/auth/sign-up')
        .send({
          companyName: 'C',
          name: 'N',
          email: 'n@example.com',
          password: PASSWORD,
        })
        .expect(404);
      expect(await off.prisma.tenant.count()).toBe(0);
    } finally {
      await off.app.close();
      off.restoreEnv();
    }
  });

  it('sign-up with an email in a different case is 409', async () => {
    await signUp(server, { email: 'kim@example.com' });
    await request(server)
      .post('/v1/auth/sign-up')
      .send({
        companyName: 'C',
        name: 'N',
        email: ' Kim@Example.COM ',
        password: PASSWORD,
      })
      .expect(409);
    expect(await prisma.tenant.count()).toBe(1);
  });

  it('sign-up with tenantId or role in the body is 400', async () => {
    const body = {
      companyName: 'C',
      name: 'N',
      email: 'n@example.com',
      password: PASSWORD,
    };
    await request(server)
      .post('/v1/auth/sign-up')
      .send({ ...body, tenantId: '00000000-0000-0000-0000-000000000000' })
      .expect(400);
    await request(server)
      .post('/v1/auth/sign-up')
      .send({ ...body, role: 'owner' })
      .expect(400);
    expect(await prisma.user.count()).toBe(0);
  });

  it('sign-up rejects a 9-character password', async () => {
    await request(server)
      .post('/v1/auth/sign-up')
      .send({
        companyName: 'C',
        name: 'N',
        email: 'n@example.com',
        password: '123456789',
      })
      .expect(400);
  });

  it('sign-in works with a padded, upper-case email', async () => {
    await signUp(server, { email: 'kim@example.com' });
    const tokens = await signIn(server, '  KIM@example.com ');
    await request(server)
      .get('/v1/me')
      .set(bearer(tokens.accessToken))
      .expect(200);
  });

  it('sign-in with a wrong password or unknown email is 401 with the same message', async () => {
    await signUp(server, { email: 'kim@example.com' });
    const wrong = await request(server)
      .post('/v1/auth/token')
      .send({ email: 'kim@example.com', password: 'wrong password!' })
      .expect(401);
    const unknown = await request(server)
      .post('/v1/auth/token')
      .send({ email: 'nobody@example.com', password: PASSWORD })
      .expect(401);
    expect(wrong.body.message).toBe('Invalid email or password');
    expect(unknown.body.message).toBe(wrong.body.message);
  });

  it('/me without a token is 401', async () => {
    await request(server).get('/v1/me').expect(401);
  });

  it('/me with a token of a deleted user is 401', async () => {
    const { accessToken, email } = await signUp(server);
    await prisma.user.delete({ where: { email } });
    await request(server).get('/v1/me').set(bearer(accessToken)).expect(401);
  });

  it('health stays public', async () => {
    await request(server).get('/v1/health/live').expect(200);
  });
});
