import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './helpers/app.js';

/** Nothing listens on port 1: Redis is down for the whole test. */
const DEAD_REDIS = 'redis://127.0.0.1:1';

describe('with Redis down', () => {
  let app: INestApplication | undefined;
  let restoreEnv: (() => void) | undefined;

  afterAll(async () => {
    // Closing may wait on Redis; don't let it hold the suite.
    await Promise.race([
      app?.close(),
      new Promise((r) => setTimeout(r, 3_000)),
    ]);
    restoreEnv?.();
  });

  it('the API still starts with the queue worker on, and answers live', async () => {
    const started = createTestApp({
      REDIS_URL: DEAD_REDIS,
      WORKER_ENABLED: 'true',
    });
    const result = await Promise.race([
      started,
      new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), 5_000)),
    ]);
    expect(result).not.toBe('timeout');
    ({ app, restoreEnv } = result as Awaited<typeof started>);
    await request(app.getHttpServer()).get('/v1/health/live').expect(200);
  }, 15_000);
});
