import { CHANGE_TRANSITIONS, changeActions } from './change-state.js';

describe('change transitions', () => {
  it.each([
    ['submit', 'draft', 'in_review'],
    ['approve', 'in_review', 'ready_to_send'],
    ['reject', 'in_review', 'draft'],
    ['send', 'ready_to_send', 'sent'],
    ['accept', 'sent', 'accepted'],
    ['decline', 'sent', 'declined'],
  ] as const)('%s goes %s → %s', (action, from, to) => {
    expect(CHANGE_TRANSITIONS[action]).toMatchObject({
      from: [from],
      to,
    });
  });

  it('withdraw ends a change from any step before the decision', () => {
    expect(CHANGE_TRANSITIONS.withdraw).toMatchObject({
      from: ['draft', 'in_review', 'ready_to_send', 'sent'],
      to: 'withdrawn',
    });
  });

  it('only a rejection needs a reason', () => {
    expect(
      Object.entries(CHANGE_TRANSITIONS)
        .filter(([, t]) => t.needsReason)
        .map(([a]) => a),
    ).toEqual(['reject']);
  });
});

describe('changeActions', () => {
  const author = { id: 'a', role: 'estimator' as const };
  const manager = { id: 'm', role: 'manager' as const };
  const change = { authorId: 'a' };

  it('the author edits and submits a draft', () => {
    expect(changeActions('draft', author, change, 2)).toEqual([
      'save',
      'submit',
      'withdraw',
    ]);
    expect(changeActions('draft', manager, change, 2)).toEqual(['withdraw']);
  });

  it('a manager approves, rejects, sends and withdraws', () => {
    expect(changeActions('in_review', manager, change, 2)).toEqual([
      'approve',
      'reject',
      'withdraw',
    ]);
    expect(changeActions('in_review', author, change, 2)).toEqual([]);
    expect(changeActions('ready_to_send', manager, change, 2)).toEqual([
      'send',
      'withdraw',
    ]);
    expect(changeActions('sent', manager, change, 2)).toEqual(['withdraw']);
  });

  it('a sole owner may review their own change', () => {
    const owner = { id: 'a', role: 'owner' as const };
    expect(changeActions('in_review', owner, change, 1)).toEqual([
      'approve',
      'reject',
      'withdraw',
    ]);
    expect(changeActions('in_review', owner, change, 2)).toEqual(['withdraw']);
  });

  it('a finished change offers nothing', () => {
    for (const s of ['accepted', 'declined', 'withdrawn'] as const)
      expect(changeActions(s, manager, change, 2)).toEqual([]);
  });
});
