import type { DepositView, PublicDeposit } from '@sitequote/shared';
import type { PaymentStatus } from '../generated/prisma/enums.js';
import { won } from '../quotes/quote-views.js';
import type { TenantTx } from '../tenancy/tenant-db.js';
import { depositAmount, publicStatus } from './payment-rules.js';

/** At most one per version (the `payments_one_paid` index). */
export const PAID_STATUSES: PaymentStatus[] = [
  'done',
  'partial_refunded',
  'refunded',
];
/** At most one per version (the `payments_one_open` index). */
export const OPEN_STATUSES: PaymentStatus[] = ['ready', 'confirming'];

/**
 * The deposit of an accepted version as the customer sees it: the paid payment if there is one,
 * else the open order, else the unpaid deposit. Null when the deposit is 0 won.
 */
export async function publicDeposit(
  db: Pick<TenantTx, 'payment'>,
  version: { id: string; contractTotal: bigint },
): Promise<PublicDeposit<Date> | null> {
  return (await shownDeposit(db, version))?.deposit ?? null;
}

/** The deposit as staff see it: the customer's view plus the refunds of the paid payment. */
export async function staffDeposit(
  db: Pick<TenantTx, 'payment' | 'paymentRefund'>,
  version: { id: string; contractTotal: bigint },
): Promise<DepositView<Date> | null> {
  const shown = await shownDeposit(db, version);
  if (!shown) return null;
  const refunds = shown.paymentId
    ? await db.paymentRefund.findMany({
        where: { paymentId: shown.paymentId },
        orderBy: { createdAt: 'asc' },
        include: { actor: { select: { name: true } } },
      })
    : [];
  return {
    ...shown.deposit,
    refunds: refunds.map((r) => ({
      id: r.id,
      amount: won(r.amount),
      reason: r.reason,
      source: r.source,
      actorName: r.actor?.name ?? null,
      status: r.status,
      error: r.lastError,
      createdAt: r.createdAt,
    })),
  };
}

/** Whether staff may refund now: paid with a balance left and no refund in flight. */
export function refundable(deposit: DepositView<Date> | null): boolean {
  return (
    !!deposit &&
    (deposit.status === 'paid' || deposit.status === 'partially_refunded') &&
    !deposit.refunds.some((r) => r.status === 'requested')
  );
}

async function shownDeposit(
  db: Pick<TenantTx, 'payment'>,
  version: { id: string; contractTotal: bigint },
): Promise<{ deposit: PublicDeposit<Date>; paymentId: string | null } | null> {
  const rows = await db.payment.findMany({
    where: {
      versionId: version.id,
      status: { in: [...PAID_STATUSES, ...OPEN_STATUSES] },
    },
    select: {
      id: true,
      status: true,
      amount: true,
      approvedAt: true,
      receiptUrl: true,
      refundedAmount: true,
    },
  });
  const paid = rows.find((r) => PAID_STATUSES.includes(r.status));
  const shown = paid ?? rows[0] ?? null;
  const amount = shown?.amount ?? depositAmount(version.contractTotal);
  if (amount <= 0n) return null;
  return {
    paymentId: paid?.id ?? null,
    deposit: {
      amount: won(amount),
      status: publicStatus(shown),
      paidAt: shown?.approvedAt ?? null,
      receiptUrl: shown?.receiptUrl ?? null,
      refundedAmount: won(shown?.refundedAmount ?? 0n),
    },
  };
}
