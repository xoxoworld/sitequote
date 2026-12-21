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
): { version: BillingAction[]; claims: Map<string, BillingAction[]> } {
  const may = MANAGERS.includes(role);
  const latest = claims.filter((c) => c.status !== 'canceled').at(-1);
  return {
    version: may ? ['create_claim'] : [],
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

/** Billing has no contract row before the first claim: then the summary is the version's. */
export function summaryOf(
  list: BillingList,
  version: { total: bigint },
): BillingSummaryView {
  const total = won(version.total);
  return (
    list.summary ?? {
      contractTotal: total,
      claimedGross: 0,
      paidAmount: 0,
      remainingContract: total,
      depositHeld: 0,
      remainingDeposit: 0,
    }
  );
}

export function staffBillingView(
  list: BillingList,
  version: { total: bigint },
  role: Role,
): BillingView {
  const actions = billingActions(role, list.claims);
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
  version: { total: bigint },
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
