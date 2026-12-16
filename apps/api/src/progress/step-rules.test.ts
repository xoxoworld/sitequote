import { applyStepPatch, overallPercent } from './step-rules.js';

describe('applyStepPatch', () => {
  it('done makes percent 100, pending makes it 0', () => {
    expect(
      applyStepPatch({ status: 'pending', percent: 0 }, { status: 'done' }),
    ).toEqual({ status: 'done', percent: 100 });
    expect(
      applyStepPatch({ status: 'done', percent: 100 }, { status: 'pending' }),
    ).toEqual({ status: 'pending', percent: 0 });
  });

  it('percent is set while in progress', () => {
    expect(
      applyStepPatch({ status: 'in_progress', percent: 40 }, { percent: 60 }),
    ).toEqual({ status: 'in_progress', percent: 60 });
    expect(
      applyStepPatch(
        { status: 'pending', percent: 0 },
        { status: 'in_progress', percent: 30 },
      ),
    ).toEqual({ status: 'in_progress', percent: 30 });
  });

  it('percent outside in progress is refused', () => {
    expect(
      applyStepPatch({ status: 'pending', percent: 0 }, { percent: 30 }),
    ).toBe('percent_not_in_progress');
    expect(
      applyStepPatch(
        { status: 'in_progress', percent: 40 },
        { status: 'done', percent: 50 },
      ),
    ).toBe('percent_not_in_progress');
  });

  it('no status or percent leaves both as they are', () => {
    expect(applyStepPatch({ status: 'in_progress', percent: 40 }, {})).toEqual({
      status: 'in_progress',
      percent: 40,
    });
  });
});

describe('overallPercent', () => {
  it('is the rounded mean, 0 without steps', () => {
    expect(overallPercent([])).toBe(0);
    expect(overallPercent([100, 0, 50])).toBe(50);
    expect(overallPercent([33, 34])).toBe(34);
  });
});
