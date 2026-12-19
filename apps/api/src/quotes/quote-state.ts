import type { VersionAction } from '@sitequote/shared';
import type { QuoteStatus, Role } from '../generated/prisma/enums.js';

/** Staff take these; checkActor says who. */
export type StaffAction =
  'submit' | 'approve' | 'reject' | 'send' | 'withdraw' | 'resend';
/** The customer takes these through the link, without signing in. */
export type CustomerAction = 'accept' | 'request_changes' | 'decline';
/** The server takes these: a newer version, or validity passing. */
export type SystemAction = 'supersede' | 'expire';
export type QuoteAction = StaffAction | CustomerAction | SystemAction;

export type Transition = {
  from: QuoteStatus | QuoteStatus[];
  to: QuoteStatus;
  needsReason: boolean;
};

/** The one transition table: every status change goes through a row here. */
export const TRANSITIONS: Record<QuoteAction, Transition> = {
  submit: { from: 'draft', to: 'in_review', needsReason: false },
  approve: { from: 'in_review', to: 'ready_to_send', needsReason: false },
  reject: { from: 'in_review', to: 'draft', needsReason: true },
  // A withdrawn version is superseded too, so it can never be resent once a newer one exists.
  supersede: {
    from: ['ready_to_send', 'withdrawn'],
    to: 'superseded',
    needsReason: false,
  },
  send: { from: 'ready_to_send', to: 'sent', needsReason: false },
  withdraw: { from: 'sent', to: 'withdrawn', needsReason: false },
  resend: { from: 'withdrawn', to: 'sent', needsReason: false },
  accept: { from: 'sent', to: 'accepted', needsReason: false },
  request_changes: {
    from: 'sent',
    to: 'changes_requested',
    needsReason: true,
  },
  decline: { from: 'sent', to: 'declined', needsReason: true },
  expire: { from: 'sent', to: 'expired', needsReason: false },
};

/** The statuses a transition may start from, as a list. */
export function fromStatuses(action: QuoteAction): QuoteStatus[] {
  const { from } = TRANSITIONS[action];
  return Array.isArray(from) ? from : [from];
}

/** The latest version's statuses a new version may start from (§4.2). */
const NEW_VERSION_FROM: QuoteStatus[] = [
  'ready_to_send',
  'withdrawn',
  'changes_requested',
  'expired',
];

export function canStartNewVersionFrom(status: QuoteStatus): boolean {
  return NEW_VERSION_FROM.includes(status);
}

export type ActorCheck =
  | { allowed: true; selfApproved: boolean }
  | { allowed: false; reason: 'not_author' | 'role' | 'own_version' };

const APPROVER_ROLES: Role[] = ['owner', 'manager'];

/**
 * Who may take a staff action on a version. `approverCount` is the company's owners plus
 * managers: when the owner is the only one, they may approve (and reject) their own version,
 * and an approval is recorded as selfApproved. Sending, withdrawing and resending belong to
 * the approvers.
 */
export function checkActor(
  action: StaffAction | 'supersede',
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
    case 'send':
    case 'withdraw':
    case 'resend':
      return APPROVER_ROLES.includes(actor.role)
        ? { allowed: true, selfApproved: false }
        : { allowed: false, reason: 'role' };
    case 'supersede':
      return { allowed: true, selfApproved: false };
  }
}

/** A version can go to the customer only through its last valid day (Seoul). */
function stillValid(version: { validUntil?: string }, today?: string): boolean {
  return (
    version.validUntil !== undefined &&
    today !== undefined &&
    version.validUntil >= today
  );
}

/**
 * What the caller may do with this version now; the screen shows exactly these buttons.
 * `today` is the Seoul date (YYYY-MM-DD): a withdrawn version can be resent only while valid.
 * `refundable`: an accepted version's deposit is paid, has a balance and no refund in flight.
 */
export function allowedActions(
  version: { status: QuoteStatus; authorId: string; validUntil?: string },
  actor: { id: string; role: Role },
  approverCount: number,
  today?: string,
  refundable = false,
): VersionAction[] {
  const approver = APPROVER_ROLES.includes(actor.role);
  switch (version.status) {
    case 'draft':
      return actor.id === version.authorId ? ['edit', 'submit'] : [];
    case 'in_review':
      return (['approve', 'reject'] as const).filter(
        (action) => checkActor(action, actor, version, approverCount).allowed,
      );
    case 'ready_to_send':
      return approver && stillValid(version, today) ? ['send'] : [];
    case 'sent':
      return approver ? ['withdraw'] : [];
    case 'withdrawn':
      return approver && stillValid(version, today) ? ['resend'] : [];
    case 'accepted':
      return approver && refundable ? ['refund'] : [];
    default:
      return [];
  }
}
