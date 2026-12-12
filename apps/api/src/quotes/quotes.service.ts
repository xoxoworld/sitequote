import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isUniqueViolation } from '../auth/auth.service.js';
import type { Principal } from '../auth/principal.js';
import { afterCursor, decodeCursor, toPage } from '../common/cursor.js';
import { TenantDb, type TenantTx } from '../tenancy/tenant-db.js';
import { computeTotals, MoneyError } from './money.js';
import {
  addDays,
  formatQuoteNumber,
  quoteYear,
  seoulDate,
} from './quote-number.js';
import { checkActor, type QuoteAction, TRANSITIONS } from './quote-state.js';
import {
  historyView,
  itemView,
  LIVE_STATUSES,
  versionSummary,
  won,
} from './quote-views.js';
import type { SaveContentDto } from './quotes.dto.js';

/** How long a new version stays valid by default. */
export const DEFAULT_VALID_DAYS = 30;

@Injectable()
export class QuotesService {
  constructor(private readonly tenantDb: TenantDb) {}

  /** Numbers the quote and opens version 1 as the caller's draft. */
  async createFromRequest(actor: Principal, requestId: string) {
    const db = this.tenantDb.for(actor.tenantId);
    const now = new Date();
    try {
      return await db.$transaction(async (tx) => {
        const req = await tx.quoteRequest.findUnique({
          where: { id: requestId },
          select: { id: true, quote: { select: { id: true } } },
        });
        if (!req) throw new NotFoundException();
        if (req.quote)
          throw new ConflictException('This request already has a quote');
        const year = quoteYear(now);
        const seq = await this.tenantDb.nextQuoteSequence(
          tx,
          actor.tenantId,
          year,
        );
        const quote = await tx.quote.create({
          data: {
            tenantId: actor.tenantId,
            requestId,
            number: formatQuoteNumber(year, seq),
            createdById: actor.id,
          },
        });
        const version = await tx.quoteVersion.create({
          data: {
            tenantId: actor.tenantId,
            quoteId: quote.id,
            versionNo: 1,
            authorId: actor.id,
            validUntil: new Date(
              `${addDays(seoulDate(now), DEFAULT_VALID_DAYS)}T00:00:00Z`,
            ),
          },
        });
        return {
          id: quote.id,
          number: quote.number,
          versions: [versionSummary(version)],
        };
      });
    } catch (err) {
      // Two requests raced to make this request's quote.
      if (isUniqueViolation(err))
        throw new ConflictException('This request already has a quote');
      throw err;
    }
  }

  async list(actor: Principal, rawCursor: string | undefined, limit: number) {
    const cursor =
      rawCursor === undefined ? undefined : decodeCursor(rawCursor);
    const rows = await this.tenantDb.for(actor.tenantId).quote.findMany({
      where: afterCursor(cursor),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        number: true,
        createdAt: true,
        request: { select: { customerName: true } },
        versions: {
          where: { status: { in: LIVE_STATUSES } },
          select: { versionNo: true, status: true, total: true },
        },
      },
    });
    const page = toPage(rows, limit);
    return {
      items: page.items.map((q) => {
        const live = q.versions[0];
        return {
          id: q.id,
          number: q.number,
          customerName: q.request.customerName,
          liveVersion: live
            ? {
                versionNo: live.versionNo,
                status: live.status,
                total: won(live.total),
              }
            : null,
          createdAt: q.createdAt,
        };
      }),
      nextCursor: page.nextCursor,
    };
  }

  async get(actor: Principal, id: string) {
    const quote = await this.tenantDb.for(actor.tenantId).quote.findUnique({
      where: { id },
      select: {
        id: true,
        number: true,
        createdAt: true,
        request: {
          select: {
            id: true,
            customerName: true,
            customerPhone: true,
            customerEmail: true,
            region: true,
            category: true,
          },
        },
        versions: { orderBy: { versionNo: 'asc' } },
      },
    });
    if (!quote) throw new NotFoundException();
    return { ...quote, versions: quote.versions.map(versionSummary) };
  }

  async getVersion(actor: Principal, quoteId: string, versionNo: number) {
    return this.readVersion(
      this.tenantDb.for(actor.tenantId),
      quoteId,
      versionNo,
    );
  }

  /**
   * Replaces the items of a draft and stores the totals the server computes. Only the author,
   * only while the version is a draft: the status check is the update's own condition.
   */
  async saveContent(
    actor: Principal,
    quoteId: string,
    versionNo: number,
    dto: SaveContentDto,
  ) {
    const today = seoulDate(new Date());
    if (Number.isNaN(Date.parse(dto.validUntil)) || dto.validUntil < today) {
      throw new BadRequestException(`validUntil must be a date from ${today}`);
    }
    let totals: ReturnType<typeof computeTotals>;
    try {
      totals = computeTotals(dto.items);
    } catch (err) {
      if (err instanceof MoneyError) throw new BadRequestException(err.message);
      throw err;
    }
    const db = this.tenantDb.for(actor.tenantId);
    await db.$transaction(async (tx) => {
      const version = await this.findVersion(tx, quoteId, versionNo);
      if (version.authorId !== actor.id) {
        throw new ForbiddenException('Only the author can edit this version');
      }
      const { count } = await tx.quoteVersion.updateMany({
        where: { id: version.id, status: 'draft' },
        data: {
          validUntil: new Date(`${dto.validUntil}T00:00:00Z`),
          subtotal: totals.subtotal,
          vat: totals.vat,
          total: totals.total,
        },
      });
      if (count === 0) throw new ConflictException('Version is not editable');
      await tx.quoteItem.deleteMany({ where: { versionId: version.id } });
      await tx.quoteItem.createMany({
        data: dto.items.map((item, i) => ({
          tenantId: actor.tenantId,
          versionId: version.id,
          position: i + 1,
          name: item.name,
          spec: item.spec ?? null,
          unit: item.unit,
          quantity: item.quantity,
          unitPrice: BigInt(item.unitPrice),
          amount: totals.lines[i]!,
          note: item.note ?? null,
        })),
      });
    });
    return this.readVersion(db, quoteId, versionNo);
  }

  /**
   * Moves a version along one row of the transition table. The status check is the update's own
   * condition, so of two racing requests exactly one changes the row and writes history.
   */
  async transition(
    actor: Principal,
    quoteId: string,
    versionNo: number,
    action: Exclude<QuoteAction, 'supersede'>,
    reason?: string,
  ) {
    const { from, to } = TRANSITIONS[action];
    const db = this.tenantDb.for(actor.tenantId);
    return db.$transaction(async (tx) => {
      const version = await this.findVersion(tx, quoteId, versionNo);
      const approverCount = await tx.user.count({
        where: { role: { in: ['owner', 'manager'] } },
      });
      const check = checkActor(action, actor, version, approverCount);
      if (!check.allowed) {
        throw new ForbiddenException(
          check.reason === 'own_version'
            ? 'You cannot review your own version'
            : check.reason === 'role'
              ? 'Only an owner or a manager can review a version'
              : 'Only the author can submit this version',
        );
      }
      if (action === 'submit' && version.status === 'draft') {
        const items = await tx.quoteItem.count({
          where: { versionId: version.id },
        });
        if (items === 0)
          throw new ConflictException(
            'Add at least one item before submitting',
          );
      }
      const { count } = await tx.quoteVersion.updateMany({
        where: { id: version.id, status: from },
        data: { status: to },
      });
      if (count === 0) {
        const current = await tx.quoteVersion.findFirst({
          where: { id: version.id },
          select: { status: true },
        });
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message: 'Already handled',
          status: current?.status ?? version.status,
        });
      }
      await tx.quoteTransition.create({
        data: {
          tenantId: actor.tenantId,
          versionId: version.id,
          actorId: actor.id,
          action,
          fromStatus: from,
          toStatus: to,
          reason: reason ?? null,
          selfApproved: check.selfApproved,
        },
      });
      const updated = await tx.quoteVersion.findFirstOrThrow({
        where: { id: version.id },
      });
      return versionSummary(updated);
    });
  }

  private async findVersion(tx: TenantTx, quoteId: string, versionNo: number) {
    const version = await tx.quoteVersion.findFirst({
      where: { quoteId, versionNo },
    });
    if (!version) throw new NotFoundException();
    return version;
  }

  private async readVersion(
    db: Pick<TenantTx, 'quoteVersion'>,
    quoteId: string,
    versionNo: number,
  ) {
    const version = await db.quoteVersion.findFirst({
      where: { quoteId, versionNo },
      include: {
        items: { orderBy: { position: 'asc' } },
        transitions: {
          orderBy: { createdAt: 'asc' },
          include: { actor: { select: { id: true, name: true } } },
        },
      },
    });
    if (!version) throw new NotFoundException();
    return {
      ...versionSummary(version),
      items: version.items.map(itemView),
      history: version.transitions.map(historyView),
    };
  }
}
