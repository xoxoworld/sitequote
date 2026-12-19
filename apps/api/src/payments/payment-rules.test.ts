import {
  DEPOSIT_RATE_PERCENT,
  depositAmount,
  newOrderId,
  paymentsEnabled,
  publicStatus,
  statusAfterRefunds,
} from './payment-rules.js';

describe('depositAmount', () => {
  it('is 10% of the total, rounded down', () => {
    expect(DEPOSIT_RATE_PERCENT).toBe(10);
    expect(depositAmount(12_340_000n)).toBe(1_234_000n);
    expect(depositAmount(12_345_679n)).toBe(1_234_567n);
    expect(depositAmount(9n)).toBe(0n);
  });
});

describe('newOrderId', () => {
  it('is sq- plus 24 url-safe characters, different each time', () => {
    const a = newOrderId();
    expect(a).toMatch(/^sq-[A-Za-z0-9_-]{24}$/);
    expect(newOrderId()).not.toBe(a);
  });
});

describe('paymentsEnabled', () => {
  it('is on only when both keys are test keys', () => {
    expect(
      paymentsEnabled({
        TOSS_CLIENT_KEY: 'test_ck_1',
        TOSS_SECRET_KEY: 'test_sk_1',
      }),
    ).toBe(true);
    expect(
      paymentsEnabled({
        TOSS_CLIENT_KEY: 'live_ck_1',
        TOSS_SECRET_KEY: 'live_sk_1',
      }),
    ).toBe(false);
    expect(
      paymentsEnabled({
        TOSS_CLIENT_KEY: 'test_ck_1',
        TOSS_SECRET_KEY: 'live_sk_1',
      }),
    ).toBe(false);
    expect(
      paymentsEnabled({
        TOSS_CLIENT_KEY: 'test_ck_1',
        TOSS_SECRET_KEY: undefined,
      }),
    ).toBe(false);
    expect(
      paymentsEnabled({
        TOSS_CLIENT_KEY: undefined,
        TOSS_SECRET_KEY: 'test_sk_1',
      }),
    ).toBe(false);
  });
});

describe('publicStatus', () => {
  it.each([
    [null, 'unpaid'],
    ['ready', 'unpaid'],
    ['aborted', 'unpaid'],
    ['expired', 'unpaid'],
    ['confirming', 'processing'],
    ['done', 'paid'],
    ['partial_refunded', 'partially_refunded'],
    ['refunded', 'refunded'],
  ] as const)('%s -> %s', (status, expected) => {
    expect(publicStatus(status === null ? null : { status })).toBe(expected);
  });
});

describe('statusAfterRefunds', () => {
  it('follows the refunded share of the paid amount', () => {
    expect(statusAfterRefunds(100n, 0n)).toBe('done');
    expect(statusAfterRefunds(100n, 40n)).toBe('partial_refunded');
    expect(statusAfterRefunds(100n, 100n)).toBe('refunded');
  });
});
