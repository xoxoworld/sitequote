import { kindFor, paymentRecipients, pickRecipients } from './recipients.js';

const reviewers = ['owner', 'manager'];
const base = { authorId: 'est', approverId: null, reviewers };

describe('kindFor', () => {
  it.each([
    ['submit', 'submitted'],
    ['approve', 'approved'],
    ['reject', 'rejected'],
    ['accept', 'customer_accepted'],
    ['request_changes', 'customer_requested_changes'],
    ['decline', 'customer_declined'],
  ] as const)('%s → %s', (action, kind) => {
    expect(kindFor(action)).toBe(kind);
  });

  it.each(['send', 'withdraw', 'resend', 'supersede', 'expire'] as const)(
    '%s notifies no one',
    (action) => {
      expect(kindFor(action)).toBeNull();
    },
  );
});

describe('pickRecipients', () => {
  it('a submit goes to every owner and manager', () => {
    expect(
      pickRecipients({ ...base, action: 'submit', actorId: 'est' }),
    ).toEqual(['owner', 'manager']);
  });

  it('never to the actor', () => {
    expect(
      pickRecipients({
        ...base,
        authorId: 'owner',
        action: 'submit',
        actorId: 'owner',
      }),
    ).toEqual(['manager']);
  });

  it('an approval or a rejection goes to the author', () => {
    for (const action of ['approve', 'reject'] as const) {
      expect(pickRecipients({ ...base, action, actorId: 'manager' })).toEqual([
        'est',
      ]);
    }
  });

  it('an owner approving their own version notifies no one', () => {
    expect(
      pickRecipients({
        ...base,
        authorId: 'owner',
        action: 'approve',
        actorId: 'owner',
      }),
    ).toEqual([]);
  });

  it('a customer decision goes to the author and the approver', () => {
    expect(
      pickRecipients({
        ...base,
        approverId: 'manager',
        action: 'accept',
        actorId: null,
      }),
    ).toEqual(['est', 'manager']);
  });

  it('one entry when the author also approved', () => {
    expect(
      pickRecipients({
        ...base,
        authorId: 'owner',
        approverId: 'owner',
        action: 'decline',
        actorId: null,
      }),
    ).toEqual(['owner']);
  });

  it('nothing for actions without a notification', () => {
    expect(
      pickRecipients({ ...base, action: 'send', actorId: 'manager' }),
    ).toEqual([]);
  });
});

describe('paymentRecipients', () => {
  it('goes to the author and the approver', () => {
    expect(
      paymentRecipients({ authorId: 'est', approverId: 'mgr', actorId: null }),
    ).toEqual(['est', 'mgr']);
  });

  it('never to the actor, and each person once', () => {
    expect(
      paymentRecipients({ authorId: 'mgr', approverId: 'mgr', actorId: null }),
    ).toEqual(['mgr']);
    expect(
      paymentRecipients({ authorId: 'est', approverId: 'mgr', actorId: 'mgr' }),
    ).toEqual(['est']);
    expect(
      paymentRecipients({ authorId: 'est', approverId: null, actorId: null }),
    ).toEqual(['est']);
  });
});
