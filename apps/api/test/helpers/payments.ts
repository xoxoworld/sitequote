import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { startFakeToss, type FakeToss } from '../fake-toss.mjs';
import { createTestApp } from './app.js';
import { resetDb } from './db.js';
import { acceptedQuote } from './quotes.js';
import { resetThrottle } from './throttle.js';

// ITEMS total: (1,200,000 + 12.5 × 45,000) × 1.1 = 1,938,750 → deposit 193,875.
export const DEPOSIT = 193_875;

export type PaymentsApp = {
  fake: FakeToss;
  app: INestApplication;
  server: App;
  prisma: PrismaService;
  /** Empty tables, throttle counters and fake Toss: call in beforeEach. */
  reset(): Promise<void>;
  close(): Promise<void>;
};

/** The app with payments on against a fake Toss (short Toss timeout, so timeouts are quick). */
export async function startPaymentsApp(
  env: Record<string, string> = {},
): Promise<PaymentsApp> {
  const fake = await startFakeToss();
  const { app, restoreEnv } = await createTestApp({
    SIGNUP_ENABLED: 'true',
    TOSS_CLIENT_KEY: 'test_ck_x',
    TOSS_SECRET_KEY: 'test_sk_x',
    TOSS_API_URL: fake.url,
    TOSS_TIMEOUT_MS: '500',
    ...env,
  });
  const prisma = app.get(
    (await import('../../src/prisma/prisma.service.js')).PrismaService,
  );
  return {
    fake,
    app,
    server: app.getHttpServer(),
    prisma,
    async reset() {
      await resetDb();
      resetThrottle(app);
      fake.calls.length = 0;
      fake.payments.clear();
    },
    async close() {
      await app.close();
      restoreEnv();
      await fake.close();
    },
  };
}

export const openOrder = (server: App, token: string) =>
  request(server).post(`/v1/public/links/${token}/payment`);

export const confirmPayment = (server: App, token: string, body: object) =>
  request(server).post(`/v1/public/links/${token}/payment/confirm`).send(body);

/** An accepted quote, its order and a Toss authorisation for it (not confirmed yet). */
export async function authorised(
  server: App,
  fake: FakeToss,
  opts: { items?: object[] } = {},
) {
  const company = await acceptedQuote(server, opts);
  const o = (await openOrder(server, company.token).expect(200)).body as {
    orderId: string;
    amount: number;
  };
  const paymentKey = fake.approve(o.orderId, o.amount);
  return { ...company, orderId: o.orderId, paymentKey };
}

/**
 * A confirm that timed out on our side although Toss approved it: the row stays `confirming`
 * and the fake reports the payment `DONE`.
 */
export async function timedOutConfirm(server: App, fake: FakeToss) {
  const a = await authorised(server, fake);
  fake.failNext('timeout');
  await confirmPayment(server, a.token, {
    paymentKey: a.paymentKey,
    orderId: a.orderId,
    amount: DEPOSIT,
  }).expect(202);
  const payment = fake.payments.get(a.paymentKey)!;
  payment.status = 'DONE';
  payment.approvedAt = new Date().toISOString();
  return a;
}
