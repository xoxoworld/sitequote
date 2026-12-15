import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';

/**
 * Builds the real app with env overrides (test defaults below). ConfigModule reads env when app.module is first
 * imported, so each call resets the module cache and imports it fresh.
 */
export async function createTestApp(
  env: Record<string, string> = {},
): Promise<{ app: INestApplication; restoreEnv: () => void }> {
  const saved = { ...process.env };
  // Emails stay in memory, the queue worker is off unless a test turns it on, and each app
  // gets its own queue keys so apps never pick up each other's jobs.
  Object.assign(process.env, {
    MAIL_DRIVER: 'memory',
    WORKER_ENABLED: 'false',
    QUEUE_PREFIX: `test-${crypto.randomUUID()}`,
    STORAGE_PREFIX: `test-${crypto.randomUUID()}/`,
    ...env,
  });
  vi.resetModules();
  let app: INestApplication;
  try {
    const { AppModule } = await import('../../src/app.module.js');
    const { configureApp } = await import('../../src/app.setup.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  } catch (err) {
    process.env = saved;
    throw err;
  }
  return {
    app,
    restoreEnv: () => {
      process.env = saved;
    },
  };
}
