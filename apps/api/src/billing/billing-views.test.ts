import type { BillingClaim } from './billing.client.js';
import {
  billingActions,
  publicBilling,
  staffBillingView,
} from './billing-views.js';

const claim = (
  round: number,
  status: BillingClaim['status'],
): BillingClaim => ({
  id: `c${round}`,
  round,
  status,
  supply: 100,
  vat: 10,
  gross: 110,
  depositDeduction: 11,
  amountDue: 99,
  finalRound: false,
  createdAt: '2027-01-01T00:00:00Z',
  createdBy: 'u',
  paidAt: null,
  canceledAt: null,
  cancelReason: null,
  lines: [],
});

describe('billingActions', () => {
  it('a manager may create; every issued round can be marked paid; only the latest valid can be canceled', () => {
    const a = billingActions('manager', [
      claim(1, 'issued'),
      claim(2, 'issued'),
    ]);
    expect(a.version).toEqual(['create_claim']);
    expect(a.claims.get('c2')).toEqual(['mark_paid', 'cancel_claim']);
    expect(a.claims.get('c1')).toEqual(['mark_paid']);
  });

  it('a canceled latest round passes cancel to the one before it; a paid one cannot be canceled', () => {
    const a = billingActions('owner', [
      claim(1, 'issued'),
      claim(2, 'canceled'),
    ]);
    expect(a.claims.get('c1')).toEqual(['mark_paid', 'cancel_claim']);
    expect(a.claims.get('c2')).toEqual([]);
    const paid = billingActions('owner', [claim(1, 'paid')]);
    expect(paid.claims.get('c1')).toEqual([]);
  });

  it('an estimator may do nothing', () => {
    const a = billingActions('estimator', [claim(1, 'issued')]);
    expect(a.version).toEqual([]);
    expect(a.claims.get('c1')).toEqual([]);
  });
});

describe('staffBillingView', () => {
  it('newest round first; before any claim the summary comes from the version', () => {
    const view = staffBillingView(
      { summary: null, claims: [] },
      { contractTotal: 1_100_000n },
      'manager',
    );
    expect(view).toEqual({
      available: true,
      summary: {
        contractTotal: 1_100_000,
        claimedGross: 0,
        paidAmount: 0,
        remainingContract: 1_100_000,
        depositHeld: 0,
        remainingDeposit: 0,
      },
      claims: [],
      allowedActions: ['create_claim'],
    });
    const two = staffBillingView(
      { summary: null, claims: [claim(1, 'paid'), claim(2, 'issued')] },
      { contractTotal: 1_100_000n },
      'manager',
    );
    expect(two.available && two.claims.map((c) => c.round)).toEqual([2, 1]);
    expect(two.available && 'createdBy' in two.claims[0]!).toBe(false);
  });
});

describe('publicBilling', () => {
  it('drops canceled rounds and every staff-only field; newest first', () => {
    const view = publicBilling(
      {
        summary: null,
        claims: [claim(1, 'paid'), claim(2, 'canceled'), claim(3, 'issued')],
      },
      { contractTotal: 1_100_000n },
    );
    expect(view.summary).toEqual({
      contractTotal: 1_100_000,
      claimedGross: 0,
      paidAmount: 0,
    });
    expect(view.claims.map((c) => [c.round, c.status])).toEqual([
      [3, 'issued'],
      [1, 'paid'],
    ]);
    for (const key of ['id', 'createdBy', 'cancelReason', 'canceledAt'])
      expect(key in view.claims[0]!).toBe(false);
  });
});
