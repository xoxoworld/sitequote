import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  Logger,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { BillingClaimView, BillingView } from '@sitequote/shared';
import { AuditService, type AuditAction } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import { won } from '../quotes/quote-views.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import {
  BillingClient,
  type BillingClaim,
  type BillingResult,
} from './billing.client.js';
import { claimView, staffBillingView } from './billing-views.js';

type VersionRef = { quoteId: string; versionNo: number };

const ASLEEP = '청구 서비스를 깨우는 중입니다. 잠시 뒤 다시 시도해 주세요.';
const NOTHING = '청구할 금액이 없습니다';

/**
 * Staff claims (stage 10). Billing keeps every claim; this service checks the caller and the
 * version, sends what billing needs, and audits what changed. Billing calls happen outside any
 * database transaction: a write may wait 30 s for a sleeping billing.
 */
@Injectable()
export class BillingService {
  private readonly logger = new Logger('Billing');

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly billing: BillingClient,
    private readonly audit: AuditService,
  ) {}

  async view(user: Principal, ref: VersionRef): Promise<BillingView> {
    const version = await this.accepted(user, ref);
    const res = await this.billing.listClaims(user.tenantId, version.id);
    if (!res.ok) {
      if (res.kind === 'rejected') this.unexpected(res, 'list');
      return { available: false };
    }
    return staffBillingView(res.value, version, user.role);
  }

  /** 201 for a new round, 200 for the same key again (no second audit entry). */
  async create(
    user: Principal,
    ref: VersionRef,
    idempotencyKey: string,
  ): Promise<{ claim: BillingClaimView; created: boolean }> {
    const version = await this.accepted(user, ref);
    const db = this.tenantDb.for(user.tenantId);
    const steps = await db.progressStep.findMany({
      where: { versionId: version.id, contractAmount: { gt: 0n } },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, name: true, contractAmount: true, percent: true },
    });
    if (steps.length === 0) throw new BadRequestException(NOTHING);
    const paid = await db.payment.findFirst({
      where: {
        versionId: version.id,
        status: { in: ['done', 'partial_refunded'] },
      },
      select: { amount: true, refundedAmount: true },
    });
    const res = await this.billing.createClaim(
      {
        tenantId: user.tenantId,
        versionId: version.id,
        actorId: user.id,
        contract: {
          supply: won(version.subtotal),
          vat: won(version.vat),
          total: won(version.total),
        },
        depositHeld: paid ? won(paid.amount - paid.refundedAmount) : 0,
        trades: steps.map((s) => ({
          stepId: s.id,
          name: s.name,
          amount: won(s.contractAmount),
          percent: s.percent,
        })),
      },
      idempotencyKey,
    );
    const claim = this.settle(res, 'create');
    const created = res.ok && res.status === 201;
    // A replay (200) may follow a first try whose answer was lost after billing saved the
    // round: then nothing was audited yet. Audit once per round.
    if (
      created ||
      !(await this.audited(user, 'billing.claim_created', claim.id))
    )
      await this.record(user, 'billing.claim_created', claim);
    // A new round is the latest and issued: managers may mark it paid or cancel it.
    return {
      claim: claimView(claim, ['mark_paid', 'cancel_claim']),
      created,
    };
  }

  async markPaid(
    user: Principal,
    ref: VersionRef,
    claimId: string,
  ): Promise<BillingClaimView> {
    const before = await this.claimOf(user, ref, claimId);
    const claim = this.settle(
      await this.billing.markPaid(user.tenantId, claimId, user.id),
      'paid',
    );
    if (before.status === 'issued')
      await this.record(user, 'billing.claim_paid', claim);
    return claimView(claim, []);
  }

  async cancel(
    user: Principal,
    ref: VersionRef,
    claimId: string,
    reason: string,
  ): Promise<BillingClaimView> {
    const before = await this.claimOf(user, ref, claimId);
    const claim = this.settle(
      await this.billing.cancel(user.tenantId, claimId, user.id, reason),
      'cancel',
    );
    if (before.status !== 'canceled')
      await this.record(user, 'billing.claim_canceled', claim, { reason });
    return claimView(claim, []);
  }

  /** The version's accepted row in the caller's company; 404 otherwise, or when billing is off. */
  private async accepted(user: Principal, ref: VersionRef) {
    if (!this.billing.enabled) throw new NotFoundException();
    const version = await this.tenantDb
      .for(user.tenantId)
      .quoteVersion.findFirst({
        where: { quoteId: ref.quoteId, versionNo: ref.versionNo },
        select: {
          id: true,
          status: true,
          subtotal: true,
          vat: true,
          total: true,
        },
      });
    if (version?.status !== 'accepted') throw new NotFoundException();
    return version;
  }

  /**
   * The claim must belong to this version: billing scopes by company only, so a claim id from
   * another of the company's quotes would otherwise pass. Also tells whether this call changes it.
   */
  private async claimOf(
    user: Principal,
    ref: VersionRef,
    claimId: string,
  ): Promise<BillingClaim> {
    const version = await this.accepted(user, ref);
    const list = this.settle(
      await this.billing.listClaims(user.tenantId, version.id),
      'list',
    );
    const claim = list.claims.find((c) => c.id === claimId);
    if (!claim) throw new NotFoundException();
    return claim;
  }

  private async audited(
    user: Principal,
    action: AuditAction,
    claimId: string,
  ): Promise<boolean> {
    const found = await this.tenantDb
      .for(user.tenantId)
      .auditLog.findFirst({
        where: { action, targetId: claimId },
        select: { id: true },
      });
    return found !== null;
  }

  private record(
    user: Principal,
    action: AuditAction,
    claim: BillingClaim,
    extra: Record<string, unknown> = {},
  ) {
    return this.audit.record(
      this.tenantDb.for(user.tenantId),
      user,
      action,
      claim.id,
      {
        round: claim.round,
        amountDue: claim.amountDue,
        ...extra,
      },
    );
  }

  /** Billing's answer, or the staff-facing error for it. */
  private settle<T>(res: BillingResult<T>, op: string): T {
    if (res.ok) return res.value;
    if (res.kind === 'unavailable')
      throw new ServiceUnavailableException(ASLEEP);
    switch (res.code) {
      case 'nothing_to_claim':
        throw new BadRequestException(NOTHING);
      case 'trades_mismatch':
        throw new BadRequestException(
          '공정 금액이 견적 공급가액과 맞지 않습니다',
        );
      case 'not_latest':
      case 'invalid_state':
        throw new ConflictException(res.message);
      case 'not_found':
        throw new NotFoundException();
      case 'idempotency_conflict':
        throw new UnprocessableEntityException(res.message);
      default:
        return this.unexpected(res, op);
    }
  }

  /** A refusal that means sitequote sent something wrong: a bug, not the staff's doing. */
  private unexpected(
    res: { status: number; code: string; message: string },
    op: string,
  ): never {
    this.logger.error(
      `${op}: billing refused (${res.status} ${res.code}): ${res.message}`,
    );
    throw new InternalServerErrorException();
  }
}
