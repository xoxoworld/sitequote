import { randomBytes } from 'node:crypto';
import type { Env } from '../config/env.js';

// Task 2 swaps these for the generated Prisma enum and the shared type.
export type PaymentStatus =
  | 'ready'
  | 'confirming'
  | 'done'
  | 'aborted'
  | 'expired'
  | 'partial_refunded'
  | 'refunded';

export type PublicDepositStatus =
  'unpaid' | 'processing' | 'paid' | 'partially_refunded' | 'refunded';

export const DEPOSIT_RATE_PERCENT = 10;

/** The deposit in won: the rate of the total, rounded down. */
export function depositAmount(total: bigint): bigint {
  return (total * BigInt(DEPOSIT_RATE_PERCENT)) / 100n;
}

/** Toss order id: 3 + 24 characters, inside Toss's 6–64 of [A-Za-z0-9_=-]. */
export function newOrderId(): string {
  return `sq-${randomBytes(18).toString('base64url')}`;
}

/** Payments are on only with a pair of Toss test keys; live keys are never used. */
export function paymentsEnabled(
  env: Pick<Env, 'TOSS_CLIENT_KEY' | 'TOSS_SECRET_KEY'>,
): boolean {
  return (
    !!env.TOSS_CLIENT_KEY?.startsWith('test_') &&
    !!env.TOSS_SECRET_KEY?.startsWith('test_')
  );
}

export function publicStatus(
  p: { status: PaymentStatus } | null,
): PublicDepositStatus {
  switch (p?.status) {
    case 'confirming':
      return 'processing';
    case 'done':
      return 'paid';
    case 'partial_refunded':
      return 'partially_refunded';
    case 'refunded':
      return 'refunded';
    default:
      return 'unpaid';
  }
}

export function statusAfterRefunds(
  paid: bigint,
  refunded: bigint,
): 'done' | 'partial_refunded' | 'refunded' {
  if (refunded <= 0n) return 'done';
  return refunded >= paid ? 'refunded' : 'partial_refunded';
}
