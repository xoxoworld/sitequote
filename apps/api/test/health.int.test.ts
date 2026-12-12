import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './helpers/app.js';

const CLOSED_REDIS = 'redis://localhost:6390';
// Non-routable address: TCP connects hang instead of being refused.
const SILENT_DB =
  'postgresql://sitequote:sitequote@10.255.255.1:5432/sitequote';

async function withApp(
  env: Record<string, string>,
  fn: (server: App) => Promise<void>,
) {
  const { app, restoreEnv } = await createTestApp(env);
  try {
    await fn(app.getHttpServer());
  } finally {
    await app.close();
    restoreEnv();
  }
}

describe('health', () => {
  it('live is 200 even when dependencies are down', async () => {
    await withApp(
      { REDIS_URL: CLOSED_REDIS, DATABASE_URL: SILENT_DB },
      async (server) => {
        const res = await request(server).get('/v1/health/live').expect(200);
        expect(res.body.status).toBe('ok');
      },
    );
  });

  it('ready is 200 with database and redis up', async () => {
    await withApp({}, async (server) => {
      const res = await request(server).get('/v1/health/ready').expect(200);
      expect(res.body.details).toMatchObject({
        database: { status: 'up' },
        redis: { status: 'up' },
      });
    });
  });

  it('ready is 503 and names redis when redis is unreachable', async () => {
    await withApp({ REDIS_URL: CLOSED_REDIS }, async (server) => {
      const res = await request(server).get('/v1/health/ready').expect(503);
      expect(res.body.details.redis.status).toBe('down');
      expect(res.body.details.database.status).toBe('up');
    });
  });

  it('ready reports only up/down per dependency, no driver error text', async () => {
    await withApp(
      { REDIS_URL: CLOSED_REDIS, DATABASE_URL: SILENT_DB },
      async (server) => {
        const res = await request(server).get('/v1/health/ready').expect(503);
        expect(res.body).toEqual({
          status: 'error',
          details: { database: { status: 'down' }, redis: { status: 'down' } },
        });
      },
    );
  });

  it('ready is 503 within 1.5s when the database does not answer', async () => {
    await withApp({ DATABASE_URL: SILENT_DB }, async (server) => {
      const started = Date.now();
      const res = await request(server).get('/v1/health/ready').expect(503);
      expect(res.body.details.database.status).toBe('down');
      expect(Date.now() - started).toBeLessThan(1500);
    });
  });

  it('shuts down within 6s while a database connect is still pending', async () => {
    const { app, restoreEnv } = await createTestApp({
      DATABASE_URL: SILENT_DB,
    });
    try {
      await request(app.getHttpServer()).get('/v1/health/ready').expect(503);
      const started = Date.now();
      await app.close();
      expect(Date.now() - started).toBeLessThan(6000);
    } finally {
      restoreEnv();
    }
  });
});
