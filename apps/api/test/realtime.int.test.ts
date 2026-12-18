import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './helpers/app.js';
import { bearer } from './helpers/auth.js';
import { addMember, companyWithMember } from './helpers/company.js';
import { resetDb } from './helpers/db.js';
import { companyId, keyFor, sendInquiry } from './helpers/integration.js';
import { createQuote, inDays, ITEMS, saveContent } from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';

const WEB_ORIGIN = 'http://localhost:3000';
type Outcome = 'ready' | 'refused';

/** A company whose estimator has submitted version 1 of a quote (waiting for the manager). */
async function inReview(server: App) {
  const { owner, member: manager } = await companyWithMember(server, 'manager');
  const estimator = await addMember(
    server,
    owner.accessToken,
    'estimator',
    `est.${owner.email}`,
  );
  const quoteId = await createQuote(server, estimator.accessToken);
  await saveContent(server, estimator.accessToken, quoteId, 1, {
    validUntil: inDays(14),
    items: ITEMS,
  }).expect(200);
  await request(server)
    .post(`/v1/quotes/${quoteId}/versions/1/submit`)
    .set(bearer(estimator.accessToken))
    .expect(201);
  return { owner, manager, estimator, quoteId };
}

describe('realtime notifications', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let server: App;
  let url: string;
  const sockets: Socket[] = [];

  const ticket = async (token: string) =>
    (
      await request(server)
        .post('/v1/realtime/tickets')
        .set(bearer(token))
        .expect(201)
    ).body.ticket as string;

  /** Connects and waits until the server has joined the socket to its room, or refused it. */
  function connect(
    auth: { ticket?: string },
    origin = WEB_ORIGIN,
  ): Promise<{ socket: Socket; outcome: Outcome | 'connect_error' }> {
    const socket = io(url, {
      transports: ['websocket'],
      auth,
      reconnection: false,
      extraHeaders: { origin },
    });
    sockets.push(socket);
    return new Promise((resolve) => {
      socket.on('ready', () => resolve({ socket, outcome: 'ready' }));
      socket.on('disconnect', () => resolve({ socket, outcome: 'refused' }));
      socket.on('connect_error', () =>
        resolve({ socket, outcome: 'connect_error' }),
      );
    });
  }

  const nextNotification = (socket: Socket, ms = 3_000) =>
    new Promise<unknown>((resolve) => {
      const timer = setTimeout(() => resolve('none'), ms);
      socket.once('notification', (payload: unknown) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });

  const approve = (token: string, quoteId: string) =>
    request(server)
      .post(`/v1/quotes/${quoteId}/versions/1/approve`)
      .set(bearer(token))
      .expect(201);

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp({ SIGNUP_ENABLED: 'true' }));
    await app.listen(0);
    server = app.getHttpServer();
    url = `http://127.0.0.1:${(server as unknown as { address(): AddressInfo }).address().port}`;
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });
  beforeEach(async () => {
    await resetDb();
    resetThrottle(app);
  });
  afterEach(() => {
    for (const s of sockets.splice(0)) s.disconnect();
  });

  it('a ticket connects and the socket receives a notification after a transition', async () => {
    const { manager, estimator, quoteId } = await inReview(server);
    const { socket, outcome } = await connect({
      ticket: await ticket(estimator.accessToken),
    });
    expect(outcome).toBe('ready');
    const received = nextNotification(socket);
    await approve(manager.accessToken, quoteId);
    expect(await received).toEqual({ quoteId });
  });

  it('a partner inquiry reaches the socket with the request id', async () => {
    const { owner, estimator } = await inReview(server);
    const { socket, outcome } = await connect({
      ticket: await ticket(estimator.accessToken),
    });
    expect(outcome).toBe('ready');
    const received = nextNotification(socket);
    const tenantId = await companyId(server, owner.accessToken);
    const requestId = await sendInquiry(server, await keyFor(app, tenantId));
    expect(await received).toEqual({ requestId });
  });

  it('a ticket works once', async () => {
    const { estimator } = await inReview(server);
    const once = await ticket(estimator.accessToken);
    expect((await connect({ ticket: once })).outcome).toBe('ready');
    expect((await connect({ ticket: once })).outcome).toBe('refused');
  });

  it('an unknown ticket and no ticket are refused', async () => {
    expect((await connect({ ticket: 'x'.repeat(43) })).outcome).toBe('refused');
    expect((await connect({})).outcome).toBe('refused');
  });

  it('a socket in another company receives nothing', async () => {
    const a = await inReview(server);
    const b = await inReview(server);
    const mine = await connect({
      ticket: await ticket(a.estimator.accessToken),
    });
    const theirs = await connect({
      ticket: await ticket(b.estimator.accessToken),
    });
    const toMine = nextNotification(mine.socket);
    const toTheirs = nextNotification(theirs.socket, 1_000);
    await approve(a.manager.accessToken, a.quoteId);
    expect(await toMine).toEqual({ quoteId: a.quoteId });
    expect(await toTheirs).toBe('none');
  });

  it('a foreign Origin is refused', async () => {
    const { estimator } = await inReview(server);
    const { outcome } = await connect(
      { ticket: await ticket(estimator.accessToken) },
      'https://evil.example',
    );
    expect(outcome).toBe('connect_error');
  });

  it('the ticket endpoint needs a signed-in user', async () => {
    await request(server).post('/v1/realtime/tickets').expect(401);
  });
});

describe('realtime with Redis down', () => {
  let app: INestApplication | undefined;
  let restoreEnv: (() => void) | undefined;

  afterAll(async () => {
    await Promise.race([
      app?.close(),
      new Promise((r) => setTimeout(r, 3_000)),
    ]);
    restoreEnv?.();
  });

  it('the transition succeeds and the ticket endpoint answers 503', async () => {
    ({ app, restoreEnv } = await createTestApp({
      SIGNUP_ENABLED: 'true',
      REDIS_URL: 'redis://127.0.0.1:1',
    }));
    const server = app.getHttpServer();
    const { owner } = await companyWithMember(server, 'manager');
    const quoteId = await createQuote(server, owner.accessToken);
    await saveContent(server, owner.accessToken, quoteId, 1, {
      validUntil: inDays(14),
      items: ITEMS,
    }).expect(200);
    const started = Date.now();
    // The manager gets a notification, so a push is attempted against the dead Redis.
    await request(server)
      .post(`/v1/quotes/${quoteId}/versions/1/submit`)
      .set(bearer(owner.accessToken))
      .expect(201);
    expect(Date.now() - started).toBeLessThan(2_000);
    await request(server)
      .post('/v1/realtime/tickets')
      .set(bearer(owner.accessToken))
      .expect(503);
  }, 20_000);
});
