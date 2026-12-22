import type {
  BillingAction,
  BillingClaimView,
  BillingSummaryView,
  BillingView,
  PublicBilling,
} from '@sitequote/shared';
import type { Role } from '../generated/prisma/enums.js';
import { won } from '../quotes/quote-views.js';
import type { BillingClaim, BillingList } from './billing.client.js';

const MANAGERS: Role[] = ['owner', 'manager'];

/**
 * What the caller may do: owners and managers create claims, mark any issued round paid, and
 * cancel the latest round that is not canceled while it is still issued (billing's own rule).
 */
export function billingActions(
  role: Role,
  claims: BillingClaim[],
  changeWithCustomer = false,
): { version: BillingAction[]; claims: Map<string, BillingAction[]> } {
  const may = MANAGERS.includes(role);
  const latest = claims.filter((c) => c.status !== 'canceled').at(-1);
  return {
    // No new round while the customer decides on a contract change (stage 11).
    version: may && !changeWithCustomer ? ['create_claim'] : [],
    claims: new Map(
      claims.map((c) => {
        const actions: BillingAction[] = [];
        if (may && c.status === 'issued') {
          actions.push('mark_paid');
          if (c === latest) actions.push('cancel_claim');
        }
        return [c.id, actions];
      }),
    ),
  };
}

/** A round for staff: billing's fields without who made it (staff see that in the history). */
export function claimView(
  c: BillingClaim,
  allowedActions: BillingAction[],
): BillingClaimView {
  return {
    id: c.id,
    round: c.round,
    status: c.status,
    supply: c.supply,
    vat: c.vat,
    gross: c.gross,
    depositDeduction: c.depositDeduction,
    amountDue: c.amountDue,
    finalRound: c.finalRound,
    createdAt: c.createdAt,
    paidAt: c.paidAt,
    canceledAt: c.canceledAt,
    cancelReason: c.cancelReason,
    lines: c.lines.map((l) => ({
      stepId: l.stepId,
      tradeName: l.tradeName,
      tradeAmount: l.tradeAmount,
      percent: l.percent,
      cumulativeSupply: l.cumulativeSupply,
      thisSupply: l.thisSupply,
    })),
    allowedActions,
  };
}

/**
 * The contract total is always sitequote's current one: billing learns a changed contract only
 * with the next claim (stage 11), and has no contract row before the first.
 */
export function summaryOf(
  list: BillingList,
  version: { contractTotal: bigint },
): BillingSummaryView {
  const total = won(version.contractTotal);
  const s = list.summary ?? {
    claimedGross: 0,
    paidAmount: 0,
    depositHeld: 0,
    remainingDeposit: 0,
  };
  return {
    ...s,
    contractTotal: total,
    remainingContract: total - s.claimedGross,
  };
}

export function staffBillingView(
  list: BillingList,
  version: { contractTotal: bigint },
  role: Role,
  changeWithCustomer = false,
): BillingView {
  const actions = billingActions(role, list.claims, changeWithCustomer);
  return {
    available: true,
    summary: summaryOf(list, version),
    claims: [...list.claims]
      .reverse()
      .map((c) => claimView(c, actions.claims.get(c.id) ?? [])),
    allowedActions: actions.version,
  };
}

/** The customer's view, built field by field: canceled rounds and staff fields never leave. */
export function publicBilling(
  list: BillingList,
  version: { contractTotal: bigint },
): PublicBilling<Date> {
  const { contractTotal, claimedGross, paidAmount } = summaryOf(list, version);
  return {
    summary: { contractTotal, claimedGross, paidAmount },
    claims: list.claims
      .filter((c) => c.status !== 'canceled')
      .reverse()
      .map((c) => ({
        round: c.round,
        status: c.status as 'issued' | 'paid',
        gross: c.gross,
        depositDeduction: c.depositDeduction,
        amountDue: c.amountDue,
        createdAt: new Date(c.createdAt),
        paidAt: c.paidAt ? new Date(c.paidAt) : null,
        lines: claimView(c, []).lines,
      })),
  };
}
