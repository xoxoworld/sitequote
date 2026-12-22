import { overallPercent } from '../progress/step-rules.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DocumentsService,
  pdfState,
  type PdfFile,
} from '../documents/documents.service.js';
import type { QuoteStatus } from '../generated/prisma/enums.js';
import { AuditService } from '../audit/audit.service.js';
import { isUniqueViolation } from '../auth/auth.service.js';
import { normalizeEmail } from '../auth/normalize-email.js';
import { LinksService } from '../links/links.service.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { NotificationBus } from '../notifications/notification-bus.js';
import type { Principal } from '../auth/principal.js';
import { afterCursor, decodeCursor, toPage } from '../common/cursor.js';
import { refundable, staffDeposit } from '../payments/payment-views.js';
import { TossClient } from '../payments/toss.client.js';
import { TenantDb, type TenantTx } from '../tenancy/tenant-db.js';
import {
  computeTotals,
  MoneyError,
  type Page,
  type QuoteDetail,
  type DepositView,
  type QuoteListItem,
  type VersionSummary,
  type VersionView,
} from '@sitequote/shared';
import {
  addDays,
  formatQuoteNumber,
  isCalendarDate,
  quoteYear,
  seoulDate,
} from './quote-number.js';
import {
  allowedActions,
  canStartNewVersionFrom,
  checkActor,
  fromStatuses,
  type QuoteAction,
  TRANSITIONS,
} from './quote-state.js';
import {
  historyView,
  isoDate,
  itemView,
  LIVE_STATUSES,
  versionSummary,
  won,
} from './quote-views.js';
import type { SaveContentDto } from './quotes.dto.js';

/** Every version view names its author. */
const WITH_AUTHOR = { author: { select: { id: true, name: true } } } as const;

/** How long a new version stays valid by default. */
export const DEFAULT_VALID_DAYS = 30;

@Injectable()
export class QuotesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly links: LinksService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly documents: DocumentsService,
    private readonly notifications: NotificationsService,
    private readonly bus: NotificationBus,
    private readonly toss: TossClient,
  ) {}

  /** Numbers the quote and opens version 1 as the caller's draft. */
  async createFromRequest(
    actor: Principal,
    requestId: string,
  ): Promise<{ id: string; number: string; versions: VersionSummary<Date>[] }> {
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
        const seq = await this.tenantDb.nextQuoteSequence(tx, year);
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
          include: WITH_AUTHOR,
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

  async list(
    actor: Principal,
    rawCursor: string | undefined,
    limit: number,
  ): Promise<Page<QuoteListItem<Date>>> {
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
          where: { status: { in: [...LIVE_STATUSES, 'accepted'] } },
          select: {
            versionNo: true,
            status: true,
            total: true,
            contractTotal: true,
            progressCompletedAt: true,
            steps: { select: { percent: true } },
          },
        },
      },
    });
    const page = toPage(rows, limit);
    return {
      items: page.items.map((q) => {
        const live = q.versions.find((v) => v.status !== 'accepted');
        const accepted = q.versions.find((v) => v.status === 'accepted');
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
          progress: accepted
            ? {
                versionNo: accepted.versionNo,
                total: won(accepted.contractTotal),
                overall: overallPercent(accepted.steps.map((s) => s.percent)),
                completed: accepted.progressCompletedAt !== null,
              }
            : null,
          createdAt: q.createdAt,
        };
      }),
      nextCursor: page.nextCursor,
    };
  }

  async get(actor: Principal, id: string): Promise<QuoteDetail<Date>> {
    const db = this.tenantDb.for(actor.tenantId);
    const quote = await db.quote.findUnique({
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
        versions: { orderBy: { versionNo: 'asc' }, include: WITH_AUTHOR },
      },
    });
    if (!quote) throw new NotFoundException();
    return {
      ...quote,
      versions: await Promise.all(
        quote.versions.map(async (v) =>
          versionSummary(v, await this.deposit(db, v)),
        ),
      ),
      canStartNewVersion: canStartNewVersionFrom(quote.versions.at(-1)!.status),
    };
  }

  /** The accepted version's PDF (any staff role of the company). */
  async pdf(
    actor: Principal,
    quoteId: string,
    versionNo: number,
  ): Promise<PdfFile> {
    const version = await this.tenantDb
      .for(actor.tenantId)
      .quoteVersion.findFirst({
        where: { quoteId, versionNo },
        select: { id: true },
      });
    if (!version) throw new NotFoundException();
    return this.documents.download(actor.tenantId, version.id);
  }

  async getVersion(
    actor: Principal,
    quoteId: string,
    versionNo: number,
  ): Promise<VersionView<Date>> {
    return this.readVersion(
      this.tenantDb.for(actor.tenantId),
      actor,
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
  ): Promise<VersionView<Date>> {
    const today = seoulDate(new Date());
    if (!isCalendarDate(dto.validUntil) || dto.validUntil < today) {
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
          ...contractOf(totals),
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
    return this.readVersion(db, actor, quoteId, versionNo);
  }

  /**
   * Moves a version along one row of the transition table. The status check is the update's own
   * condition, so of two racing requests exactly one changes the row and writes history.
   */
  async transition(
    actor: Principal,
    quoteId: string,
    versionNo: number,
    action: 'submit' | 'approve' | 'reject',
    reason?: string,
  ): Promise<VersionSummary<Date>> {
    const db = this.tenantDb.for(actor.tenantId);
    let notified: string[] = [];
    const summary = await db.$transaction(async (tx) => {
      const version = await this.findVersion(tx, quoteId, versionNo);
      const approverCount = await this.countApprovers(tx);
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
      notified = await this.applyTransition(tx, actor, version, action, {
        reason,
        selfApproved: check.selfApproved,
      });
      if (action === 'submit') {
        // Counted after move() holds the version's row lock, so a save racing this submit has
        // either committed (and is counted) or waits; throwing rolls the move back.
        const items = await tx.quoteItem.count({
          where: { versionId: version.id },
        });
        if (items === 0) {
          throw new ConflictException(
            'Add at least one item before submitting',
          );
        }
      }
      const updated = await tx.quoteVersion.findFirstOrThrow({
        where: { id: version.id },
        include: WITH_AUTHOR,
      });
      return versionSummary(updated);
    });
    this.bus.publish({ userIds: notified, quoteId });
    return summary;
  }

  /**
   * Starts the next version from the approved one: copies its items, supersedes it through the
   * transition table, and opens the copy as the caller's draft. Only while the live version is
   * ready_to_send; the partial unique index quote_versions_one_live backs the rule.
   */
  async newVersion(
    actor: Principal,
    quoteId: string,
  ): Promise<VersionView<Date>> {
    const db = this.tenantDb.for(actor.tenantId);
    let versionNo: number;
    try {
      versionNo = await db.$transaction(async (tx) => {
        const quote = await tx.quote.findUnique({
          where: { id: quoteId },
          select: { id: true },
        });
        if (!quote) throw new NotFoundException();
        const live = await tx.quoteVersion.findFirst({
          where: { quoteId },
          orderBy: { versionNo: 'desc' },
          include: { items: { orderBy: { position: 'asc' } } },
        });
        if (!live || !canStartNewVersionFrom(live.status)) {
          throw new ConflictException("A new version can't be started now");
        }
        // An approved or withdrawn version is replaced; a customer's change request or an
        // expired version stays as the record of what happened.
        if (live.status === 'ready_to_send' || live.status === 'withdrawn') {
          await this.applyTransition(tx, actor, live, 'supersede', {
            selfApproved: false,
          });
        }
        const last = await tx.quoteVersion.aggregate({
          where: { quoteId },
          _max: { versionNo: true },
        });
        const nextNo = (last._max.versionNo ?? 0) + 1;
        const items = live.items.map((i) => ({
          quantity: i.quantity.toString(),
          unitPrice: Number(i.unitPrice),
        }));
        const totals = computeTotals(items);
        const today = seoulDate(new Date());
        const validUntil =
          isoDate(live.validUntil) < today
            ? addDays(today, DEFAULT_VALID_DAYS)
            : isoDate(live.validUntil);
        const created = await tx.quoteVersion.create({
          data: {
            tenantId: actor.tenantId,
            quoteId,
            versionNo: nextNo,
            authorId: actor.id,
            validUntil: new Date(`${validUntil}T00:00:00Z`),
            subtotal: totals.subtotal,
            vat: totals.vat,
            total: totals.total,
            ...contractOf(totals),
          },
        });
        await tx.quoteItem.createMany({
          data: live.items.map((i, n) => ({
            tenantId: actor.tenantId,
            versionId: created.id,
            position: i.position,
            name: i.name,
            spec: i.spec,
            unit: i.unit,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
            amount: totals.lines[n]!,
            note: i.note,
          })),
        });
        return nextNo;
      });
    } catch (err) {
      // Another request opened a live version first.
      if (isUniqueViolation(err))
        throw new ConflictException('Already handled');
      throw err;
    }
    return this.readVersion(db, actor, quoteId, versionNo);
  }

  /**
   * Sends an approved version to the customer (send), or a withdrawn one again (resend): moves
   * it to sent and issues a fresh link. When the request has an email (or one is given now),
   * the link email is written to the outbox in the same transaction.
   */
  async sendToCustomer(
    actor: Principal,
    quoteId: string,
    versionNo: number,
    action: 'send' | 'resend',
    customerEmail?: string,
  ): Promise<{
    version: VersionSummary<Date>;
    linkUrl: string;
    emailed: boolean;
  }> {
    const db = this.tenantDb.for(actor.tenantId);
    const result = await db.$transaction(async (tx) => {
      const version = await this.findVersion(tx, quoteId, versionNo);
      this.requireStaffAction(action, actor, version);
      // Sending (or resending) a quote that is already past its validity would reach the
      // customer expired; a new version is the way on.
      if (isoDate(version.validUntil) < seoulDate(new Date())) {
        throw new ConflictException('Validity has passed; start a new version');
      }
      await this.applyTransition(tx, actor, version, action, {
        selfApproved: false,
      });
      const quote = await tx.quote.findFirstOrThrow({
        where: { id: quoteId },
        select: { requestId: true },
      });
      if (customerEmail !== undefined) {
        await tx.quoteRequest.update({
          where: { id: quote.requestId },
          data: { customerEmail: normalizeEmail(customerEmail) },
        });
      }
      const request = await tx.quoteRequest.findFirstOrThrow({
        where: { id: quote.requestId },
        select: { customerEmail: true },
      });
      await this.links.revokeActive(tx, version.id);
      const { linkId, linkUrl } = await this.links.issue(
        tx,
        actor.tenantId,
        actor.id,
        version.id,
      );
      const emailed = request.customerEmail !== null;
      if (emailed) {
        await this.outbox.add(tx, {
          tenantId: actor.tenantId,
          kind: 'quote_link_email',
          versionId: version.id,
          dedupeKey: linkId,
          payload: { linkId },
        });
      }
      const updated = await tx.quoteVersion.findFirstOrThrow({
        where: { id: version.id },
        include: WITH_AUTHOR,
      });
      return { version: versionSummary(updated), linkUrl, emailed };
    });
    if (result.emailed) this.outbox.kick();
    return result;
  }

  /** Takes a sent version back: its link stops working at once. Recorded in the audit log. */
  async withdraw(
    actor: Principal,
    quoteId: string,
    versionNo: number,
  ): Promise<VersionSummary<Date>> {
    const db = this.tenantDb.for(actor.tenantId);
    return db.$transaction(async (tx) => {
      const version = await this.findVersion(tx, quoteId, versionNo);
      this.requireStaffAction('withdraw', actor, version);
      await this.applyTransition(tx, actor, version, 'withdraw', {
        selfApproved: false,
      });
      const linkId = await this.links.revokeActive(tx, version.id);
      if (linkId) {
        await this.audit.record(tx, actor, 'quote.link_withdrawn', linkId, {
          quoteId,
          versionNo,
        });
      }
      const updated = await tx.quoteVersion.findFirstOrThrow({
        where: { id: version.id },
        include: WITH_AUTHOR,
      });
      return versionSummary(updated);
    });
  }

  private requireStaffAction(
    action: 'send' | 'withdraw' | 'resend',
    actor: Principal,
    version: { authorId: string },
  ): void {
    if (!checkActor(action, actor, version, 0).allowed) {
      throw new ForbiddenException(
        'Only an owner or a manager can send a quote to the customer',
      );
    }
  }

  /**
   * One row of the transition table: the status check is the update's own condition, so of two
   * racing requests exactly one changes the row and writes the history entry. The actor id is
   * null when the customer or the server acted; customer actions also record where from.
   * Returns who was notified (spec §4.5), so the caller can push to them after commit.
   */
  async applyTransition(
    tx: TenantTx,
    actor: { id: string | null; tenantId: string },
    version: { id: string; status: QuoteStatus },
    action: QuoteAction,
    extra: {
      reason?: string;
      selfApproved: boolean;
      clientIp?: string;
      userAgent?: string;
    },
  ): Promise<string[]> {
    const { to } = TRANSITIONS[action];
    // Conditional on the exact status read, so the history row names the real "from".
    const from = version.status;
    const { count } = fromStatuses(action).includes(from)
      ? await tx.quoteVersion.updateMany({
          where: { id: version.id, status: from },
          data: { status: to },
        })
      : { count: 0 };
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
        reason: extra.reason ?? null,
        selfApproved: extra.selfApproved,
        clientIp: extra.clientIp ?? null,
        userAgent: extra.userAgent ?? null,
      },
    });
    return this.notifications.recordTransition(tx, {
      tenantId: actor.tenantId,
      versionId: version.id,
      action,
      actorId: actor.id,
    });
  }

  private async findVersion(tx: TenantTx, quoteId: string, versionNo: number) {
    const version = await tx.quoteVersion.findFirst({
      where: { quoteId, versionNo },
    });
    if (!version) throw new NotFoundException();
    return version;
  }

  /** The staff view of the deposit: accepted versions only, while payments are on. */
  private async deposit(
    db: Pick<TenantTx, 'payment' | 'paymentRefund'>,
    version: { id: string; status: QuoteStatus; contractTotal: bigint },
  ): Promise<DepositView<Date> | null> {
    if (!this.toss.enabled || version.status !== 'accepted') return null;
    return staffDeposit(db, version);
  }

  /** Owners plus managers: whether a sole owner may approve their own version. */
  private countApprovers(db: Pick<TenantTx, 'user'>): Promise<number> {
    return db.user.count({ where: { role: { in: ['owner', 'manager'] } } });
  }

  private async readVersion(
    db: Pick<
      TenantTx,
      'quoteVersion' | 'user' | 'quoteSnapshot' | 'payment' | 'paymentRefund'
    >,
    actor: Principal,
    quoteId: string,
    versionNo: number,
  ): Promise<VersionView<Date>> {
    const version = await db.quoteVersion.findFirst({
      where: { quoteId, versionNo },
      include: {
        ...WITH_AUTHOR,
        items: { orderBy: { position: 'asc' } },
        transitions: {
          orderBy: { createdAt: 'asc' },
          include: { actor: { select: { id: true, name: true } } },
        },
      },
    });
    if (!version) throw new NotFoundException();
    const deposit = await this.deposit(db, version);
    return {
      ...versionSummary(version, deposit),
      items: version.items.map(itemView),
      history: version.transitions.map(historyView),
      allowedActions: allowedActions(
        { ...version, validUntil: isoDate(version.validUntil) },
        actor,
        await this.countApprovers(db),
        seoulDate(new Date()),
        refundable(deposit),
      ),
      pdf: await pdfState(db, version.id),
    };
  }
}

/** Until a change is accepted the contract is the quote itself (stage 11). */
const contractOf = (t: { subtotal: bigint; vat: bigint; total: bigint }) => ({
  contractSupply: t.subtotal,
  contractVat: t.vat,
  contractTotal: t.total,
});
