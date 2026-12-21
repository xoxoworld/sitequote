import type { NotificationKind } from '../generated/prisma/enums.js';
import type { QuoteAction } from '../quotes/quote-state.js';

const KINDS: Partial<Record<QuoteAction, NotificationKind>> = {
  submit: 'submitted',
  approve: 'approved',
  reject: 'rejected',
  accept: 'customer_accepted',
  request_changes: 'customer_requested_changes',
  decline: 'customer_declined',
};

/** The notification a transition makes, or null when it makes none (spec §4.5). */
export function kindFor(action: QuoteAction): NotificationKind | null {
  return KINDS[action] ?? null;
}

/**
 * Who hears about a transition: a submit goes to the reviewers (owners and managers), an
 * internal decision to the author, a customer decision to the author and the approver. Never
 * the actor, and each person once.
 */
export function pickRecipients(input: {
  action: QuoteAction;
  actorId: string | null;
  authorId: string;
  approverId: string | null;
  reviewers: string[];
}): string[] {
  const kind = kindFor(input.action);
  if (!kind) return [];
  const candidates =
    kind === 'submitted'
      ? input.reviewers
      : kind === 'approved' || kind === 'rejected'
        ? [input.authorId]
        : [input.authorId, input.approverId];
  const picked = new Set<string>();
  for (const id of candidates) {
    if (id && id !== input.actorId) picked.add(id);
  }
  return [...picked];
}

/**
 * Who hears about a deposit payment or refund (stage 9): the author and the approver, as for a
 * customer decision. Never the actor (the staff member who refunded), and each person once.
 */
export function paymentRecipients(input: {
  authorId: string;
  approverId: string | null;
  actorId: string | null;
}): string[] {
  const picked = new Set<string>();
  for (const id of [input.authorId, input.approverId]) {
    if (id && id !== input.actorId) picked.add(id);
  }
  return [...picked];
}

/**
 * Who hears about a contract change (stage 11): a submit goes to the reviewers, an internal
 * decision to the author, a customer decision to the author and the reviewers. Never the actor.
 */
export function changeRecipients(input: {
  kind: NotificationKind;
  actorId: string | null;
  authorId: string;
  reviewers: string[];
}): string[] {
  const candidates =
    input.kind === 'change_submitted'
      ? input.reviewers
      : input.kind === 'change_approved' || input.kind === 'change_rejected'
        ? [input.authorId]
        : [input.authorId, ...input.reviewers];
  return [...new Set(candidates)].filter((id) => id !== input.actorId);
}
