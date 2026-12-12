import type { INestApplication } from '@nestjs/common';
import { createTestApp } from './helpers/app.js';

describe('test database', () => {
  let app: INestApplication;
  let restoreEnv: () => void;

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp());
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });

  it('integration tests run against sitequote_test', async () => {
    const { PrismaService } = await import('../src/prisma/prisma.service.js');
    const rows = await app.get(PrismaService).$queryRaw<
      { db: string }[]
    >`SELECT current_database() AS db`;
    expect(rows[0].db).toBe('sitequote_test');
  });
});
