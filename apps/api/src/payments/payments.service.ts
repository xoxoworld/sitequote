import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PaymentOrder, PublicDeposit } from '@sitequote/shared';
import { setTimeout as sleep } from 'node:timers/promises';
import { AuditService } from '../audit/audit.service.js';
import type { Env } from '../config/env.js';
import type { Payment } from '../generated/prisma/client.js';
import type { PaymentStatus } from '../generated/prisma/enums.js';
import { PublicLinksService } from '../links/public-links.service.js';
import { NotificationBus } from '../notifications/notification-bus.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { won } from '../quotes/quote-views.js';
import {
  TenantDb,
  type TenantClient,
  type TenantTx,
} from '../tenancy/tenant-db.js';
import { depositAmount, newOrderId } from './payment-rules.js';
import {
  OPEN_STATUSES,
  PAID_STATUSES,
  publicDeposit,
} from './payment-views.js';
import { TossClient, type TossPayment } from './toss.client.js';

/** How long a confirm waits for another request's confirm of the same order. */
const WAIT_FOR_OTHER_MS = 5000;
const POLL_MS = 100;

type Link = { tenantId: string; versionId: string };
/** What applyTossState needs of our row; it re-reads the rest under the version lock. */
export type PaymentRef = Pick<
  Payment,
  'id' | 'tenantId' | 'versionId' | 'orderId' | 'amount'
>;
export type TossVia = 'confirm' | 'webhook' | 'reconcile';
/** What to do after the commit: whom to ring, and a duplicate payment to cancel at Toss. */
export type Applied = {
  notify: string[];
  refundDuplicate?: { paymentKey: string; amount: number };
};

const NOTHING: Applied = { notify: [] };

/**
 * `last_error` of a closed order that Toss approved anyway while another payment of the version
 * was paid: its full cancel at Toss is owed (DUPLICATE_PAYMENT) or done (DUPLICATE_REFUNDED).
 * Such a row never joins the one-paid index and never gets a refund row (it was never paid here).
 */
export const DUPLICATE_PAYMENT = 'DUPLICATE_PAYMENT';
export const DUPLICATE_REFUNDED = 'DUPLICATE_REFUNDED';
export const DUPLICATE_REFUND_REASON = '중복 결제 자동 환불';

const paymentError = (
  Exception:
    | typeof BadRequestException
    | typeof ConflictException
    | typeof NotFoundException,
  code: string,
  message: string,
) => new Exception({ code, message });

/**
 * Deposit payments (stage 9): the customer's order and confirm, and the one mapping of a Toss
 * payment onto our row. Every state change is conditional on the current status, so retries,
 * double clicks and racing requests land on one outcome.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger('Payments');
  private readonly clientKey: string;

  constructor(
    config: ConfigService<Env, true>,
    private readonly tenantDb: TenantDb,
    private readonly links: PublicLinksService,
    private readonly toss: TossClient,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly bus: NotificationBus,
  ) {
    this.clientKey = config.get('TOSS_CLIENT_KEY', { infer: true }) ?? '';
  }

  /**
   * The open order of the link's accepted version, made on first use. 409 once paid or while a
   * confirm is running (the payment window must not open twice for one order).
   */
  async openOrder(token: string): Promise<PaymentOrder> {
    const link = await this.acceptedLink(token);
    return this.tenantDb.for(link.tenantId).$transaction(async (tx) => {
      await this.tenantDb.lockVersion(tx, link.versionId);
      const version = await tx.quoteVersion.findFirstOrThrow({
        where: { id: link.versionId },
        select: {
          total: true,
          quote: {
            select: {
              number: true,
              request: { select: { customerName: true } },
            },
          },
        },
      });
      const rows = await tx.payment.findMany({
        where: {
          versionId: link.versionId,
          status: { in: [...PAID_STATUSES, ...OPEN_STATUSES] },
        },
      });
      if (rows.some((r) => PAID_STATUSES.includes(r.status)))
        throw paymentError(
          ConflictException,
          'PAYMENT_DONE',
          'The deposit is already paid',
        );
      const open = rows[0];
      if (open?.status === 'confirming')
        throw paymentError(
          ConflictException,
          'PAYMENT_PROCESSING',
          'The payment is being confirmed',
        );
      const amount = depositAmount(version.total);
      if (amount <= 0n) throw new NotFoundException();
      // Reusing the open order renews its age, so the 30-minute sweep does not expire an order
      // whose payment window has just been opened.
      if (open)
        await tx.payment.updateMany({
          where: { id: open.id, status: 'ready' },
          data: { updatedAt: new Date() },
        });
      const order =
        open ??
        (await tx.payment.create({
          data: {
            tenantId: link.tenantId,
            versionId: link.versionId,
            orderId: newOrderId(),
            orderName: `${version.quote.number} 계약금`,
            amount,
          },
        }));
      return {
        orderId: order.orderId,
        orderName: order.orderName,
        amount: won(order.amount),
        clientKey: this.clientKey,
        customerName: version.quote.request.customerName,
      };
    });
  }

  /**
   * Confirms the payment Toss authorised (the success address). The same confirm again answers
   * with the stored result; a confirm racing another waits for it. `processing` means the
   * outcome is not known yet: the webhook or the reconcile settles it.
   */
  async confirm(
    token: string,
    i: { paymentKey: string; orderId: string; amount: number },
  ): Promise<PublicDeposit<Date>> {
    const link = await this.acceptedLink(token);
    const db = this.tenantDb.for(link.tenantId);
    const step = await db.$transaction(async (tx) => {
      await this.tenantDb.lockVersion(tx, link.versionId);
      const payment = await tx.payment.findFirst({
        where: { orderId: i.orderId, versionId: link.versionId },
      });
      if (!payment) throw new NotFoundException();
      if (BigInt(i.amount) !== payment.amount)
        throw paymentError(
          BadRequestException,
          'AMOUNT_MISMATCH',
          'The amount differs from the order',
        );
      if (payment.status !== 'ready')
        return { settled: true as const, payment };
      await tx.payment.updateMany({
        where: { id: payment.id, status: 'ready' },
        data: { status: 'confirming', confirmingSince: new Date() },
      });
      return { settled: false as const, payment };
    });
    if (step.settled) {
      const row =
        step.payment.status === 'confirming'
          ? await this.waitForOther(db, step.payment.id)
          : step.payment;
      return this.answer(link, row, i.paymentKey);
    }

    const payment = step.payment;
    const res = await this.toss.confirm({
      paymentKey: i.paymentKey,
      orderId: payment.orderId,
      amount: won(payment.amount),
    });
    if (res.ok) {
      await this.sync(payment, res.value, 'confirm');
    } else if (res.kind === 'rejected' && res.code === 'NOT_FOUND_PAYMENT') {
      // A paymentKey Toss does not know (made up, or another shop's): not this order's payment,
      // so the order stays open for the real one.
      await db.payment.updateMany({
        where: { id: payment.id, status: 'confirming' },
        data: { status: 'ready', confirmingSince: null },
      });
      this.logger.warn(`confirm ${payment.orderId} rejected ${res.code}`);
      throw paymentError(
        BadRequestException,
        res.code,
        'The payment was not approved',
      );
    } else if (res.kind === 'rejected') {
      await db.payment.updateMany({
        where: { id: payment.id, status: 'confirming' },
        data: { status: 'aborted', lastError: res.code },
      });
      this.logger.warn(`confirm ${payment.orderId} rejected ${res.code}`);
    } else {
      this.logger.warn(`confirm ${payment.orderId} unknown ${res.reason}`);
    }
    const now = await db.payment.findFirstOrThrow({
      where: { id: payment.id },
    });
    return this.answer(link, now, i.paymentKey);
  }

  /**
   * The one place that maps a Toss payment onto our row, for confirm, webhook and reconcile.
   * Ignores a Toss payment for another order or amount (a forged or stray report). Idempotent:
   * the row is re-read under the version lock and only moves from the states listed per case.
   */
  async applyTossState(
    tx: TenantTx,
    payment: PaymentRef,
    toss: TossPayment,
    via: TossVia,
  ): Promise<Applied> {
    if (
      toss.orderId !== payment.orderId ||
      toss.totalAmount !== won(payment.amount)
    ) {
      this.logger.warn(
        `${via} ${payment.orderId}: Toss reports order ${toss.orderId} ${toss.status}, not ours`,
      );
      return NOTHING;
    }
    await this.tenantDb.lockVersion(tx, payment.versionId);
    const current = await tx.payment.findFirstOrThrow({
      where: { id: payment.id },
    });
    if (current.paymentKey && current.paymentKey !== toss.paymentKey) {
      this.logger.warn(`${via} ${payment.orderId}: another paymentKey`);
      return NOTHING;
    }
    switch (toss.status) {
      case 'DONE':
        return this.markDone(tx, current, toss, via);
      case 'ABORTED':
        return this.close(tx, current, 'aborted', toss.status, via);
      case 'EXPIRED':
        return this.close(tx, current, 'expired', toss.status, via);
      case 'CANCELED':
        if (current.lastError === DUPLICATE_PAYMENT)
          return this.duplicateRefunded(tx, current, via);
        // Refunds of a paid payment (`cancels`, incl. ones made at Toss): Task 6.
        return NOTHING;
      // PARTIAL_CANCELED (refunds of a paid payment): Task 6.
      default:
        return NOTHING;
    }
  }

  /**
   * Applies a Toss payment in a transaction of its own and does what it leaves for after the
   * commit (the bell, a duplicate's auto-refund). Returns whether a duplicate cancel was sent.
   */
  async sync(
    payment: PaymentRef,
    toss: TossPayment,
    via: TossVia,
  ): Promise<boolean> {
    const applied = await this.tenantDb
      .for(payment.tenantId)
      .$transaction((tx) => this.applyTossState(tx, payment, toss, via));
    await this.publish(payment.tenantId, payment.versionId, applied.notify);
    if (!applied.refundDuplicate) return false;
    await this.cancelDuplicate(payment, applied.refundDuplicate, via);
    return true;
  }

  /**
   * The full cancel at Toss of a payment made twice. The key is fixed per payment, so a re-send
   * (next webhook or sweep while Toss still says DONE) gets Toss's first answer, never a second
   * cancel. A failed or unknown cancel stays owed (DUPLICATE_PAYMENT) for the next sweep.
   */
  private async cancelDuplicate(
    payment: PaymentRef,
    dup: { paymentKey: string; amount: number },
    via: TossVia,
  ): Promise<void> {
    const res = await this.toss.cancel(dup.paymentKey, {
      amount: dup.amount,
      reason: DUPLICATE_REFUND_REASON,
      idempotencyKey: `dup-${dup.paymentKey}`,
    });
    if (!res.ok) {
      this.logger.warn(
        `${via} ${payment.orderId} duplicate cancel ${res.kind === 'rejected' ? `rejected ${res.code}` : `unknown ${res.reason}`}`,
      );
      return;
    }
    await this.tenantDb
      .for(payment.tenantId)
      .$transaction((tx) => this.applyTossState(tx, payment, res.value, via));
  }

  /** After commit: the bell of everyone notified. Never throws. */
  async publish(
    tenantId: string,
    versionId: string,
    userIds: string[],
  ): Promise<void> {
    if (userIds.length === 0) return;
    const version = await this.tenantDb
      .for(tenantId)
      .quoteVersion.findFirst({
        where: { id: versionId },
        select: { quoteId: true },
      })
      .catch(() => null);
    this.bus.publish({ userIds, ...(version && { quoteId: version.quoteId }) });
  }

  /**
   * Toss approved the payment. From an open order it is paid; an order we had closed (aborted
   * or expired) is paid as well when the version has no other paid payment, and the open retry
   * order, never paid, is expired with it so the one-open/one-paid indexes hold.
   */
  private async markDone(
    tx: TenantTx,
    p: Payment,
    toss: TossPayment,
    via: TossVia,
  ): Promise<Applied> {
    if (PAID_STATUSES.includes(p.status)) return NOTHING;
    const otherPaid = await tx.payment.findFirst({
      where: {
        versionId: p.versionId,
        id: { not: p.id },
        status: { in: PAID_STATUSES },
      },
      select: { id: true },
    });
    if (otherPaid) return this.markDuplicate(tx, p, toss, via);
    if (p.status === 'aborted' || p.status === 'expired')
      await tx.payment.updateMany({
        where: { versionId: p.versionId, id: { not: p.id }, status: 'ready' },
        data: { status: 'expired' },
      });
    const { count } = await tx.payment.updateMany({
      where: { id: p.id, status: p.status },
      data: {
        status: 'done',
        paymentKey: toss.paymentKey,
        method: toss.method,
        approvedAt: toss.approvedAt ? new Date(toss.approvedAt) : new Date(),
        receiptUrl: toss.receipt?.url ?? null,
        lastError: null,
      },
    });
    if (count === 0) return NOTHING;
    const actor = { id: null, tenantId: p.tenantId };
    await this.audit.record(tx, actor, 'payment.completed', p.id, {
      orderId: p.orderId,
      via,
    });
    if (via !== 'confirm')
      await this.audit.record(tx, actor, 'payment.reconciled', p.id, {
        orderId: p.orderId,
        from: p.status,
        to: 'done',
        via,
      });
    this.logger.log(`${via} ${p.orderId} ${p.status} → done`);
    const notify = await this.notifications.recordPayment(tx, {
      tenantId: p.tenantId,
      versionId: p.versionId,
      kind: 'payment_completed',
      actorId: null,
    });
    return { notify };
  }

  /**
   * Toss approved a payment of a version that is already paid (a late DONE of an order we had
   * closed, or a confirm that lost a race with one). The row stays out of the one-paid index:
   * closed (`aborted`, or `expired` as it was), with the paymentKey and its cancel owed. Every
   * DONE seen again asks for the cancel again (same key at Toss).
   */
  private async markDuplicate(
    tx: TenantTx,
    p: Payment,
    toss: TossPayment,
    via: TossVia,
  ): Promise<Applied> {
    const to = OPEN_STATUSES.includes(p.status) ? 'aborted' : p.status;
    const { count } = await tx.payment.updateMany({
      where: { id: p.id, status: p.status },
      data: {
        status: to,
        paymentKey: toss.paymentKey,
        lastError: DUPLICATE_PAYMENT,
      },
    });
    if (count === 0) return NOTHING;
    if (!p.paymentKey) {
      await this.audit.record(
        tx,
        { id: null, tenantId: p.tenantId },
        'payment.reconciled',
        p.id,
        { orderId: p.orderId, from: p.status, to, via, duplicate: true },
      );
      this.logger.warn(`${via} ${p.orderId} paid twice: auto-refund`);
    }
    return {
      notify: [],
      refundDuplicate: {
        paymentKey: toss.paymentKey,
        amount: toss.totalAmount,
      },
    };
  }

  /** Toss reports the duplicate cancelled: nothing is owed any more. */
  private async duplicateRefunded(
    tx: TenantTx,
    p: Payment,
    via: TossVia,
  ): Promise<Applied> {
    const { count } = await tx.payment.updateMany({
      where: { id: p.id, lastError: DUPLICATE_PAYMENT },
      data: { lastError: DUPLICATE_REFUNDED },
    });
    if (count > 0) {
      await this.audit.record(
        tx,
        { id: null, tenantId: p.tenantId },
        'payment.reconciled',
        p.id,
        { orderId: p.orderId, duplicate: 'refunded', via },
      );
      this.logger.log(`${via} ${p.orderId} duplicate refunded`);
    }
    return NOTHING;
  }

  /** Toss closed the payment without approving it; only an open order follows. */
  private async close(
    tx: TenantTx,
    p: Payment,
    to: Extract<PaymentStatus, 'aborted' | 'expired'>,
    tossStatus: string,
    via: TossVia,
  ): Promise<Applied> {
    if (!OPEN_STATUSES.includes(p.status)) return NOTHING;
    const { count } = await tx.payment.updateMany({
      where: { id: p.id, status: p.status },
      data: { status: to, lastError: tossStatus },
    });
    if (count === 0) return NOTHING;
    await this.audit.record(
      tx,
      { id: null, tenantId: p.tenantId },
      'payment.reconciled',
      p.id,
      { orderId: p.orderId, from: p.status, to, via },
    );
    this.logger.log(`${via} ${p.orderId} ${p.status} → ${to}`);
    return NOTHING;
  }

  /**
   * What a confirm answers for a row: paid (the same paymentKey), the rejection, or processing.
   * A paid order confirmed with another paymentKey is 409.
   */
  private async answer(
    link: Link,
    p: Payment,
    paymentKey: string,
  ): Promise<PublicDeposit<Date>> {
    if (PAID_STATUSES.includes(p.status)) {
      if (p.paymentKey !== paymentKey)
        throw paymentError(
          ConflictException,
          'PAYMENT_DONE',
          'The deposit is already paid',
        );
    } else if (p.status === 'aborted' || p.status === 'expired') {
      throw paymentError(
        BadRequestException,
        p.lastError ?? `PAYMENT_${p.status.toUpperCase()}`,
        'The payment was not approved',
      );
    }
    return this.deposit(link);
  }

  /** Another request is confirming this order: its outcome, or still confirming after a while. */
  private async waitForOther(db: TenantClient, id: string): Promise<Payment> {
    const until = Date.now() + WAIT_FOR_OTHER_MS;
    for (;;) {
      const row = await db.payment.findFirstOrThrow({ where: { id } });
      if (row.status !== 'confirming' || Date.now() >= until) return row;
      await sleep(POLL_MS);
    }
  }

  private async deposit(link: Link): Promise<PublicDeposit<Date>> {
    const db = this.tenantDb.for(link.tenantId);
    const version = await db.quoteVersion.findFirstOrThrow({
      where: { id: link.versionId },
      select: { id: true, total: true },
    });
    // Non-null: the version has an order, whose amount is above 0 (a check constraint).
    return (await publicDeposit(db, version))!;
  }

  /** The link, when payments are on and its version is accepted; 404 otherwise. */
  private async acceptedLink(token: string): Promise<Link> {
    if (!this.toss.enabled) throw new NotFoundException();
    const link = await this.links.resolve(token);
    const version = await this.tenantDb
      .for(link.tenantId)
      .quoteVersion.findFirst({
        where: { id: link.versionId },
        select: { status: true },
      });
    if (version?.status !== 'accepted') throw new NotFoundException();
    return link;
  }
}
