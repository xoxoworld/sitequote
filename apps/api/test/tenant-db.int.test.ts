import type { INestApplication } from '@nestjs/common';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import type { TenantDb } from '../src/tenancy/tenant-db.js';
import { createTestApp } from './helpers/app.js';
import { resetDb } from './helpers/db.js';

describe('TenantDb', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let tenantDb: TenantDb;
  let a: { tenantId: string; userId: string };
  let b: { tenantId: string; userId: string };

  async function seedTenant(name: string, email: string) {
    const tenant = await prisma.tenant.create({ data: { name } });
    const user = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email,
        name,
        passwordHash: 'x',
        role: 'owner',
      },
    });
    return { tenantId: tenant.id, userId: user.id };
  }

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp());
    // Imported after createTestApp, which reset the module cache: these are the app's classes.
    prisma = app.get(
      (await import('../src/prisma/prisma.service.js')).PrismaService,
    );
    tenantDb = app.get((await import('../src/tenancy/tenant-db.js')).TenantDb);
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });
  beforeEach(async () => {
    await resetDb();
    a = await seedTenant('A', 'a@example.com');
    b = await seedTenant('B', 'b@example.com');
  });

  it("findMany returns only the given tenant's rows", async () => {
    const users = await tenantDb.for(a.tenantId).user.findMany();
    expect(users.map((u) => u.id)).toEqual([a.userId]);
  });

  it("findUnique by another tenant's id returns null", async () => {
    expect(
      await tenantDb
        .for(a.tenantId)
        .user.findUnique({ where: { id: b.userId } }),
    ).toBeNull();
  });

  it("update of another tenant's row throws P2025 and changes nothing", async () => {
    await expect(
      tenantDb
        .for(a.tenantId)
        .user.update({ where: { id: b.userId }, data: { name: 'hacked' } }),
    ).rejects.toMatchObject({ code: 'P2025' });
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: b.userId } })).name,
    ).toBe('B');
  });

  it("deleteMany with no filter deletes only the given tenant's rows", async () => {
    await tenantDb.for(a.tenantId).auditLog.create({
      data: {
        tenantId: a.tenantId,
        actorId: a.userId,
        action: 't',
        targetId: 'x',
      },
    });
    await prisma.auditLog.create({
      data: {
        tenantId: b.tenantId,
        actorId: b.userId,
        action: 't',
        targetId: 'x',
      },
    });
    await tenantDb.for(a.tenantId).auditLog.deleteMany();
    expect(await prisma.auditLog.count()).toBe(1);
    expect(
      await prisma.auditLog.count({ where: { tenantId: b.tenantId } }),
    ).toBe(1);
  });

  it('create sets tenantId', async () => {
    // Typed callers pass tenantId; this proves the scope fills it in when it is missing.
    const data = {
      actorId: a.userId,
      action: 't',
      targetId: 'x',
    } as unknown as {
      tenantId: string;
      actorId: string;
      action: string;
      targetId: string;
    };
    const log = await tenantDb.for(a.tenantId).auditLog.create({ data });
    expect(log.tenantId).toBe(a.tenantId);
  });

  it('create with a different tenantId throws', async () => {
    await expect(
      tenantDb.for(a.tenantId).auditLog.create({
        data: {
          tenantId: b.tenantId,
          actorId: b.userId,
          action: 't',
          targetId: 'x',
        },
      }),
    ).rejects.toThrow(/tenant/i);
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it('the database rejects an invitation whose inviter belongs to another tenant', async () => {
    await expect(
      prisma.invitation.create({
        data: {
          tenantId: a.tenantId,
          invitedById: b.userId,
          email: 'x@example.com',
          role: 'manager',
          tokenHash: 'h',
          expiresAt: new Date(Date.now() + 1000),
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('update cannot move a row to another tenant through the tenant relation', async () => {
    await expect(
      tenantDb.for(a.tenantId).user.update({
        where: { id: a.userId },
        data: { tenant: { connect: { id: b.tenantId } } },
      }),
    ).rejects.toThrow(/tenant/i);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: a.userId } }))
        .tenantId,
    ).toBe(a.tenantId);
  });

  it('the database refuses to move a user who has audit entries to another tenant', async () => {
    await prisma.auditLog.create({
      data: {
        tenantId: a.tenantId,
        actorId: a.userId,
        action: 't',
        targetId: 'x',
      },
    });
    await expect(
      prisma.user.update({
        where: { id: a.userId },
        data: { tenantId: b.tenantId },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('exposes only the scoped models and $transaction', () => {
    const db = tenantDb.for(a.tenantId);
    // @ts-expect-error refresh tokens are not company data
    expect(db.refreshToken).toBeUndefined();
    // @ts-expect-error raw SQL would bypass the scope
    expect(db.$queryRaw).toBeUndefined();
    // @ts-expect-error the tenant table is the scope itself
    expect(db.tenant).toBeUndefined();
  });

  it('lockUsers uses the tenant of the transaction', async () => {
    const rows = await tenantDb
      .for(a.tenantId)
      .$transaction((tx) => tenantDb.lockUsers(tx, [a.userId, b.userId]));
    expect(rows).toEqual([{ id: a.userId, role: 'owner' }]);
  });
});
