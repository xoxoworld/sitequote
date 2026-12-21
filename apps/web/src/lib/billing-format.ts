import type { BillingClaimView } from "@sitequote/shared";
import { formatWon } from "./format";

const STAFF: Record<BillingClaimView["status"], string> = {
  issued: "발행됨",
  paid: "입금 완료",
  canceled: "취소됨",
};

export const claimStatusLabel = (s: BillingClaimView["status"]) => STAFF[s];

/** The customer never sees a canceled round. */
export const customerStatusLabel = (s: "issued" | "paid") =>
  s === "paid" ? "입금 완료" : "입금 대기";

/** How much of the contract is claimed, rounded down so 100% means all of it. */
export function cumulativePercent(claimed: number, total: number): string {
  return `${total > 0 ? Math.floor((claimed * 100) / total) : 0}%`;
}

export function deductionLine(amount: number): string | null {
  return amount > 0 ? `계약금 차감 −${formatWon(amount)}` : null;
}
