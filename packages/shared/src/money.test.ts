import { computeTotals, lineAmount, MoneyError } from './money.js';

describe('money', () => {
  it('1.5 × 333 rounds half-up to 500', () => {
    expect(lineAmount('1.5', 333)).toBe(500n);
  });

  it('0.001 × 1 rounds to 0', () => {
    expect(lineAmount('0.001', 1)).toBe(0n);
  });

  it('0.0005 has too many decimals', () => {
    expect(() => lineAmount('0.0005', 1000)).toThrow(MoneyError);
  });

  it('999999.999 × 1,000,000 is exact', () => {
    expect(lineAmount('999999.999', 1_000_000)).toBe(999_999_999_000n);
  });

  it('VAT is 10% rounded down', () => {
    expect(computeTotals([{ quantity: '1', unitPrice: 12_345 }])).toEqual({
      lines: [12_345n],
      subtotal: 12_345n,
      vat: 1_234n,
      total: 13_579n,
    });
  });

  it('empty list totals zero', () => {
    expect(computeTotals([])).toEqual({
      lines: [],
      subtotal: 0n,
      vat: 0n,
      total: 0n,
    });
  });

  it('a total over one trillion throws', () => {
    expect(() =>
      computeTotals([{ quantity: '100', unitPrice: 10_000_000_000 }]),
    ).toThrow(MoneyError);
  });

  it('a fractional or negative unit price throws', () => {
    expect(() => lineAmount('1', 1.5)).toThrow(MoneyError);
    expect(() => lineAmount('1', -1)).toThrow(MoneyError);
    expect(() => lineAmount('1', 10_000_000_001)).toThrow(MoneyError);
  });

  it('a malformed quantity throws', () => {
    for (const q of ['', '-1', '1e3', '1.', '.5', '1234567890']) {
      expect(() => lineAmount(q, 1)).toThrow(MoneyError);
    }
  });

  it('unit price 10,000,000,000 is accepted', () => {
    expect(lineAmount('1', 10_000_000_000)).toBe(10_000_000_000n);
  });

  it('a total of exactly 1,000,000,000,000 is accepted', () => {
    expect(
      computeTotals([
        { quantity: '90', unitPrice: 10_000_000_000 },
        { quantity: '1', unitPrice: 9_090_909_091 },
      ]),
    ).toMatchObject({
      subtotal: 909_090_909_091n,
      vat: 90_909_090_909n,
      total: 1_000_000_000_000n,
    });
  });

  it('1,000 × 333 is 333,000', () => {
    expect(lineAmount('1000', 333)).toBe(333_000n);
  });
});
