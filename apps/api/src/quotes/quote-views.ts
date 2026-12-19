import type { DepositView, VersionSummary } from '@sitequote/shared';
import type { QuoteStatus } from '../generated/prisma/enums.js';

/** Statuses of a version still in play; at most one per quote (stage 3a, task 6). */
export const LIVE_STATUSES: QuoteStatus[] = [
  'draft',
  'in_review',
  'ready_to_send',
  'sent',
];

/** BigInt won as a JSON number: exact, since totals are capped at one trillion. */
export const won = (v: bigint) => Number(v);

export const isoDate = (d: Date) => d.toISOString().slice(0, 10);

type VersionRow = {
  versionNo: number;
  status: QuoteStatus;
  authorId: string;
  author: { id: string; name: string };
  validUntil: Date;
  subtotal: bigint;
  vat: bigint;
  total: bigint;
  createdAt: Date;
};

/** `deposit`: the staff view of an accepted version's deposit (null for any other). */
export function versionSummary(
  v: VersionRow,
  deposit: DepositView<Date> | null = null,
): VersionSummary<Date> {
  return {
    versionNo: v.versionNo,
    status: v.status,
    authorId: v.authorId,
    author: v.author,
    validUntil: isoDate(v.validUntil),
    subtotal: won(v.subtotal),
    vat: won(v.vat),
    total: won(v.total),
    createdAt: v.createdAt,
    deposit,
  };
}

type ItemRow = {
  position: number;
  name: string;
  spec: string | null;
  unit: string;
  quantity: { toString(): string };
  unitPrice: bigint;
  amount: bigint;
  note: string | null;
};

export function itemView(i: ItemRow) {
  return {
    position: i.position,
    name: i.name,
    spec: i.spec,
    unit: i.unit,
    quantity: i.quantity.toString(),
    unitPrice: won(i.unitPrice),
    amount: won(i.amount),
    note: i.note,
  };
}

type TransitionRow = {
  action: string;
  fromStatus: QuoteStatus;
  toStatus: QuoteStatus;
  actor: { id: string; name: string } | null;
  reason: string | null;
  selfApproved: boolean;
  createdAt: Date;
};

/** One history row; actor is null when the customer acted. */
export function historyView(t: TransitionRow) {
  return {
    action: t.action,
    fromStatus: t.fromStatus,
    toStatus: t.toStatus,
    actor: t.actor,
    reason: t.reason,
    selfApproved: t.selfApproved,
    createdAt: t.createdAt,
  };
}
