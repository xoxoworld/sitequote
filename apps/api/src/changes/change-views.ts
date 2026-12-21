import type { ChangeAction, ContractChangeView } from '@sitequote/shared';
import type { ChangeStatus } from '../generated/prisma/enums.js';

const won = (v: bigint) => Number(v);

export const CHANGE_INCLUDE = {
  author: { select: { name: true } },
  lines: { orderBy: { position: 'asc' } },
  events: {
    orderBy: { createdAt: 'asc' },
    include: { actor: { select: { name: true } } },
  },
} as const;

type Row = {
  changeNo: number;
  status: ChangeStatus;
  title: string;
  supplyDelta: bigint;
  vatDelta: bigint;
  totalDelta: bigint;
  declineReason: string | null;
  decidedAt: Date | null;
  author: { name: string };
  lines: { name: string; description: string | null; amount: bigint }[];
  events: {
    action: string;
    fromStatus: ChangeStatus;
    toStatus: ChangeStatus;
    reason: string | null;
    createdAt: Date;
    actor: { name: string } | null;
  }[];
};

/** The staff view of a change; `before` is the contract it applies (or applied) to. */
export function changeView(
  c: Row,
  before: { supply: bigint; vat: bigint },
  allowedActions: ChangeAction[],
): ContractChangeView<Date> {
  const supplyAfter = before.supply + c.supplyDelta;
  const vatAfter = before.vat + c.vatDelta;
  return {
    changeNo: c.changeNo,
    status: c.status,
    title: c.title,
    authorName: c.author.name,
    lines: c.lines.map((l) => ({
      name: l.name,
      description: l.description,
      amount: won(l.amount),
    })),
    supplyDelta: won(c.supplyDelta),
    vatDelta: won(c.vatDelta),
    totalDelta: won(c.totalDelta),
    supplyAfter: won(supplyAfter),
    vatAfter: won(vatAfter),
    totalAfter: won(supplyAfter + vatAfter),
    declineReason: c.declineReason,
    decidedAt: c.decidedAt,
    allowedActions,
    events: c.events.map((e) => ({
      action: e.action,
      fromStatus: e.fromStatus,
      toStatus: e.toStatus,
      actorName: e.actor?.name ?? null,
      reason: e.reason,
      createdAt: e.createdAt,
    })),
  };
}
