import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createTestApp } from './helpers/app.js';

describe('openapi and errors', () => {
  let app: INestApplication;
  let restoreEnv: () => void;

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp());
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });

  it('serves an OpenAPI 3 document listing the health routes', async () => {
    const res = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200);
    expect(res.body.openapi).toMatch(/^3\./);
    expect(res.body.info).toMatchObject({
      title: 'sitequote API',
      version: '0.1.0',
    });
    expect(Object.keys(res.body.paths)).toEqual(
      expect.arrayContaining(['/v1/health/live', '/v1/health/ready']),
    );
  });

  it('serves the Swagger UI at /docs', async () => {
    const res = await request(app.getHttpServer()).get('/docs').expect(200);
    expect(res.text).toMatch(/swagger/i);
  });

  it('answers unknown routes with JSON 404', async () => {
    const res = await request(app.getHttpServer()).get('/v1/nope').expect(404);
    expect(res.headers['content-type']).toMatch(/application\/json/);
  });
});
