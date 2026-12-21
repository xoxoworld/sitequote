import type { INestApplication } from '@nestjs/common';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { resetDb } from './helpers/db.js';

describe('stage 11 schema', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let seq = 0;

  async function seedVersion() {
    const tenant = await prisma.tenant.create({ data: { name: 'chg' } });
    const user = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email: 'chg@example.com',
        name: 'chg',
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

  type Seed = Awaited<ReturnType<typeof seedVersion>>;

  const change = (v: Seed, no: number, status: string) =>
    prisma.$executeRawUnsafe(
      `INSERT INTO contract_changes (id, tenant_id, version_id, change_no, status, title, author_id, base_revision, updated_at)
       VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4::change_status, 't', $5::uuid, 0, now())`,
      v.tenantId,
      v.versionId,
      no,
      status,
      v.userId,
    );

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp());
    prisma = app.get(
      (await import('../src/prisma/prisma.service.js')).PrismaService,
    );
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });
  beforeEach(() => resetDb());

  it('a second change in progress on one version is rejected', async () => {
    const v = await seedVersion();
    await change(v, 1, 'draft');
    await expect(change(v, 2, 'sent')).rejects.toThrow(/contract_changes_one_open/);
  });

  it('finished changes pile up beside one in progress', async () => {
    const v = await seedVersion();
    await change(v, 1, 'accepted');
    await change(v, 2, 'declined');
    await change(v, 3, 'withdrawn');
    await expect(change(v, 4, 'draft')).resolves.toBe(1);
  });

  it('a contract whose parts do not add up is rejected', async () => {
    const v = await seedVersion();
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE quote_versions SET contract_supply = 100, contract_vat = 10, contract_total = 111 WHERE id = $1::uuid`,
        v.versionId,
      ),
    ).rejects.toThrow(/quote_versions_contract_check/);
  });

  it('a zero line is rejected', async () => {
    const v = await seedVersion();
    await change(v, 1, 'draft');
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO contract_change_lines (id, tenant_id, change_id, position, name, amount)
         SELECT gen_random_uuid(), tenant_id, id, 0, '타일', 0 FROM contract_changes WHERE version_id = $1::uuid`,
        v.versionId,
      ),
    ).rejects.toThrow(/contract_change_lines_amount_check/);
  });
});
