import type { INestApplication } from '@nestjs/common';
import { createTestApp } from './helpers/app.js';

describe('PrismaService', () => {
  let app: INestApplication;
  let restoreEnv: () => void;

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp());
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });

  it('cancels a query that runs longer than 5s on an open connection', async () => {
    // Import after createTestApp: it reset the module cache, so this is the class the app uses.
    const { PrismaService } = await import('../src/prisma/prisma.service.js');
    const prisma = app.get(PrismaService);
    await prisma.$queryRaw`SELECT 1`; // connection is open
    const started = Date.now();
    await expect(prisma.$queryRaw`SELECT pg_sleep(10)`).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(7000);
  });
});
