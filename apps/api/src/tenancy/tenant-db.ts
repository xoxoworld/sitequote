import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

/* eslint-disable @typescript-eslint/no-explicit-any -- query args differ per operation; checked at runtime here */
type Args = Record<string, any>;

const WHERE_OPERATIONS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'delete',
  'deleteMany',
  'upsert',
]);
const CREATE_OPERATIONS = new Set(['create', 'createMany', 'createManyAndReturn']);

function withTenant(data: Args | undefined, tenantId: string): Args {
  checkNoTenantRelation(data);
  if (data?.tenantId !== undefined && data.tenantId !== tenantId) {
    throw new Error(`Refusing to write a row for another tenant (${String(data.tenantId)})`);
  }
  return { ...data, tenantId };
}

/** A nested `tenant: { connect }` would set tenant_id past the scalar check. */
function checkNoTenantRelation(data: Args | undefined): void {
  if (data && 'tenant' in data) throw new Error('Refusing to write the tenant relation; the scope sets tenantId');
}

function checkNoTenantChange(data: Args | undefined, tenantId: string): void {
  checkNoTenantRelation(data);
  if (data?.tenantId !== undefined && data.tenantId !== tenantId) {
    throw new Error('Refusing to move a row to another tenant');
  }
}

/** Adds the tenant to one operation's arguments. */
function scopeArgs(operation: string, args: Args | undefined, tenantId: string): Args {
  const scoped: Args = { ...args };
  if (WHERE_OPERATIONS.has(operation)) {
    // Spread first, so a caller-supplied tenantId cannot override the scope.
    scoped.where = { ...scoped.where, tenantId };
  }
  if (CREATE_OPERATIONS.has(operation)) {
    scoped.data = Array.isArray(scoped.data)
      ? scoped.data.map((d: Args) => withTenant(d, tenantId))
      : withTenant(scoped.data, tenantId);
  }
  if (operation === 'upsert') {
    scoped.create = withTenant(scoped.create, tenantId);
    checkNoTenantChange(scoped.update, tenantId);
  }
  if (operation === 'update' || operation === 'updateMany' || operation === 'updateManyAndReturn') {
    checkNoTenantChange(scoped.data, tenantId);
  }
  return scoped;
}

/**
 * The one way, outside the auth module, to reach company data. Every read, write and create
 * on the tenant-owned models is limited to `tenantId`; composite (tenant_id, id) foreign keys
 * stop cross-company references in the database as well.
 */
@Injectable()
export class TenantDb {
  constructor(private readonly prisma: PrismaService) {}

  for(tenantId: string) {
    const scope = {
      $allOperations({ operation, args, query }: { operation: string; args: any; query: (args: any) => Promise<any> }) {
        return query(scopeArgs(operation, args, tenantId));
      },
    };
    return this.prisma.$extends({
      name: 'tenant-scope',
      query: { user: scope, invitation: scope, auditLog: scope },
    });
  }
}

export type TenantClient = ReturnType<TenantDb['for']>;
