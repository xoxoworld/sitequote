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
import { depositAmount, newOrderId, paymentsEnabled } from './payment-rules.js';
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
type PaymentRef = Pick<
  Payment,
  'id' | 'tenantId' | 'versionId' | 'orderId' | 'amount'
>;
export type TossVia = 'confirm' | 'webhook' | 'reconcile';
export type Applied = { notify: string[] };

const NOTHING: Applied = { notify: [] };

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
  private readonly enabled: boolean;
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
    const keys = {
      TOSS_CLIENT_KEY: config.get('TOSS_CLIENT_KEY', { infer: true }),
      TOSS_SECRET_KEY: config.get('TOSS_SECRET_KEY', { infer: true }),
    };
    this.enabled = paymentsEnabled(keys);
    this.clientKey = keys.TOSS_CLIENT_KEY ?? '';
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
      const applied = await db.$transaction((tx) =>
        this.applyTossState(tx, payment, res.value, 'confirm'),
      );
      await this.publish(link.tenantId, payment.versionId, applied.notify);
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
      // CANCELED / PARTIAL_CANCELED and `cancels` (refunds, incl. ones made at Toss): Task 6.
      default:
        return NOTHING;
    }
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
    // A second payment for a paid version: Task 5 refunds it at Toss (`dup-<paymentKey>`).
    if (otherPaid) return NOTHING;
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
    if (!this.enabled) throw new NotFoundException();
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
