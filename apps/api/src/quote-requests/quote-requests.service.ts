import { Injectable, NotFoundException } from '@nestjs/common';
import type { Principal } from '../auth/principal.js';
import { afterCursor, decodeCursor, toPage } from '../common/cursor.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import type { CreateQuoteRequestDto } from './quote-requests.dto.js';

const requestFields = {
  id: true,
  customerName: true,
  customerPhone: true,
  customerEmail: true,
  region: true,
  category: true,
  description: true,
  source: true,
  createdAt: true,
} as const;

type RequestRow = { id: string; createdAt: Date } & Record<string, unknown>;

/** The quote made from this request; filled in once quotes exist (stage 3a, task 4). */
const withQuoteId = <T extends RequestRow>(row: T) => ({
  ...row,
  quoteId: null as string | null,
});

@Injectable()
export class QuoteRequestsService {
  constructor(private readonly tenantDb: TenantDb) {}

  async create(actor: Principal, dto: CreateQuoteRequestDto) {
    const row = await this.tenantDb.for(actor.tenantId).quoteRequest.create({
      data: {
        tenantId: actor.tenantId,
        ...dto,
        customerEmail: dto.customerEmail ?? null,
        createdById: actor.id,
      },
      select: requestFields,
    });
    return withQuoteId(row);
  }

  async list(actor: Principal, rawCursor: string | undefined, limit: number) {
    const cursor =
      rawCursor === undefined ? undefined : decodeCursor(rawCursor);
    const rows = await this.tenantDb.for(actor.tenantId).quoteRequest.findMany({
      where: afterCursor(cursor),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: requestFields,
    });
    const page = toPage(rows, limit);
    return { items: page.items.map(withQuoteId), nextCursor: page.nextCursor };
  }

  async get(actor: Principal, id: string) {
    const row = await this.tenantDb
      .for(actor.tenantId)
      .quoteRequest.findUnique({
        where: { id },
        select: requestFields,
      });
    if (!row) throw new NotFoundException();
    return withQuoteId(row);
  }
}
