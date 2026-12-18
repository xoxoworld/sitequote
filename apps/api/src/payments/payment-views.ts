import type { PublicDeposit } from '@sitequote/shared';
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
  version: { id: string; total: bigint },
): Promise<PublicDeposit<Date> | null> {
  const rows = await db.payment.findMany({
    where: {
      versionId: version.id,
      status: { in: [...PAID_STATUSES, ...OPEN_STATUSES] },
    },
    select: {
      status: true,
      amount: true,
      approvedAt: true,
      receiptUrl: true,
      refundedAmount: true,
    },
  });
  const shown =
    rows.find((r) => PAID_STATUSES.includes(r.status)) ?? rows[0] ?? null;
  const amount = shown?.amount ?? depositAmount(version.total);
  if (amount <= 0n) return null;
  return {
    amount: won(amount),
    status: publicStatus(shown),
    paidAt: shown?.approvedAt ?? null,
    receiptUrl: shown?.receiptUrl ?? null,
    refundedAmount: won(shown?.refundedAmount ?? 0n),
  };
}
