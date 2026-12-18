import "server-only";
import type { PublicDeposit, PublicQuoteView } from "@sitequote/shared";
import { customerMessageFor } from "./action-messages";
import { tossFailMessage } from "./deposit";
import { publicApi } from "./public-api";

export type ConfirmOutcome =
  /** The deposit as it stands: paid, still processing (202), or after a duplicate re-read. */
  | { kind: "deposit"; deposit: PublicDeposit }
  | { kind: "failed"; message: string };

const CONFIRM_FAILED = "결제를 확인하지 못했습니다. 잠시 뒤 새로고침해 주세요.";

/**
 * Asks the API to confirm the payment Toss just approved. Safe to repeat (the API is idempotent),
 * so a refreshed success page shows the same result. A duplicate (the version was already paid by
 * another order) is not an error for the customer: the link is re-read and its payment shown.
 */
export async function confirmDeposit(
  token: string,
  body: { paymentKey: string; orderId: string; amount: number },
): Promise<ConfirmOutcome> {
  const base = `/public/links/${token}`;
  const result = await publicApi<PublicDeposit>("POST", `${base}/payment/confirm`, body);
  if (result.ok) return { kind: "deposit", deposit: result.data };
  if (result.status === 400 && result.code === "DUPLICATE_PAYMENT") {
    const view = await publicApi<PublicQuoteView>("GET", base);
    if (view.ok && view.data.payment) return { kind: "deposit", deposit: view.data.payment };
    return { kind: "failed", message: CONFIRM_FAILED };
  }
  if (result.status === 400) return { kind: "failed", message: tossFailMessage(result.code ?? null) };
  if (result.status === 404) return { kind: "failed", message: customerMessageFor(result) ?? CONFIRM_FAILED };
  return { kind: "failed", message: CONFIRM_FAILED };
}
