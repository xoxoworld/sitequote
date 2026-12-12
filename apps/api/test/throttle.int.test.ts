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
    request(server).post('/v1/auth/token').send({ email, password: 'wrong password!' });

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
});
