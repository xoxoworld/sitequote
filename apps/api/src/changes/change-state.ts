import type { ChangeAction } from '@sitequote/shared';
import type { ChangeStatus, Role } from '../generated/prisma/enums.js';
import { checkActor } from '../quotes/quote-state.js';

export type ChangeStaffAction =
  'submit' | 'approve' | 'reject' | 'send' | 'withdraw';
export type ChangeCustomerAction = 'accept' | 'decline';
export type ChangeTransitionAction = ChangeStaffAction | ChangeCustomerAction;

/** The one transition table for contract changes (stage 11). */
export const CHANGE_TRANSITIONS: Record<
  ChangeTransitionAction,
  { from: ChangeStatus; to: ChangeStatus; needsReason: boolean }
> = {
  submit: { from: 'draft', to: 'in_review', needsReason: false },
  approve: { from: 'in_review', to: 'ready_to_send', needsReason: false },
  reject: { from: 'in_review', to: 'draft', needsReason: true },
  send: { from: 'ready_to_send', to: 'sent', needsReason: false },
  withdraw: { from: 'sent', to: 'withdrawn', needsReason: false },
  accept: { from: 'sent', to: 'accepted', needsReason: false },
  decline: { from: 'sent', to: 'declined', needsReason: false },
};

/** In progress: at most one per version (a partial unique index). */
export const OPEN_CHANGE: ChangeStatus[] = [
  'draft',
  'in_review',
  'ready_to_send',
  'sent',
];

/** Who may take a staff action: the quote's rules (checkActor), the change's author as author. */
export function mayTake(
  action: ChangeStaffAction,
  actor: { id: string; role: Role },
  change: { authorId: string },
  approverCount: number,
) {
  return checkActor(action, actor, change, approverCount);
}

/** What the caller may do with the change now; the screen shows exactly these buttons. */
export function changeActions(
  status: ChangeStatus,
  actor: { id: string; role: Role },
  change: { authorId: string },
  approverCount: number,
): ChangeAction[] {
  const may = (a: ChangeStaffAction) =>
    CHANGE_TRANSITIONS[a].from === status &&
    mayTake(a, actor, change, approverCount).allowed;
  const out: ChangeAction[] = [];
  if (status === 'draft' && actor.id === change.authorId) out.push('save');
  for (const a of ['submit', 'approve', 'reject', 'send', 'withdraw'] as const)
    if (may(a)) out.push(a);
  return out;
}
