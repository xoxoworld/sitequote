import { checkAmounts, matchSteps } from './change-rules.js';

const step = (id: string, name: string, amount: bigint) => ({
  id,
  name,
  contractAmount: amount,
});

describe('matchSteps', () => {
  it('a trade name matches the priced step, then a zero-won step', () => {
    const steps = [
      step('s1', '타일', 1_000_000n),
      step('s2', '도배', 0n),
      step('s3', '타일 ', 0n),
    ];
    expect(
      matchSteps(steps, [
        { name: '타일', amount: 500_000n },
        { name: ' 도배', amount: 300_000n },
        { name: '전기', amount: 200_000n },
      ]),
    ).toEqual([
      { stepId: 's1', name: '타일', amountAfter: 1_500_000n },
      { stepId: 's2', name: '도배', amountAfter: 300_000n },
      { stepId: null, name: '전기', amountAfter: 200_000n },
    ]);
  });

  it('two priced steps with the name are refused', () => {
    const steps = [step('s1', '타일', 1n), step('s2', '타일', 2n)];
    expect(() => matchSteps(steps, [{ name: '타일', amount: 5n }])).toThrow(
      '같은 이름의 금액 있는 공정이 둘 이상입니다',
    );
  });
});

describe('checkAmounts', () => {
  const contract = { supply: 1_000_000n, vat: 100_000n, total: 1_100_000n };

  it('a cut below zero is refused', () => {
    expect(() =>
      checkAmounts(
        contract,
        [{ stepId: 's1', name: '타일', amountAfter: -1n }],
        [],
        0n,
      ),
    ).toThrow('공종 금액이 0보다 작아집니다');
  });

  it('the new total may not fall below the deposit received', () => {
    const matched = [{ stepId: 's1', name: '타일', amountAfter: 0n }];
    expect(() =>
      checkAmounts(contract, matched, [{ amount: -900_000n }], 200_000n),
    ).toThrow('계약 총액이 받은 계약금보다 작아집니다');
    expect(() =>
      checkAmounts(contract, matched, [{ amount: -1_000_000n }], 0n),
    ).toThrow('계약 공급가액이 0원이 됩니다');
  });

  it('returns the totals when the change fits', () => {
    expect(
      checkAmounts(
        contract,
        [{ stepId: 's1', name: '타일', amountAfter: 1_500_000n }],
        [{ amount: 500_000n }],
        110_000n,
      ).totalAfter,
    ).toBe(1_650_000n);
  });
});
