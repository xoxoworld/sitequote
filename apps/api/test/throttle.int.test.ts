import type { INestApplication } from '@nestjs/common';
import { DEMO_EMAILS } from '@sitequote/shared';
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

  it('the shared demo accounts are not limited per account, only per address', async () => {
    for (let i = 0; i < 8; i++)
      await attempt(
        i % 2
          ? DEMO_EMAILS.owner
          : ' Owner@' + DEMO_EMAILS.owner.split('@')[1]!,
      ).expect(401);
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

describe('sign-in rate limit behind the web app', () => {
  const SECRET = 'web-proxy-secret-that-is-at-least-32-chars';
  let app: INestApplication;
  let restoreEnv: () => void;
  let server: App;

  const from = (ip: string, secret = SECRET, email = 'web@example.com') =>
    request(server)
      .post('/v1/auth/token')
      .set('X-Sitequote-Proxy', secret)
      .set('X-Sitequote-Client-Ip', ip)
      .send({ email, password: 'wrong password!' });

  beforeAll(async () => {
    await resetDb();
    ({ app, restoreEnv } = await createTestApp({ WEB_PROXY_SECRET: SECRET }));
    server = app.getHttpServer();
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });

  it('counts failed sign-ins per client IP the web app forwards', async () => {
    for (let i = 0; i < 5; i++) await from('203.0.113.1').expect(401);
    await from('203.0.113.1').expect(429);
    // Someone else, at another address, can still sign in to the same account.
    await from('198.51.100.7').expect(401);
  });

  it('ignores the forwarded IP when the secret is wrong', async () => {
    const wrong = 'not-the-secret-but-also-32-characters-long';
    for (let i = 0; i < 5; i++)
      await from(`10.1.0.${i}`, wrong, 'spoof2@example.com').expect(401);
    await from('10.1.0.99', wrong, 'spoof2@example.com').expect(429);
  });

  it('ignores a forwarded value that is not an IP address', async () => {
    for (let i = 0; i < 5; i++)
      await from(`junk-${i}`, SECRET, 'junk@example.com').expect(401);
    await from('junk-99', SECRET, 'junk@example.com').expect(429);
  });
});

describe('the web app header without a configured secret', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let server: App;

  beforeAll(async () => {
    await resetDb();
    ({ app, restoreEnv } = await createTestApp());
    server = app.getHttpServer();
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });

  it('is ignored', async () => {
    const from = (ip: string) =>
      request(server)
        .post('/v1/auth/token')
        .set('X-Sitequote-Proxy', '')
        .set('X-Sitequote-Client-Ip', ip)
        .send({ email: 'nosecret@example.com', password: 'wrong password!' });
    for (let i = 0; i < 5; i++) await from(`10.2.0.${i}`).expect(401);
    await from('10.2.0.99').expect(429);
  });
});
