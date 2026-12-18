import { Injectable, NotFoundException } from '@nestjs/common';
import type {
  CreatedIntegrationKey,
  IntegrationKeyView,
} from '@sitequote/shared';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import {
  generateIntegrationKey,
  hashIntegrationKey,
} from './integration-key.js';

const keyFields = {
  id: true,
  name: true,
  prefix: true,
  createdAt: true,
  lastUsedAt: true,
  revokedAt: true,
} as const;

/** How stale lastUsedAt may get before a request writes it again. */
const TOUCH_EVERY_MS = 3_600_000;

@Injectable()
export class IntegrationKeysService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list(actor: Principal): Promise<IntegrationKeyView<Date>[]> {
    return this.tenantDb.for(actor.tenantId).integrationKey.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: keyFields,
    });
  }

  /** The key itself is in this response and nowhere else. */
  async create(
    actor: Principal,
    name: string,
  ): Promise<CreatedIntegrationKey<Date>> {
    const { key, prefix, hash } = generateIntegrationKey();
    return this.tenantDb.for(actor.tenantId).$transaction(async (tx) => {
      const row = await tx.integrationKey.create({
        data: {
          tenantId: actor.tenantId,
          name,
          prefix,
          hash,
          createdById: actor.id,
        },
        select: keyFields,
      });
      await this.audit.record(tx, actor, 'integration_key.created', row.id, {
        name,
      });
      return { ...row, key };
    });
  }

  /** Idempotent: the first revocation time stays and is audited once. */
  async revoke(actor: Principal, id: string): Promise<void> {
    await this.tenantDb.for(actor.tenantId).$transaction(async (tx) => {
      const found = await tx.integrationKey.findUnique({
        where: { id },
        select: { revokedAt: true },
      });
      if (!found) throw new NotFoundException();
      if (found.revokedAt) return;
      await tx.integrationKey.update({
        where: { id },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(tx, actor, 'integration_key.revoked', id);
    });
  }

  /** The company a key belongs to, before any company is known; null for unknown or revoked. */
  async findActiveByKey(
    key: string,
  ): Promise<{ id: string; tenantId: string } | null> {
    return this.prisma.integrationKey.findFirst({
      where: { hash: hashIntegrationKey(key), revokedAt: null },
      select: { id: true, tenantId: true },
    });
  }

  /** Records use, at most once an hour per key. */
  async touch(id: string, now: Date): Promise<void> {
    await this.prisma.integrationKey.updateMany({
      where: {
        id,
        OR: [
          { lastUsedAt: null },
          { lastUsedAt: { lt: new Date(now.getTime() - TOUCH_EVERY_MS) } },
        ],
      },
      data: { lastUsedAt: now },
    });
  }
}
