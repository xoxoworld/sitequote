import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type {
  ContractChangesView,
  ContractChangeView,
  PublicContractView,
} from '@sitequote/shared';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import type { QuoteVersion } from '../generated/prisma/client.js';
import type { ChangeStatus } from '../generated/prisma/enums.js';
import { BillingClient } from '../billing/billing.client.js';
import { NotificationBus } from '../notifications/notification-bus.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { StepsService } from '../progress/steps.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PAID_STATUSES } from '../payments/payment-views.js';
import { TenantDb, type TenantTx } from '../tenancy/tenant-db.js';
import { checkAmounts, checkClaims, matchSteps } from './change-rules.js';
import {
  CHANGE_TRANSITIONS,
  changeActions,
  mayTake,
  OPEN_CHANGE,
  type ChangeStaffAction,
  type ChangeTransitionAction,
} from './change-state.js';
import { CHANGE_INCLUDE, changeView } from './change-views.js';
import type { SaveChangeDto } from './changes.dto.js';

export const OPEN_EXISTS = '진행 중인 변경 견적이 있습니다';
export const CLAIM_IN_FLIGHT =
  '청구를 만드는 중입니다. 잠시 뒤 다시 보내 주세요.';
export const STALE_BASE =
  '계약이 그사이 바뀌었습니다. 새 변경 견적을 만들어 주세요.';
const STEPS_MOVED = '공정이 그사이 바뀌었습니다. 다시 보내 주세요.';
const ASLEEP = '청구 서비스를 깨우는 중입니다. 잠시 뒤 다시 시도해 주세요.';
/** A claim is with billing for 25 s at most; an older mark is a claim that never finished. */
const CLAIM_WINDOW_MS = 30_000;
const DUPLICATE_LINE = '같은 공종은 한 줄에만 적어 주세요';

const KIND = {
  submit: 'change_submitted',
  approve: 'change_approved',
  reject: 'change_rejected',
  accept: 'change_accepted',
  decline: 'change_declined',
} as const;

type Change = {
  id: string;
  tenantId: string;
  versionId: string;
  status: ChangeStatus;
  authorId: string;
};

/** Contract changes on an accepted version (stage 11): drafting and internal review. */
@Injectable()
export class ChangesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly notifications: NotificationsService,
    private readonly bus: NotificationBus,
    private readonly billing: BillingClient,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly steps: StepsService,
  ) {}

  async list(
    actor: Principal,
    quoteId: string,
    versionNo: number,
  ): Promise<ContractChangesView<Date>> {
    const db = this.tenantDb.for(actor.tenantId);
    return db.$transaction(async (tx) =>
      this.read(tx, actor, await this.accepted(tx, quoteId, versionNo)),
    );
  }

  async create(
    actor: Principal,
    quoteId: string,
    versionNo: number,
    dto: SaveChangeDto,
  ): Promise<ContractChangeView<Date>> {
    return this.write(actor, quoteId, versionNo, async (tx, version) => {
      const open = await tx.contractChange.findFirst({
        where: { versionId: version.id, status: { in: OPEN_CHANGE } },
      });
      if (open) throw new ConflictException(OPEN_EXISTS);
      const last = await tx.contractChange.findFirst({
        where: { versionId: version.id },
        orderBy: { changeNo: 'desc' },
        select: { changeNo: true },
      });
      const change = await tx.contractChange.create({
        data: {
          tenantId: actor.tenantId,
          versionId: version.id,
          changeNo: (last?.changeNo ?? 0) + 1,
          title: dto.title,
          authorId: actor.id,
          baseRevision: version.contractRevision,
        },
      });
      await this.replaceLines(tx, version, change.id, dto);
      return change.changeNo;
    });
  }

  async save(
    actor: Principal,
    quoteId: string,
    versionNo: number,
    changeNo: number,
    dto: SaveChangeDto,
  ): Promise<ContractChangeView<Date>> {
    return this.write(actor, quoteId, versionNo, async (tx, version) => {
      const change = await this.findChange(tx, version.id, changeNo);
      if (change.authorId !== actor.id)
        throw new ForbiddenException('Only the author can edit this change');
      if (change.status !== 'draft')
        throw new ConflictException('Change is not editable');
      await tx.contractChange.update({
        where: { id: change.id },
        data: { title: dto.title, baseRevision: version.contractRevision },
      });
      await this.replaceLines(tx, version, change.id, dto);
      return changeNo;
    });
  }

  /** Submit, approve or reject; send and withdraw also check billing (sendOrWithdraw). */
  async review(
    actor: Principal,
    quoteId: string,
    versionNo: number,
    changeNo: number,
    action: 'submit' | 'approve' | 'reject',
    reason?: string,
  ): Promise<ContractChangeView<Date>> {
    return this.write(actor, quoteId, versionNo, async (tx, version) => {
      const change = await this.findChange(tx, version.id, changeNo);
      await this.requireStaff(tx, action, actor, change);
      if (action === 'submit') await this.checkLines(tx, version, change.id);
      return {
        changeNo,
        notified: await this.transition(tx, actor, change, action, { reason }),
      };
    });
  }

  async withdraw(
    actor: Principal,
    quoteId: string,
    versionNo: number,
    changeNo: number,
  ) {
    return this.write(actor, quoteId, versionNo, async (tx, version) => {
      const change = await this.findChange(tx, version.id, changeNo);
      await this.requireStaff(tx, 'withdraw', actor, change);
      return {
        changeNo,
        notified: await this.transition(tx, actor, change, 'withdraw', {}),
      };
    });
  }

  /**
   * Sends the change to the customer. Billing's rounds are read between two transactions, never
   * under the version lock; the second refuses when the version moved meanwhile (a claim began or
   * ended: claim_started_at bumps updatedAt), so the rounds checked are the rounds that exist.
   */
  async send(
    actor: Principal,
    quoteId: string,
    versionNo: number,
    changeNo: number,
  ) {
    const db = this.tenantDb.for(actor.tenantId);
    const seen = await db.$transaction(async (tx) => {
      const version = await this.lockAccepted(tx, quoteId, versionNo);
      const change = await this.findChange(tx, version.id, changeNo);
      await this.requireStaff(tx, 'send', actor, change);
      if (change.status !== 'ready_to_send')
        throw new ConflictException('Already handled');
      if (
        version.claimStartedAt &&
        Date.now() - version.claimStartedAt.getTime() < CLAIM_WINDOW_MS
      )
        throw new ConflictException(CLAIM_IN_FLIGHT);
      const { matched, totals } = await this.checkLines(tx, version, change.id);
      const held = await this.depositReceived(tx, version.id);
      return {
        versionId: version.id,
        updatedAt: version.updatedAt,
        matched,
        totals,
        held,
      };
    });
    if (this.billing.enabled) {
      const res = await this.billing.listClaims(actor.tenantId, seen.versionId);
      if (!res.ok) {
        if (res.kind === 'unavailable')
          throw new ServiceUnavailableException(ASLEEP);
        throw new InternalServerErrorException(
          'Billing refused the claim list',
        );
      }
      checkClaims(
        res.value.claims,
        seen.matched,
        seen.totals.totalAfter,
        seen.held,
      );
    }
    let emailed = false;
    const view = await this.write(
      actor,
      quoteId,
      versionNo,
      async (tx, version) => {
        if (version.updatedAt.getTime() !== seen.updatedAt.getTime())
          throw new ConflictException(CLAIM_IN_FLIGHT);
        const change = await this.findChange(tx, version.id, changeNo);
        // A rename does not move the version: the lines must still land on the steps just checked.
        const { matched } = await this.checkLines(tx, version, change.id);
        const same = matched.every((m, i) => {
          const was = seen.matched[i];
          return m.stepId === was?.stepId && m.amountAfter === was.amountAfter;
        });
        if (!same) throw new ConflictException(STEPS_MOVED);
        const notified = await this.transition(tx, actor, change, 'send', {});
        const quote = await tx.quote.findFirstOrThrow({
          where: { id: version.quoteId },
          select: { request: { select: { customerEmail: true } } },
        });
        if (quote.request.customerEmail) {
          emailed = true;
          await this.outbox.add(tx, {
            tenantId: version.tenantId,
            kind: 'contract_change_email',
            versionId: version.id,
            dedupeKey: `change-${change.id}`,
            payload: { changeNo: String(changeNo), title: change.title },
          });
        }
        return { changeNo, notified };
      },
    );
    if (emailed) this.outbox.kick();
    return view;
  }

  /**
   * The customer accepts or declines the sent change, once: the same decision again answers as
   * before (null), another one is 409. Accepting moves the steps, the contract and its revision
   * in this transaction. Publishes after commit.
   */
  async decide(
    tenantId: string,
    versionId: string,
    changeNo: number,
    action: 'accept' | 'decline',
    reason: string | undefined,
    meta: { clientIp?: string; userAgent?: string },
  ): Promise<void> {
    const db = this.tenantDb.for(tenantId);
    const out = await db.$transaction(async (tx) => {
      const locked = await this.tenantDb.lockVersion(tx, versionId);
      if (locked?.status !== 'accepted') throw new NotFoundException();
      const version = await tx.quoteVersion.findFirstOrThrow({
        where: { id: versionId },
      });
      const change = await this.findChange(tx, versionId, changeNo);
      if (change.status === CHANGE_TRANSITIONS[action].to) return null;
      if (
        !['sent', 'accepted', 'declined', 'withdrawn'].includes(change.status)
      )
        throw new NotFoundException();
      if (change.status !== 'sent')
        throw new ConflictException('Already handled');
      if (action === 'accept') await this.apply(tx, version, change);
      await this.audit.record(
        tx,
        { id: null, tenantId },
        action === 'accept'
          ? 'contract_change.accepted'
          : 'contract_change.declined',
        change.id,
        { changeNo, totalDelta: Number(change.totalDelta) },
      );
      const userIds = await this.transition(
        tx,
        { id: null, tenantId },
        change,
        action,
        { reason, ...meta },
      );
      return { userIds, quoteId: version.quoteId };
    });
    if (out) {
      this.bus.publish(out);
      this.outbox.kick();
    }
  }

  /** The customer's view of an accepted version's contract: no staff details. */
  async forCustomer(
    db: Pick<TenantTx, 'contractChange'>,
    version: QuoteVersion,
  ): Promise<PublicContractView<Date>> {
    const rows = await db.contractChange.findMany({
      where: { versionId: version.id, status: { in: ['accepted', 'sent'] } },
      orderBy: { changeNo: 'asc' },
      include: { lines: { orderBy: { position: 'asc' } } },
    });
    const sent = rows.find((c) => c.status === 'sent');
    const supplyAfter = version.contractSupply + (sent?.supplyDelta ?? 0n);
    const vatAfter = version.contractVat + (sent?.vatDelta ?? 0n);
    return {
      originalTotal: Number(version.total),
      currentTotal: Number(version.contractTotal),
      accepted: rows
        .filter((c) => c.status === 'accepted')
        .map((c) => ({
          changeNo: c.changeNo,
          title: c.title,
          decidedAt: c.decidedAt!,
          totalDelta: Number(c.totalDelta),
        })),
      pending: sent
        ? {
            changeNo: sent.changeNo,
            title: sent.title,
            lines: sent.lines.map((l) => ({
              name: l.name,
              description: l.description,
              amount: Number(l.amount),
            })),
            supplyDelta: Number(sent.supplyDelta),
            vatDelta: Number(sent.vatDelta),
            totalDelta: Number(sent.totalDelta),
            supplyAfter: Number(supplyAfter),
            vatAfter: Number(vatAfter),
            totalAfter: Number(supplyAfter + vatAfter),
          }
        : null,
    };
  }

  /** Moves the steps and the contract to what the change says (spec "공종 맞추기"). */
  private async apply(
    tx: TenantTx,
    version: QuoteVersion,
    change: { id: string; baseRevision: number },
  ): Promise<void> {
    if (change.baseRevision !== version.contractRevision)
      throw new ConflictException(STALE_BASE);
    const { matched, totals } = await this.checkLines(tx, version, change.id);
    const now = new Date();
    for (const m of matched.filter((m) => m.stepId))
      await tx.progressStep.update({
        where: { id: m.stepId! },
        data: { contractAmount: m.amountAfter, amountChangedAt: now },
      });
    const added = matched.filter((m) => !m.stepId);
    if (added.length > 0) {
      const last = await tx.progressStep.findFirst({
        where: { versionId: version.id },
        orderBy: { position: 'desc' },
        select: { position: true },
      });
      await tx.progressStep.createMany({
        data: added.map((m, i) => ({
          tenantId: version.tenantId,
          versionId: version.id,
          position: (last?.position ?? -1) + 1 + i,
          name: m.name,
          contractAmount: m.amountAfter,
        })),
      });
    }
    await tx.quoteVersion.update({
      where: { id: version.id },
      data: {
        contractSupply: totals.supplyAfter,
        contractVat: totals.vatAfter,
        contractTotal: totals.totalAfter,
        contractRevision: version.contractRevision + 1,
      },
    });
    await this.steps.syncCompletion(tx, version.tenantId, version.id);
  }

  /**
   * One status change: conditional on the status it starts from (409 when someone got there
   * first), an event row and the notifications. Returns who was notified.
   */
  async transition(
    tx: TenantTx,
    actor: { id: string | null; tenantId: string },
    change: Change,
    action: ChangeTransitionAction,
    extra: { reason?: string; clientIp?: string; userAgent?: string },
  ): Promise<string[]> {
    const t = CHANGE_TRANSITIONS[action];
    if (!t.from.includes(change.status))
      throw new ConflictException('Already handled');
    const decided = action === 'accept' || action === 'decline';
    const { count } = await tx.contractChange.updateMany({
      where: { id: change.id, status: change.status },
      data: {
        status: t.to,
        ...(decided && { decidedAt: new Date() }),
        ...(action === 'decline' && { declineReason: extra.reason ?? null }),
      },
    });
    if (count === 0) throw new ConflictException('Already handled');
    await tx.contractChangeEvent.create({
      data: {
        tenantId: change.tenantId,
        changeId: change.id,
        actorId: actor.id,
        action,
        fromStatus: change.status,
        toStatus: t.to,
        reason: extra.reason ?? null,
        clientIp: extra.clientIp ?? null,
        userAgent: extra.userAgent ?? null,
      },
    });
    if (!(action in KIND)) return [];
    return this.notifications.recordChange(tx, {
      tenantId: change.tenantId,
      versionId: change.versionId,
      authorId: change.authorId,
      actorId: actor.id,
      kind: KIND[action as keyof typeof KIND],
    });
  }

  /** The accepted version, locked: every write on its changes queues here. 404 otherwise. */
  async lockAccepted(
    tx: TenantTx,
    quoteId: string,
    versionNo: number,
  ): Promise<QuoteVersion> {
    const version = await this.accepted(tx, quoteId, versionNo);
    const locked = await this.tenantDb.lockVersion(tx, version.id);
    if (locked?.status !== 'accepted') throw new NotFoundException();
    return tx.quoteVersion.findFirstOrThrow({ where: { id: version.id } });
  }

  async findChange(tx: TenantTx, versionId: string, changeNo: number) {
    const change = await tx.contractChange.findFirst({
      where: { versionId, changeNo },
    });
    if (!change) throw new NotFoundException();
    return change;
  }

  async requireStaff(
    tx: TenantTx,
    action: ChangeStaffAction,
    actor: Principal,
    change: Change,
  ) {
    const check = mayTake(action, actor, change, await this.countApprovers(tx));
    if (!check.allowed) {
      throw new ForbiddenException(
        check.reason === 'own_version'
          ? 'You cannot review your own change'
          : check.reason === 'role'
            ? 'Only an owner or a manager can do this'
            : 'Only the author can submit this change',
      );
    }
  }

  /** The 400 checks of a save, submit and send; returns the matched steps and new totals. */
  async checkLines(tx: TenantTx, version: QuoteVersion, changeId: string) {
    const lines = await tx.contractChangeLine.findMany({
      where: { changeId },
      orderBy: { position: 'asc' },
    });
    const steps = await tx.progressStep.findMany({
      where: { versionId: version.id },
      select: { id: true, name: true, contractAmount: true },
    });
    const matched = matchSteps(steps, lines);
    const totals = checkAmounts(
      contractOf(version),
      matched,
      lines,
      await this.depositReceived(tx, version.id),
    );
    return { lines, matched, totals };
  }

  async countApprovers(db: Pick<TenantTx, 'user'>): Promise<number> {
    return db.user.count({ where: { role: { in: ['owner', 'manager'] } } });
  }

  /** Runs `fn` on the locked accepted version, publishes, and answers with the change. */
  private async write(
    actor: Principal,
    quoteId: string,
    versionNo: number,
    fn: (
      tx: TenantTx,
      version: QuoteVersion,
    ) => Promise<number | { changeNo: number; notified: string[] }>,
  ): Promise<ContractChangeView<Date>> {
    const db = this.tenantDb.for(actor.tenantId);
    const { view, notified } = await db.$transaction(async (tx) => {
      const version = await this.lockAccepted(tx, quoteId, versionNo);
      const out = await fn(tx, version);
      const { changeNo, notified } =
        typeof out === 'number' ? { changeNo: out, notified: [] } : out;
      const all = await this.read(tx, actor, version);
      return {
        view: all.changes.find((c) => c.changeNo === changeNo)!,
        notified,
      };
    });
    this.bus.publish({ userIds: notified, quoteId });
    return view;
  }

  private async accepted(tx: TenantTx, quoteId: string, versionNo: number) {
    const version = await tx.quoteVersion.findFirst({
      where: { quoteId, versionNo },
    });
    if (version?.status !== 'accepted') throw new NotFoundException();
    return version;
  }

  private async replaceLines(
    tx: TenantTx,
    version: QuoteVersion,
    changeId: string,
    dto: SaveChangeDto,
  ) {
    const names = dto.lines.map((l) => l.name.trim());
    if (new Set(names).size !== names.length)
      throw new BadRequestException(DUPLICATE_LINE);
    await tx.contractChangeLine.deleteMany({ where: { changeId } });
    await tx.contractChangeLine.createMany({
      data: dto.lines.map((l, position) => ({
        tenantId: version.tenantId,
        changeId,
        position,
        name: l.name.trim(),
        description: l.description || null,
        amount: BigInt(l.amount),
      })),
    });
    const { totals } = await this.checkLines(tx, version, changeId);
    await tx.contractChange.update({
      where: { id: changeId },
      data: {
        supplyDelta: totals.supplyDelta,
        vatDelta: totals.vatDelta,
        totalDelta: totals.totalDelta,
      },
    });
  }

  /** Deposit paid and not refunded (stage 9). */
  async depositReceived(tx: TenantTx, versionId: string): Promise<bigint> {
    const paid = await tx.payment.findMany({
      where: { versionId, status: { in: PAID_STATUSES } },
      select: { amount: true, refundedAmount: true },
    });
    return paid.reduce((s, p) => s + p.amount - p.refundedAmount, 0n);
  }

  private async read(
    tx: TenantTx,
    actor: Principal,
    version: QuoteVersion,
  ): Promise<ContractChangesView<Date>> {
    const [rows, steps, approvers] = await Promise.all([
      tx.contractChange.findMany({
        where: { versionId: version.id },
        orderBy: { changeNo: 'asc' },
        include: CHANGE_INCLUDE,
      }),
      tx.progressStep.findMany({
        where: { versionId: version.id },
        orderBy: { position: 'asc' },
        select: { name: true },
      }),
      this.countApprovers(tx),
    ]);
    let running = { supply: version.subtotal, vat: version.vat };
    const current = contractOf(version);
    const changes = rows.map((c) => {
      const before = c.status === 'accepted' ? running : current;
      if (c.status === 'accepted')
        running = {
          supply: running.supply + c.supplyDelta,
          vat: running.vat + c.vatDelta,
        };
      return changeView(
        c,
        before,
        changeActions(c.status, actor, c, approvers),
      );
    });
    return {
      contract: {
        revision: version.contractRevision,
        supply: Number(version.contractSupply),
        vat: Number(version.contractVat),
        total: Number(version.contractTotal),
        originalTotal: Number(version.total),
      },
      stepNames: [...new Set(steps.map((s) => s.name.trim()))],
      canCreate: !rows.some((c) => OPEN_CHANGE.includes(c.status)),
      changes,
    };
  }
}

export const contractOf = (v: {
  contractSupply: bigint;
  contractVat: bigint;
  contractTotal: bigint;
}) => ({
  supply: v.contractSupply,
  vat: v.contractVat,
  total: v.contractTotal,
});
