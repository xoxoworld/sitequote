import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './helpers/app.js';
import { signUp, type Tokens } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { resetThrottle } from './helpers/throttle.js';

describe('refresh tokens', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let server: App;

  const refresh = (token: string) =>
    request(server)
      .post('/v1/auth/token/refresh')
      .send({ refreshToken: token });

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

  it('refresh returns a new pair and the old refresh token stops working', async () => {
    const first = await signUp(server);
    const res = await refresh(first.refreshToken).expect(200);
    const next = res.body as Tokens;
    expect(next.refreshToken).not.toBe(first.refreshToken);
    await request(server)
      .get('/v1/me')
      .set('Authorization', `Bearer ${next.accessToken}`)
      .expect(200);
    await refresh(first.refreshToken).expect(401);
  });

  it('reusing a used refresh token revokes the family', async () => {
    const first = await signUp(server);
    const next = (await refresh(first.refreshToken).expect(200)).body as Tokens;
    await refresh(first.refreshToken).expect(401);
    await refresh(next.refreshToken).expect(401);
  });

  it('two parallel refreshes with one token: one 200, one 401, family revoked', async () => {
    const first = await signUp(server);
    const results = await Promise.all([
      refresh(first.refreshToken),
      refresh(first.refreshToken),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 401]);
    const winner = results.find((r) => r.status === 200)!.body as Tokens;
    await refresh(winner.refreshToken).expect(401);
  });

  it('revoke signs the device out', async () => {
    const first = await signUp(server);
    await request(server)
      .post('/v1/auth/token/revoke')
      .send({ refreshToken: first.refreshToken })
      .expect(204);
    await refresh(first.refreshToken).expect(401);
  });

  it('revoke of an unknown token is 204', async () => {
    await request(server)
      .post('/v1/auth/token/revoke')
      .send({ refreshToken: 'not-a-token' })
      .expect(204);
  });
});

describe('refresh tokens from the web servers', () => {
  const SECRET = 'web-proxy-secret-that-is-at-least-32-chars';
  let app: INestApplication;
  let restoreEnv: () => void;
  let server: App;

  const refresh = (token: string, secret = SECRET) =>
    request(server)
      .post('/v1/auth/token/refresh')
      .set('X-Sitequote-Proxy', secret)
      .send({ refreshToken: token });

  beforeAll(async () => {
    await resetDb();
    ({ app, restoreEnv } = await createTestApp({
      SIGNUP_ENABLED: 'true',
      WEB_PROXY_SECRET: SECRET,
    }));
    server = app.getHttpServer();
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });
  beforeEach(() => resetThrottle(app));

  it('two web servers renewing one session get the same pair, and it goes on working', async () => {
    const first = await signUp(server);
    const [a, b] = await Promise.all([
      refresh(first.refreshToken).expect(200),
      refresh(first.refreshToken).expect(200),
    ]);
    expect(a.body).toEqual(b.body);
    const late = await refresh(first.refreshToken).expect(200);
    expect(late.body).toEqual(a.body);
    await refresh(a.body.refreshToken).expect(200);
  });

  it('anyone else reusing the token still ends the session', async () => {
    const first = await signUp(server);
    const next = (await refresh(first.refreshToken).expect(200)).body as Tokens;
    await refresh(first.refreshToken, 'x'.repeat(40)).expect(401);
    await refresh(next.refreshToken).expect(401);
  });
});
