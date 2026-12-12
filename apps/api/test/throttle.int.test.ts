import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './helpers/app.js';
import { resetDb } from './helpers/db.js';

describe('sign-in rate limit', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let server: App;

  const attempt = (email: string) =>
    request(server)
      .post('/v1/auth/token')
      .send({ email, password: 'wrong password!' });

  beforeAll(async () => {
    await resetDb();
    ({ app, restoreEnv } = await createTestApp());
    server = app.getHttpServer();
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });

  it('the sixth failed sign-in for one email within 15 minutes is 429', async () => {
    for (let i = 0; i < 5; i++) await attempt('target@example.com').expect(401);
    await attempt(' Target@Example.com').expect(429);
  });

  it('another email from the same IP is not blocked', async () => {
    await attempt('someone-else@example.com').expect(401);
  });

  it('X-Forwarded-For is ignored when no proxy is trusted', async () => {
    const from = (ip: string) =>
      request(server)
        .post('/v1/auth/token')
        .set('X-Forwarded-For', ip)
        .send({ email: 'spoof@example.com', password: 'wrong password!' });
    for (let i = 0; i < 5; i++) await from(`10.0.0.${i}`).expect(401);
    await from('10.0.0.99').expect(429);
  });
});

describe('sign-in rate limit behind one proxy', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let server: App;

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp({ TRUST_PROXY_HOPS: '1' }));
    server = app.getHttpServer();
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });

  it('counts failed sign-ins per client IP, not per proxy', async () => {
    const from = (ip: string) =>
      request(server)
        .post('/v1/auth/token')
        .set('X-Forwarded-For', ip)
        .send({ email: 'staff@example.com', password: 'wrong password!' });
    for (let i = 0; i < 5; i++) await from('203.0.113.1').expect(401);
    await from('203.0.113.1').expect(429);
    // Someone else, at another address, can still sign in to the same account.
    await from('198.51.100.7').expect(401);
  });
});
