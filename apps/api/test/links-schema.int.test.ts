import type { INestApplication } from '@nestjs/common';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import type { TenantDb } from '../src/tenancy/tenant-db.js';
import { createTestApp } from './helpers/app.js';
import { resetDb } from './helpers/db.js';

describe('stage 4a schema', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let tenantDb: TenantDb;

  /** A company with one owner and one version of one quote. */
  async function seedVersion(name: string) {
    const tenant = await prisma.tenant.create({ data: { name } });
    const user = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email: `${name}@example.com`,
        name,
        passwordHash: 'x',
        role: 'owner',
      },
    });
    const request = await prisma.quoteRequest.create({
      data: {
        tenantId: tenant.id,
        customerName: '홍길동',
        customerPhone: '01012345678',
        region: '서울',
        category: '리모델링',
        description: '욕실',
      },
    });
    const quote = await prisma.quote.create({
      data: {
        tenantId: tenant.id,
        requestId: request.id,
        number: 'Q-2027-0001',
        createdById: user.id,
      },
    });
    const version = await prisma.quoteVersion.create({
      data: {
        tenantId: tenant.id,
        quoteId: quote.id,
        versionNo: 1,
        authorId: user.id,
        validUntil: new Date('2027-01-31T00:00:00Z'),
      },
    });
    return { tenantId: tenant.id, userId: user.id, versionId: version.id };
  }

  const link = (
    v: { tenantId: string; userId: string; versionId: string },
    tokenHash: string,
    revokedAt: Date | null = null,
  ) =>
    prisma.customerLink.create({
      data: {
        tenantId: v.tenantId,
        versionId: v.versionId,
        tokenHash,
        createdById: v.userId,
        revokedAt,
      },
    });

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp());
    prisma = app.get(
      (await import('../src/prisma/prisma.service.js')).PrismaService,
    );
    tenantDb = app.get((await import('../src/tenancy/tenant-db.js')).TenantDb);
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });
  beforeEach(() => resetDb());

  it('a second active link for one version violates customer_links_one_active', async () => {
    const v = await seedVersion('a');
    await link(v, 'h1');
    await expect(link(v, 'h2')).rejects.toThrow(
      /customer_links_one_active|Unique constraint/,
    );
  });

  it('a revoked link and a new active one can coexist', async () => {
    const v = await seedVersion('a');
    await link(v, 'h1', new Date());
    await expect(link(v, 'h2')).resolves.toBeDefined();
  });

  it("tenant-scoped client cannot read another company's outbox rows", async () => {
    const a = await seedVersion('a');
    const b = await seedVersion('b');
    await prisma.outboxMessage.create({
      data: {
        tenantId: b.tenantId,
        kind: 'quote_link_email',
        versionId: b.versionId,
        dedupeKey: 'x',
        payload: {},
      },
    });
    expect(await tenantDb.for(a.tenantId).outboxMessage.count()).toBe(0);
    expect(await tenantDb.for(b.tenantId).outboxMessage.count()).toBe(1);
  });

  it('one outbox message per version, kind and dedupe key', async () => {
    const v = await seedVersion('a');
    const data = {
      tenantId: v.tenantId,
      kind: 'expiry_reminder' as const,
      versionId: v.versionId,
      dedupeKey: 'once',
      payload: {},
    };
    await prisma.outboxMessage.create({ data });
    await expect(prisma.outboxMessage.create({ data })).rejects.toThrow();
  });

  it('one snapshot per version; transitions keep client ip and user agent', async () => {
    const v = await seedVersion('a');
    await prisma.quoteSnapshot.create({
      data: {
        tenantId: v.tenantId,
        versionId: v.versionId,
        data: { total: 1 },
      },
    });
    await expect(
      prisma.quoteSnapshot.create({
        data: { tenantId: v.tenantId, versionId: v.versionId, data: {} },
      }),
    ).rejects.toThrow();
    const t = await prisma.quoteTransition.create({
      data: {
        tenantId: v.tenantId,
        versionId: v.versionId,
        action: 'accept',
        fromStatus: 'sent',
        toStatus: 'accepted',
        clientIp: '203.0.113.7',
        userAgent: 'Mozilla/5.0',
      },
    });
    expect(t.clientIp).toBe('203.0.113.7');
  });
});
