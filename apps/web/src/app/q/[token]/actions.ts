"use server";

import { DECLINE_REASONS, type DeclineReason, type PaymentOrder } from "@sitequote/shared";
import { refresh } from "next/cache";
import { customerMessageFor } from "@/lib/action-messages";
import type { ApiResult } from "@/lib/api";
import { fetchApiAwake } from "@/lib/awake";
import { PROCESSING_COPY } from "@/lib/deposit";
import { isLinkToken } from "@/lib/link-token";
import { publicApi } from "@/lib/public-api";
import { apiUrl } from "@/lib/server-env";

/** Server Actions are public endpoints: only a well-formed token reaches the API's URL. */
function linkPath(token: string, action: string): string {
  if (!isLinkToken(token)) throw new Error("Invalid link");
  return `/public/links/${token}/${action}`;
}

/**
 * Sends a decision; returns the message to show. Success or a 409 (someone decided first)
 * refreshes the page. A server that fell asleep while the customer read is asked first, so the
 * customer hears it in seconds and a decision never hangs half sent.
 */
async function decide(path: string, body?: unknown, conflict?: string): Promise<string | null> {
  if (!(await fetchApiAwake(apiUrl()))) return "서버를 깨우는 중입니다. 1분쯤 뒤에 다시 눌러 주세요.";
  const result: ApiResult<unknown> = await publicApi("POST", path, body);
  if (result.ok || result.status === 409) refresh();
  if (conflict && !result.ok && result.status === 409) return conflict;
  return customerMessageFor(result);
}

export async function acceptQuote(token: string): Promise<string | null> {
  return decide(linkPath(token, "accept"));
}

export async function requestChanges(token: string, reason: string): Promise<string | null> {
  const text = String(reason ?? "").trim();
  if (text.length < 1 || text.length > 1000) return "수정할 내용을 1,000자 이내로 적어 주세요.";
  return decide(linkPath(token, "request-changes"), { reason: text });
}

export async function declineQuote(token: string, reason: string, detail?: string): Promise<string | null> {
  if (!DECLINE_REASONS.includes(reason as DeclineReason)) return "거절 사유를 골라 주세요.";
  const text = String(detail ?? "").trim();
  if (reason === "other" && (text.length < 1 || text.length > 500)) return "기타 사유를 500자 이내로 적어 주세요.";
  return decide(linkPath(token, "decline"), reason === "other" ? { reason, detail: text } : { reason });
}

const CHANGE_CONFLICT = "업체가 회수했거나 이미 처리된 변경 견적이라 반영하지 못했습니다. 화면을 새로 고쳤습니다.";

function changePath(token: string, changeNo: number, action: "accept" | "decline"): string {
  if (!Number.isInteger(changeNo) || changeNo < 1) throw new Error("Invalid change");
  return linkPath(token, `changes/${changeNo}/${action}`);
}

export async function acceptChange(token: string, changeNo: number): Promise<string | null> {
  return decide(changePath(token, changeNo, "accept"), undefined, CHANGE_CONFLICT);
}

export async function declineChange(token: string, changeNo: number, reason: string): Promise<string | null> {
  const text = String(reason ?? "").trim();
  if (text.length > 200) return "거절 사유는 200자 이내로 적어 주세요.";
  return decide(changePath(token, changeNo, "decline"), text ? { reason: text } : {}, CHANGE_CONFLICT);
}

/**
 * Opens (or reuses) the deposit order the Toss window needs. A payment being confirmed or already
 * done is not an error to retry: the first is said plainly, the second refreshes the page.
 */
export async function startDepositPayment(token: string): Promise<PaymentOrder | { error: string }> {
  const path = linkPath(token, "payment");
  if (!(await fetchApiAwake(apiUrl()))) return { error: "서버를 깨우는 중입니다. 1분쯤 뒤에 다시 눌러 주세요." };
  const result = await publicApi<PaymentOrder>("POST", path);
  if (result.ok) return result.data;
  if (result.status === 409 && result.code === "PAYMENT_PROCESSING") return { error: PROCESSING_COPY };
  if (result.status === 409 && result.code === "PAYMENT_DONE") {
    refresh();
    return { error: "이미 결제되었습니다. 화면을 새로 고쳤습니다." };
  }
  if (result.status === 404) return { error: "지금은 계약금을 결제할 수 없습니다." };
  return { error: customerMessageFor(result) ?? "처리하지 못했습니다. 잠시 후 다시 시도해 주세요." };
}
