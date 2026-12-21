import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { QuoteStatus, Role } from '../generated/prisma/enums.js';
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
const CREATE_OPERATIONS = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
]);

function withTenant(data: Args | undefined, tenantId: string): Args {
  checkNoTenantRelation(data);
  if (data?.tenantId !== undefined && data.tenantId !== tenantId) {
    throw new Error(
      `Refusing to write a row for another tenant (${String(data.tenantId)})`,
    );
  }
  return { ...data, tenantId };
}

/** A nested `tenant: { connect }` would set tenant_id past the scalar check. */
function checkNoTenantRelation(data: Args | undefined): void {
  if (data && 'tenant' in data)
    throw new Error(
      'Refusing to write the tenant relation; the scope sets tenantId',
    );
}

function checkNoTenantChange(data: Args | undefined, tenantId: string): void {
  checkNoTenantRelation(data);
  if (data?.tenantId !== undefined && data.tenantId !== tenantId) {
    throw new Error('Refusing to move a row to another tenant');
  }
}

/** Adds the tenant to one operation's arguments. */
function scopeArgs(
  operation: string,
  args: Args | undefined,
  tenantId: string,
): Args {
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
  if (
    operation === 'update' ||
    operation === 'updateMany' ||
    operation === 'updateManyAndReturn'
  ) {
    checkNoTenantChange(scoped.data, tenantId);
  }
  return scoped;
}

/** Company-owned models. Each stage adds its models here and nowhere else. */
const SCOPED_MODELS = [
  'user',
  'invitation',
  'auditLog',
  'quoteRequest',
  'quote',
  'quoteVersion',
  'quoteItem',
  'quoteTransition',
  'customerLink',
  'outboxMessage',
  'quoteSnapshot',
  'notification',
  'progressStep',
  'stepPhoto',
  'integrationKey',
  'payment',
  'paymentRefund',
  'contractChange',
  'contractChangeLine',
  'contractChangeEvent',
] as const;
type ScopedModel = (typeof SCOPED_MODELS)[number];

type Extended = ReturnType<TenantDb['extend']>;
type ExtendedTx = Parameters<Parameters<Extended['$transaction']>[0]>[0];

/** Inside a tenant transaction: the scoped models only. */
export type TenantTx = Pick<ExtendedTx, ScopedModel>;
/** The scoped models and a transaction; no raw SQL, no unscoped tables. */
export type TenantClient = Pick<Extended, ScopedModel> & {
  $transaction<T>(fn: (tx: TenantTx) => Promise<T>): Promise<T>;
};

function pickModels<T extends Record<ScopedModel, unknown>>(
  client: T,
): Pick<T, ScopedModel> {
  return Object.fromEntries(SCOPED_MODELS.map((m) => [m, client[m]])) as Pick<
    T,
    ScopedModel
  >;
}

/**
 * The one way, outside the auth module, to reach company data. Every read, write and create
 * on the tenant-owned models is limited to `tenantId`; composite (tenant_id, id) foreign keys
 * stop cross-company references in the database as well.
 */
@Injectable()
export class TenantDb {
  /** The raw transaction behind each narrowed one, for the few named raw queries below. */
  /** Each narrowed transaction maps to its raw one and the tenant it is scoped to. */
  private readonly rawTx = new WeakMap<
    object,
    { raw: ExtendedTx; tenantId: string }
  >();

  constructor(private readonly prisma: PrismaService) {}

  for(tenantId: string): TenantClient {
    const client = this.extend(tenantId);
    return {
      ...pickModels(client),
      $transaction: (fn) =>
        client.$transaction((tx) => {
          const narrowed = pickModels(tx);
          this.rawTx.set(narrowed, { raw: tx, tenantId });
          return fn(narrowed);
        }),
    };
  }

  /** Locks these users' rows (in id order, so two lockers cannot deadlock) and returns their roles. */
  lockUsers(
    tx: TenantTx,
    ids: string[],
  ): Promise<{ id: string; role: Role }[]> {
    const { raw, tenantId } = this.scopeOf(tx, 'lockUsers');
    return raw.$queryRaw<{ id: string; role: Role }[]>`
      SELECT id, role FROM users
      WHERE tenant_id = ${tenantId}::uuid AND id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
      ORDER BY id FOR UPDATE`;
  }

  /**
   * Locks one version row for the rest of the transaction and returns its status, or null when
   * this company has no such version. Step writes queue here, so "is every step done?" is
   * answered by one writer at a time.
   */
  async lockVersion(
    tx: TenantTx,
    versionId: string,
  ): Promise<{ status: QuoteStatus } | null> {
    const { raw, tenantId } = this.scopeOf(tx, 'lockVersion');
    const [row] = await raw.$queryRaw<{ status: QuoteStatus }[]>`
      SELECT status FROM quote_versions
      WHERE tenant_id = ${tenantId}::uuid AND id = ${versionId}::uuid
      FOR UPDATE`;
    return row ?? null;
  }

  /**
   * The next quote number in this company's year: one upsert that both creates the counter
   * and increments it, so concurrent quotes queue on the counter row and never share a number.
   */
  async nextQuoteSequence(tx: TenantTx, year: number): Promise<number> {
    const { raw, tenantId } = this.scopeOf(tx, 'nextQuoteSequence');
    const [row] = await raw.$queryRaw<{ last: number }[]>`
      INSERT INTO quote_number_counters (tenant_id, year, last)
      VALUES (${tenantId}::uuid, ${year}, 1)
      ON CONFLICT (tenant_id, year) DO UPDATE SET last = quote_number_counters.last + 1
      RETURNING last`;
    return row!.last;
  }

  /** The raw transaction and tenant behind a narrowed one; named raw queries use only these. */
  private scopeOf(tx: TenantTx, caller: string) {
    const scope = this.rawTx.get(tx);
    if (!scope) throw new Error(`${caller} needs a transaction from TenantDb`);
    return scope;
  }

  private extend(tenantId: string) {
    const scope = {
      $allOperations({
        operation,
        args,
        query,
      }: {
        operation: string;
        args: any;
        query: (args: any) => Promise<any>;
      }) {
        return query(scopeArgs(operation, args, tenantId));
      },
    };
    return this.prisma.$extends({
      name: 'tenant-scope',
      query: Object.fromEntries(SCOPED_MODELS.map((m) => [m, scope])) as Record<
        ScopedModel,
        typeof scope
      >,
    });
  }
}
