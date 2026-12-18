import type { INestApplication } from '@nestjs/common';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { resetDb } from './helpers/db.js';

describe('stage 9 schema', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let seq = 0;

  async function seedVersion() {
    const tenant = await prisma.tenant.create({ data: { name: 'pay' } });
    const user = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email: 'pay@example.com',
        name: 'pay',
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

  const payment = (v: Seed, status: string) => {
    seq += 1;
    return prisma.$executeRawUnsafe(
      `INSERT INTO payments (id, tenant_id, version_id, order_id, order_name, amount, status, updated_at)
       VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, 'n', 1000, $4::payment_status, now())`,
      v.tenantId,
      v.versionId,
      `order-${seq}`,
      status,
    );
  };

  const paymentId = async (v: Seed, status: string) => {
    await payment(v, status);
    const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT id FROM payments WHERE order_id = $1`,
      `order-${seq}`,
    );
    return rows[0]!.id;
  };

  const refund = (
    v: Seed,
    pid: string,
    o: {
      source: string;
      status: string;
      key?: string | null;
      actor?: string | null;
    },
  ) =>
    prisma.$executeRawUnsafe(
      `INSERT INTO payment_refunds (id, tenant_id, payment_id, source, idempotency_key, amount, reason, actor_id, status, updated_at)
       VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::refund_source, $4, 100, 'r', $5::uuid, $6::refund_status, now())`,
      v.tenantId,
      pid,
      o.source,
      o.key ?? null,
      o.actor ?? null,
      o.status,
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

  it('a second paid payment on one version is rejected', async () => {
    const v = await seedVersion();
    await payment(v, 'done');
    await expect(payment(v, 'partial_refunded')).rejects.toThrow(
      /payments_one_paid/,
    );
  });

  it('a second open payment on one version is rejected, but one beside an aborted one is fine', async () => {
    const v = await seedVersion();
    await payment(v, 'aborted');
    await payment(v, 'ready');
    await expect(payment(v, 'confirming')).rejects.toThrow(/payments_one_open/);
  });

  it('a second requested refund on one payment is rejected', async () => {
    const v = await seedVersion();
    const pid = await paymentId(v, 'done');
    await refund(v, pid, {
      source: 'staff',
      status: 'requested',
      key: 'k1',
      actor: v.userId,
    });
    await expect(
      refund(v, pid, {
        source: 'staff',
        status: 'requested',
        key: 'k2',
        actor: v.userId,
      }),
    ).rejects.toThrow(/payment_refunds_one_open/);
    await refund(v, pid, {
      source: 'staff',
      status: 'done',
      key: 'k3',
      actor: v.userId,
    });
  });

  it('an external refund must have no key and no actor; a staff refund needs both', async () => {
    const v = await seedVersion();
    const pid = await paymentId(v, 'done');
    await expect(
      refund(v, pid, { source: 'external', status: 'done', actor: v.userId }),
    ).rejects.toThrow(/check/i);
    await expect(
      refund(v, pid, { source: 'staff', status: 'done', key: 'k1' }),
    ).rejects.toThrow(/check/i);
    await refund(v, pid, { source: 'external', status: 'done' });
  });

  it('amounts must be positive', async () => {
    const v = await seedVersion();
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO payments (id, tenant_id, version_id, order_id, order_name, amount, updated_at)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 'o0', 'n', 0, now())`,
        v.tenantId,
        v.versionId,
      ),
    ).rejects.toThrow(/check/i);
  });

  it('deleting the version deletes its payments and refunds', async () => {
    const v = await seedVersion();
    const pid = await paymentId(v, 'done');
    await refund(v, pid, { source: 'external', status: 'done' });
    await prisma.quote.deleteMany({ where: { tenantId: v.tenantId } });
    const [p] = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) n FROM payments`,
    );
    const [r] = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) n FROM payment_refunds`,
    );
    expect([Number(p!.n), Number(r!.n)]).toEqual([0, 0]);
  });
});
