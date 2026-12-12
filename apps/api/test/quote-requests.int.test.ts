import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './helpers/app.js';
import { bearer, signUp } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { resetThrottle } from './helpers/throttle.js';

export const REQUEST = {
  customerName: '홍길동',
  customerPhone: '010-1234-5678',
  region: '서울 강남구',
  category: '리모델링',
  description: '30평 아파트 욕실 두 곳 리모델링',
};

describe('quote requests', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let server: App;

  const create = (token: string, body: object = REQUEST) =>
    request(server).post('/v1/quote-requests').set(bearer(token)).send(body);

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

  it('staff registers a request and reads it back', async () => {
    const { accessToken } = await signUp(server);
    const created = (await create(accessToken).expect(201)).body;
    expect(created).toMatchObject({
      ...REQUEST,
      customerPhone: '01012345678',
      customerEmail: null,
      source: 'staff',
      quoteId: null,
    });
    const read = await request(server)
      .get(`/v1/quote-requests/${created.id}`)
      .set(bearer(accessToken))
      .expect(200);
    expect(read.body).toEqual(created);
  });

  it('email is optional and normalized', async () => {
    const { accessToken } = await signUp(server);
    const res = await create(accessToken, {
      ...REQUEST,
      customerEmail: ' Hong@Example.COM ',
    }).expect(201);
    expect(res.body.customerEmail).toBe('hong@example.com');
  });

  it('rejects a bad phone and an empty description', async () => {
    const { accessToken } = await signUp(server);
    await create(accessToken, { ...REQUEST, customerPhone: '1234' }).expect(
      400,
    );
    await create(accessToken, { ...REQUEST, description: '' }).expect(400);
  });

  it('lists newest first with a cursor', async () => {
    const { accessToken } = await signUp(server);
    for (let i = 0; i < 25; i++) {
      await create(accessToken, {
        ...REQUEST,
        customerName: `고객${i}`,
      }).expect(201);
    }
    const first = await request(server)
      .get('/v1/quote-requests')
      .set(bearer(accessToken))
      .expect(200);
    expect(first.body.items).toHaveLength(20);
    expect(first.body.items[0].customerName).toBe('고객24');
    const second = await request(server)
      .get(
        `/v1/quote-requests?cursor=${encodeURIComponent(first.body.nextCursor)}`,
      )
      .set(bearer(accessToken))
      .expect(200);
    expect(second.body.items).toHaveLength(5);
    expect(second.body.nextCursor).toBeNull();
    const ids = [...first.body.items, ...second.body.items].map(
      (r: { id: string }) => r.id,
    );
    expect(new Set(ids).size).toBe(25);
  });

  it('a malformed cursor is 400', async () => {
    const { accessToken } = await signUp(server);
    await request(server)
      .get('/v1/quote-requests?cursor=garbage')
      .set(bearer(accessToken))
      .expect(400);
  });

  it('a well-formed cursor with a non-UUID id is 400', async () => {
    const { accessToken } = await signUp(server);
    const cursor = Buffer.from('2026-01-01T00:00:00.000Z|x').toString(
      'base64url',
    );
    await request(server)
      .get(`/v1/quote-requests?cursor=${cursor}`)
      .set(bearer(accessToken))
      .expect(400);
  });
});
