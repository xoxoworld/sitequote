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
  validUntil: Date;
  subtotal: bigint;
  vat: bigint;
  total: bigint;
  createdAt: Date;
};

export function versionSummary(v: VersionRow) {
  return {
    versionNo: v.versionNo,
    status: v.status,
    authorId: v.authorId,
    validUntil: isoDate(v.validUntil),
    subtotal: won(v.subtotal),
    vat: won(v.vat),
    total: won(v.total),
    createdAt: v.createdAt,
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
