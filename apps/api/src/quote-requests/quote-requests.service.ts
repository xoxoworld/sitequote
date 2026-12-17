import type { Page, QuoteRequestView } from '@sitequote/shared';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { Principal } from '../auth/principal.js';
import { afterCursor, decodeCursor, toPage } from '../common/cursor.js';
import { DemoLimitsService } from '../demo/demo-limits.service.js';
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
  quote: { select: { id: true } },
} as const;

/** The quote made from this request, or null. */
const withQuoteId = <T extends { quote: { id: string } | null }>({
  quote,
  ...row
}: T) => ({
  ...row,
  quoteId: quote?.id ?? null,
});

@Injectable()
export class QuoteRequestsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly demoLimits: DemoLimitsService,
  ) {}

  async create(
    actor: Principal,
    dto: CreateQuoteRequestDto,
  ): Promise<QuoteRequestView<Date>> {
    await this.demoLimits.assertBelow(actor, 'request');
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

  async list(
    actor: Principal,
    rawCursor: string | undefined,
    limit: number,
  ): Promise<Page<QuoteRequestView<Date>>> {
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

  async get(actor: Principal, id: string): Promise<QuoteRequestView<Date>> {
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
