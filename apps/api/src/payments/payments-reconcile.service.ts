import { Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { PaymentStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import { PAID_STATUSES } from './payment-views.js';
import {
  DUPLICATE_PAYMENT,
  PaymentsService,
  type PaymentRef,
} from './payments.service.js';
import {
  TossClient,
  type TossResult,
  type TossPayment,
} from './toss.client.js';

const MINUTE = 60_000;
/** A confirm this old without an answer is looked up at Toss. */
const CONFIRMING_LOOKUP_AFTER_MS = 2 * MINUTE;
/** Toss expires an authorised payment that is not approved in time; we close the order then. */
const CONFIRMING_ABORT_AFTER_MS = 10 * MINUTE;
/** A refund whose cancel had no answer this long is sent again (same key). */
const REFUND_RETRY_AFTER_MS = 2 * MINUTE;
/** ...but one 24 h or older is given up instead: Toss keeps a key's answer only 15 days. */
const REFUND_GIVE_UP_AFTER_MS = 24 * 60 * MINUTE;
/** An order nobody paid for this long is expired (when Toss has no payment for it). */
const READY_EXPIRE_AFTER_MS = 30 * MINUTE;
/** Rows per kind and run, so one run stays well inside its lock. */
const BATCH = 50;
/** Any fixed number: names the reconcile among Postgres advisory locks. */
const RECONCILE_LOCK = 8_020_409;
/** The lock is held by a transaction for the whole run; Toss calls time out at 30 s each. */
const LOCK_TIMEOUT_MS = 4 * MINUTE;

export type ReconcileResult = {
  confirmed: number;
  aborted: number;
  expired: number;
  refunds: number;
};

const ZERO: ReconcileResult = {
  confirmed: 0,
  aborted: 0,
  expired: 0,
  refunds: 0,
};

const REF = {
  id: true,
  tenantId: true,
  versionId: true,
  orderId: true,
  amount: true,
} as const;

/**
 * Keeps our payments in step with Toss when no answer or webhook did: the 5-minute sweep and
 * the webhook. Toss's own answer is the only thing that changes a payment; a webhook body is a
 * hint of which order to look up. The sweep never re-sends a confirm.
 */
@Injectable()
export class PaymentsReconcileService {
  private readonly logger = new Logger('PaymentsReconcile');

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantDb: TenantDb,
    private readonly payments: PaymentsService,
    private readonly toss: TossClient,
    private readonly audit: AuditService,
  ) {}

  /**
   * A Toss webhook. Only PAYMENT_STATUS_CHANGED for one of our orders is acted on, and then only
   * on what Toss answers for the paymentKey (checked against the order in applyTossState).
   * 'unverified' when Toss gave no answer to the lookup (the controller answers 503 so Toss sends
   * it again). Throws only when our database does (500, and Toss sends it again too).
   */
  async webhook(body: unknown): Promise<'handled' | 'unverified'> {
    if (!this.toss.enabled) return 'handled';
    const hint = webhookHint(body);
    if (!hint) return 'handled';
    const payment = await this.prisma.payment.findUnique({
      where: { orderId: hint.orderId },
      select: REF,
    });
    if (!payment) return 'handled';
    const res = await this.toss.getPayment(hint.paymentKey);
    if (!res.ok) {
      this.logger.warn(`webhook ${payment.orderId}: ${failure(res)}`);
      // No answer from Toss: the webhook may be the only news of a late DONE on a closed order
      // (the sweep does not re-read those), so Toss must send it again. A 404 (forged or
      // foreign paymentKey) is an answer: nothing to do.
      return res.kind === 'unknown' ? 'unverified' : 'handled';
    }
    await this.payments.sync(payment, res.value, 'webhook');
    return 'handled';
  }

  /**
   * One sweep at `now`; skipped (all zeros) while another instance holds the lock. Each row is
   * settled in its own transaction with conditional updates, so a sweep cut short leaves
   * nothing half done and a second sweep could not double anything either.
   */
  async run(now: Date): Promise<ReconcileResult> {
    return this.prisma.$transaction(
      async (lock) => {
        const [row] = await lock.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(${RECONCILE_LOCK}) AS locked`;
        if (!row?.locked) return { ...ZERO };
        return this.sweep(now);
      },
      { maxWait: 10_000, timeout: LOCK_TIMEOUT_MS },
    );
  }

  private async sweep(now: Date): Promise<ReconcileResult> {
    const result = { ...ZERO };
    // One row that fails (logged) must not hold up the others, run after run.
    const settle = async (
      orderId: string,
      work: () => Promise<PaymentStatus | null>,
    ) => {
      let status: PaymentStatus | null;
      try {
        status = await work();
      } catch (err) {
        this.logger.error(
          `reconcile ${orderId} failed: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      }
      if (status && PAID_STATUSES.includes(status)) result.confirmed += 1;
      else if (status === 'aborted') result.aborted += 1;
      else if (status === 'expired') result.expired += 1;
    };
    const confirming = await this.prisma.payment.findMany({
      where: {
        status: 'confirming',
        confirmingSince: { lte: ago(now, CONFIRMING_LOOKUP_AFTER_MS) },
      },
      select: { ...REF, confirmingSince: true },
      orderBy: { confirmingSince: 'asc' },
      take: BATCH,
    });
    for (const p of confirming)
      await settle(p.orderId, () => this.confirming(p, now));
    const ready = await this.prisma.payment.findMany({
      where: {
        status: 'ready',
        updatedAt: { lte: ago(now, READY_EXPIRE_AFTER_MS) },
      },
      select: REF,
      orderBy: { updatedAt: 'asc' },
      take: BATCH,
    });
    for (const p of ready) await settle(p.orderId, () => this.ready(p, now));
    result.refunds += await this.duplicates();
    result.refunds += await this.requestedRefunds(now);
    if (Object.values(result).some((n) => n > 0))
      this.logger.log(
        `confirmed ${result.confirmed}, aborted ${result.aborted}, expired ${result.expired}, refunds ${result.refunds}`,
      );
    return result;
  }

  /**
   * A confirm with no answer: Toss's state by orderId. Not DONE 10 minutes after the confirm
   * (no payment, or still unapproved) → aborted, so the customer can pay again. No answer from
   * Toss → left for the next sweep. Returns the row's new status, or null when unchanged.
   */
  private async confirming(
    p: PaymentRef & { confirmingSince: Date | null },
    now: Date,
  ): Promise<PaymentStatus | null> {
    const res = await this.toss.getByOrderId(p.orderId);
    if (res.ok) await this.payments.sync(p, res.value, 'reconcile');
    const cutoff = ago(now, CONFIRMING_ABORT_AFTER_MS);
    const reason = notApproved(res);
    if (reason && p.confirmingSince && p.confirmingSince <= cutoff)
      await this.closeIfStill(p, 'confirming', 'aborted', reason, {
        confirmingSince: { lte: cutoff },
      });
    else if (!res.ok && !reason)
      this.logger.warn(`reconcile ${p.orderId}: ${failure(res)}`);
    return this.changedFrom(p, 'confirming');
  }

  /** An order left open 30 minutes: expired when Toss has no payment for it. */
  private async ready(p: PaymentRef, now: Date): Promise<PaymentStatus | null> {
    const res = await this.toss.getByOrderId(p.orderId);
    if (res.ok) await this.payments.sync(p, res.value, 'reconcile');
    else if (isNotFound(res))
      await this.closeIfStill(p, 'ready', 'expired', res.code, {
        updatedAt: { lte: ago(now, READY_EXPIRE_AFTER_MS) },
      });
    else this.logger.warn(`reconcile ${p.orderId}: ${failure(res)}`);
    return this.changedFrom(p, 'ready');
  }

  /**
   * Duplicates whose auto-refund is still owed: while Toss says DONE the cancel is re-sent with
   * the same key; once Toss says CANCELED nothing is owed. Returns how many cancels were sent.
   */
  private async duplicates(): Promise<number> {
    const owed = await this.prisma.payment.findMany({
      where: {
        status: { in: ['aborted', 'expired'] },
        lastError: DUPLICATE_PAYMENT,
        paymentKey: { not: null },
      },
      select: { ...REF, paymentKey: true },
      take: BATCH,
    });
    let sent = 0;
    for (const p of owed) {
      const res = await this.toss.getPayment(p.paymentKey!);
      if (!res.ok) {
        this.logger.warn(`reconcile ${p.orderId} duplicate: ${failure(res)}`);
        continue;
      }
      const resent = await this.payments
        .sync(p, res.value, 'reconcile')
        .catch((err: Error) => {
          this.logger.error(`reconcile ${p.orderId} failed: ${err.message}`);
          return false;
        });
      if (resent) sent += 1;
    }
    return sent;
  }

  /**
   * Staff refunds whose cancel had no answer: sent again with the same key, so Toss answers with
   * its first answer (no second cancel); 24 h or older, given up instead. Returns how many were sent.
   */
  private async requestedRefunds(now: Date): Promise<number> {
    const requested = await this.prisma.paymentRefund.findMany({
      where: {
        status: 'requested',
        source: 'staff',
        createdAt: { lte: ago(now, REFUND_RETRY_AFTER_MS) },
      },
      select: { id: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
    });
    const giveUpBefore = ago(now, REFUND_GIVE_UP_AFTER_MS);
    let sent = 0;
    for (const r of requested) {
      try {
        if (r.createdAt <= giveUpBefore) {
          await this.payments.giveUpRefund(r.id);
          continue;
        }
        await this.payments.retryRefund(r.id);
        sent += 1;
      } catch (err) {
        this.logger.error(
          `reconcile refund ${r.id} failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return sent;
  }

  private async closeIfStill(
    p: PaymentRef,
    from: 'confirming' | 'ready',
    to: 'aborted' | 'expired',
    reason: string,
    olderThan: object,
  ): Promise<void> {
    await this.tenantDb.for(p.tenantId).$transaction(async (tx) => {
      const { count } = await tx.payment.updateMany({
        where: { id: p.id, status: from, ...olderThan },
        data: { status: to, lastError: reason },
      });
      if (count === 0) return;
      await this.audit.record(
        tx,
        { id: null, tenantId: p.tenantId },
        'payment.reconciled',
        p.id,
        { orderId: p.orderId, from, to, via: 'reconcile', toss: reason },
      );
      this.logger.log(`reconcile ${p.orderId} ${from} → ${to} (${reason})`);
    });
  }

  private async changedFrom(
    p: PaymentRef,
    from: PaymentStatus,
  ): Promise<PaymentStatus | null> {
    const row = await this.tenantDb.for(p.tenantId).payment.findFirstOrThrow({
      where: { id: p.id },
      select: { status: true },
    });
    return row.status === from ? null : row.status;
  }
}

/** The order and payment a webhook names, when it is a payment status change. */
export function webhookHint(
  body: unknown,
): { orderId: string; paymentKey: string } | null {
  if (!isObject(body) || body.eventType !== 'PAYMENT_STATUS_CHANGED')
    return null;
  const data = body.data;
  if (!isObject(data)) return null;
  const { orderId, paymentKey } = data;
  if (
    typeof orderId !== 'string' ||
    typeof paymentKey !== 'string' ||
    orderId.length < 6 ||
    orderId.length > 64 ||
    paymentKey.length < 1 ||
    paymentKey.length > 200
  )
    return null;
  return { orderId, paymentKey };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isNotFound = (
  res: TossResult<TossPayment>,
): res is Extract<TossResult<TossPayment>, { kind: 'rejected' }> =>
  !res.ok && res.kind === 'rejected' && res.status === 404;

const NOT_APPROVED: TossPayment['status'][] = [
  'READY',
  'IN_PROGRESS',
  'ABORTED',
  'EXPIRED',
];

/**
 * Why Toss's answer means the payment was never approved (its status, or the 404 code); null
 * when it was approved or the answer says nothing.
 */
function notApproved(res: TossResult<TossPayment>): string | null {
  if (res.ok)
    return NOT_APPROVED.includes(res.value.status) ? res.value.status : null;
  return isNotFound(res) ? res.code : null;
}

const ago = (now: Date, ms: number) => new Date(now.getTime() - ms);

function failure(res: TossResult<TossPayment>): string {
  if (res.ok) return res.value.status;
  return res.kind === 'rejected'
    ? `rejected ${res.status} ${res.code}`
    : `unknown ${res.reason}`;
}
