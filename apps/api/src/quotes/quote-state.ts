import type { QuoteStatus, Role } from '../generated/prisma/enums.js';

/** Stage 4 adds send, accept, request_changes, decline, expire, withdraw and resend. */
export type QuoteAction = 'submit' | 'approve' | 'reject' | 'supersede';

/** The one transition table: every status change goes through a row here. */
export const TRANSITIONS: Record<
  QuoteAction,
  { from: QuoteStatus; to: QuoteStatus; needsReason: boolean }
> = {
  submit: { from: 'draft', to: 'in_review', needsReason: false },
  approve: { from: 'in_review', to: 'ready_to_send', needsReason: false },
  reject: { from: 'in_review', to: 'draft', needsReason: true },
  supersede: { from: 'ready_to_send', to: 'superseded', needsReason: false },
};

export type ActorCheck =
  | { allowed: true; selfApproved: boolean }
  | { allowed: false; reason: 'not_author' | 'role' | 'own_version' };

const APPROVER_ROLES: Role[] = ['owner', 'manager'];

/**
 * Who may take an action on a version. `approverCount` is the company's owners plus managers:
 * when the owner is the only one, they may approve (and reject) their own version, and an
 * approval is recorded as selfApproved.
 */
export function checkActor(
  action: QuoteAction,
  actor: { id: string; role: Role },
  version: { authorId: string },
  approverCount: number,
): ActorCheck {
  const isAuthor = actor.id === version.authorId;
  switch (action) {
    case 'submit':
      return isAuthor
        ? { allowed: true, selfApproved: false }
        : { allowed: false, reason: 'not_author' };
    case 'approve':
    case 'reject': {
      if (!APPROVER_ROLES.includes(actor.role))
        return { allowed: false, reason: 'role' };
      if (!isAuthor) return { allowed: true, selfApproved: false };
      if (actor.role === 'owner' && approverCount === 1) {
        return { allowed: true, selfApproved: action === 'approve' };
      }
      return { allowed: false, reason: 'own_version' };
    }
    case 'supersede':
      return { allowed: true, selfApproved: false };
  }
}
