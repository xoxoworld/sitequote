import { DECLINE_REASON_LABELS, type DeclineReason } from "@sitequote/shared";

/** A history reason as people read it: the customer's decline codes become their labels. */
export function historyReason(
  action: string,
  reason: string | null,
): string | null {
  if (reason === null || action !== "decline") return reason;
  if (reason.startsWith("other: "))
    return `${DECLINE_REASON_LABELS.other}: ${reason.slice(7)}`;
  return DECLINE_REASON_LABELS[reason as DeclineReason] ?? reason;
}

/** Who made a change: a staff member, the customer (no account), or the expiry sweep. */
export function historyActor(
  action: string,
  actor: { id: string; name: string } | null,
): string {
  if (actor) return actor.name;
  return action === "expire" ? "자동 만료" : "고객";
}
