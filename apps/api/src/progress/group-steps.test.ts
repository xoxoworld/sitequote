import { groupStepAmounts, groupSteps } from './group-steps.js';

describe('groupSteps', () => {
  it('one step per trade name, in order of first appearance, names trimmed', () => {
    expect(groupSteps(['철거', '타일', ' 타일 ', '도배', '철거'])).toEqual([
      '철거',
      '타일',
      '도배',
    ]);
  });

  it('only exact names group: no fuzzy match', () => {
    expect(groupSteps(['타일', '타일 시공'])).toEqual(['타일', '타일 시공']);
  });

  it('no items, no steps', () => {
    expect(groupSteps([])).toEqual([]);
  });
});

describe('groupStepAmounts', () => {
  it('a name that is only spaces makes no step', () => {
    expect(
      groupStepAmounts([
        { name: '   ', amount: 100n },
        { name: '철거', amount: 20n },
      ]),
    ).toEqual([{ name: '철거', amount: 20n }]);
  });

  it('sums each trade name’s amounts, in groupSteps order', () => {
    expect(
      groupStepAmounts([
        { name: ' 철거 ', amount: 100n },
        { name: '골조', amount: 50n },
        { name: '철거', amount: 20n },
      ]),
    ).toEqual([
      { name: '철거', amount: 120n },
      { name: '골조', amount: 50n },
    ]);
  });
});
