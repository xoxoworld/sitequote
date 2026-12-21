import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { startFakeBilling, type FakeBilling } from '../fake-billing.mjs';
import { createTestApp } from './app.js';
import { resetDb } from './db.js';
import { resetThrottle } from './throttle.js';

export const BILLING_SECRET = 'billing-test-secret-'.padEnd(40, 'x');

export type BillingApp = {
  fake: FakeBilling;
  app: INestApplication;
  server: App;
  prisma: PrismaService;
  /** Empty tables, throttle counters and fake billing: call in beforeEach. */
  reset(): Promise<void>;
  close(): Promise<void>;
};

/** The app with claims on against a fake billing service. */
export async function startBillingApp(
  env: Record<string, string> = {},
): Promise<BillingApp> {
  const fake = await startFakeBilling(BILLING_SECRET);
  const { app, restoreEnv } = await createTestApp({
    SIGNUP_ENABLED: 'true',
    BILLING_URL: fake.url,
    BILLING_HMAC_SECRET: BILLING_SECRET,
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
      fake.reset();
    },
    async close() {
      await app.close();
      restoreEnv();
      await fake.close();
    },
  };
}
