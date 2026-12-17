"use server";

import { DECLINE_REASONS, type DeclineReason } from "@sitequote/shared";
import { refresh } from "next/cache";
import { customerMessageFor } from "@/lib/action-messages";
import type { ApiResult } from "@/lib/api";
import { fetchApiAwake } from "@/lib/awake";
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
async function decide(path: string, body?: unknown): Promise<string | null> {
  if (!(await fetchApiAwake(apiUrl()))) return "서버를 깨우는 중입니다. 1분쯤 뒤에 다시 눌러 주세요.";
  const result: ApiResult<unknown> = await publicApi("POST", path, body);
  if (result.ok || result.status === 409) refresh();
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
