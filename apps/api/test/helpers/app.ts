import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';

/**
 * Builds the real app with env overrides. ConfigModule reads env when app.module is first
 * imported, so each call resets the module cache and imports it fresh.
 */
export async function createTestApp(
  env: Record<string, string> = {},
): Promise<{ app: INestApplication; restoreEnv: () => void }> {
  const saved = { ...process.env };
  Object.assign(process.env, env);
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
