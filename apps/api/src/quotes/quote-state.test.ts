import { allowedActions, checkActor, TRANSITIONS } from './quote-state.js';

const author = { id: 'author', role: 'estimator' as const };
const version = { authorId: 'author' };

describe('the quote transition table', () => {
  it.each([
    ['submit', 'draft', 'in_review', false],
    ['approve', 'in_review', 'ready_to_send', false],
    ['reject', 'in_review', 'draft', true],
    ['supersede', 'ready_to_send', 'superseded', false],
  ] as const)('%s: %s → %s', (action, from, to, needsReason) => {
    expect(TRANSITIONS[action]).toEqual({ from, to, needsReason });
  });

  it('reject needs a reason', () => {
    expect(TRANSITIONS.reject.needsReason).toBe(true);
  });

  it('only the author submits', () => {
    expect(checkActor('submit', author, version, 2)).toEqual({
      allowed: true,
      selfApproved: false,
    });
    expect(
      checkActor('submit', { id: 'x', role: 'owner' }, version, 2),
    ).toEqual({
      allowed: false,
      reason: 'not_author',
    });
  });

  it('an estimator cannot approve', () => {
    expect(
      checkActor('approve', { id: 'x', role: 'estimator' }, version, 2),
    ).toEqual({
      allowed: false,
      reason: 'role',
    });
  });

  it('an approver cannot approve their own version', () => {
    const manager = { id: 'author', role: 'manager' as const };
    expect(checkActor('approve', manager, version, 2)).toEqual({
      allowed: false,
      reason: 'own_version',
    });
    expect(checkActor('reject', manager, version, 2)).toEqual({
      allowed: false,
      reason: 'own_version',
    });
  });

  it('the only approver may approve their own version, marked selfApproved', () => {
    const owner = { id: 'author', role: 'owner' as const };
    expect(checkActor('approve', owner, version, 1)).toEqual({
      allowed: true,
      selfApproved: true,
    });
    expect(checkActor('reject', owner, version, 1)).toEqual({
      allowed: true,
      selfApproved: false,
    });
  });

  it('with two approvers, the owner cannot approve their own', () => {
    const owner = { id: 'author', role: 'owner' as const };
    expect(checkActor('approve', owner, version, 2)).toEqual({
      allowed: false,
      reason: 'own_version',
    });
  });

  it('a manager who is the only approver still cannot approve their own', () => {
    const manager = { id: 'author', role: 'manager' as const };
    expect(checkActor('approve', manager, version, 1)).toEqual({
      allowed: false,
      reason: 'own_version',
    });
  });

  it('another approver approves', () => {
    expect(
      checkActor('approve', { id: 'm', role: 'manager' }, version, 2),
    ).toEqual({
      allowed: true,
      selfApproved: false,
    });
  });

  it('any staff member may supersede', () => {
    expect(
      checkActor('supersede', { id: 'x', role: 'estimator' }, version, 2)
        .allowed,
    ).toBe(true);
  });
});

describe('allowed actions', () => {
  const draft = { status: 'draft' as const, authorId: 'author' };
  const inReview = { status: 'in_review' as const, authorId: 'author' };

  it('the author of a draft may edit and submit', () => {
    expect(
      allowedActions(draft, { id: 'author', role: 'estimator' }, 2),
    ).toEqual(['edit', 'submit']);
    expect(allowedActions(draft, { id: 'x', role: 'owner' }, 2)).toEqual([]);
  });

  it('an estimator may not approve', () => {
    expect(allowedActions(inReview, { id: 'x', role: 'estimator' }, 2)).toEqual(
      [],
    );
  });

  it('the author sees no approve on their own version', () => {
    expect(
      allowedActions(inReview, { id: 'author', role: 'manager' }, 2),
    ).toEqual([]);
  });

  it('the sole owner sees approve on their own version', () => {
    expect(
      allowedActions(inReview, { id: 'author', role: 'owner' }, 1),
    ).toEqual(['approve', 'reject']);
  });

  it('another approver sees approve and reject', () => {
    expect(allowedActions(inReview, { id: 'm', role: 'manager' }, 2)).toEqual([
      'approve',
      'reject',
    ]);
  });

  it('a superseded version allows nothing', () => {
    expect(
      allowedActions(
        { status: 'superseded', authorId: 'author' },
        { id: 'author', role: 'owner' },
        1,
      ),
    ).toEqual([]);
  });
});
