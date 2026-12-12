import { checkActor, TRANSITIONS } from './quote-state.js';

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
