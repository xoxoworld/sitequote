import type { PublicDepositStatus } from "@sitequote/shared";

const LABELS: Record<PublicDepositStatus, string> = {
  unpaid: "결제 대기",
  processing: "결제 확인 중",
  paid: "결제 완료",
  partially_refunded: "일부 환불",
  refunded: "환불 완료",
};

export const PROCESSING_COPY =
  "결제를 확인하고 있습니다. 잠시 뒤 새로고침해 주세요.";
export const TEST_PAYMENT_NOTE =
  "테스트 결제입니다. 실제로 돈이 나가지 않습니다.";

export function depositLabel(status: PublicDepositStatus): string {
  return LABELS[status];
}

/** What the customer reads after Toss sent them back to the fail page. */
export function tossFailMessage(code: string | null): string {
  return code === "PAY_PROCESS_CANCELED" || code === "USER_CANCEL"
    ? "결제를 취소했습니다."
    : "결제하지 못했습니다. 다시 시도해 주세요.";
}

/** What the customer reads when the Toss SDK threw: its `code` says cancelled or failed. */
export function tossWindowMessage(error: unknown): string {
  const code =
    typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
      ? error.code
      : null;
  return code ? tossFailMessage(code) : "결제창을 열지 못했습니다. 다시 시도해 주세요.";
}

/** What a staff refund was last submitted with, and the Idempotency-Key it carried. */
export type RefundAttempt = { amount: number; reason: string; key: string };

/**
 * The key for a refund submit: the last key again when the body is unchanged (a retry after a
 * lost answer must not refund twice), a new one when it changed (the API refuses one key with
 * another body).
 */
export function refundKey(
  last: RefundAttempt | null,
  amount: number,
  reason: string,
  make: () => string,
): string {
  return last && last.amount === amount && last.reason === reason ? last.key : make();
}
