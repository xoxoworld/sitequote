"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { messageFor } from "@/lib/action-messages";
import { api, type ApiResult } from "@/lib/api";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Server Actions are public endpoints: only well-formed ids reach the API's URL. */
function billingPath(quoteId: string, versionNo: number, claimId?: string): string {
  if (!UUID.test(quoteId) || !Number.isInteger(versionNo) || versionNo < 1) throw new Error("Invalid quote reference");
  if (claimId !== undefined && !UUID.test(claimId)) throw new Error("Invalid claim reference");
  const base = `/quotes/${quoteId}/versions/${versionNo}/billing/claims`;
  return claimId ? `${base}/${claimId}` : base;
}

/** Success or a 409 (the page is stale) refreshes the page; returns the message to show. */
function settle(result: ApiResult<unknown>): string | null {
  if (!result.ok && result.status === 401) redirect("/login");
  if (result.ok || result.status === 409) refresh();
  return messageFor(result);
}

/** `key` is a UUID made when the confirm opened: a double click or a retry is the same round. */
export async function createClaim(quoteId: string, versionNo: number, key: string): Promise<string | null> {
  if (!UUID.test(key)) throw new Error("Invalid claim key");
  return settle(await api("POST", billingPath(quoteId, versionNo), undefined, { "idempotency-key": key }));
}

export async function markClaimPaid(quoteId: string, versionNo: number, claimId: string): Promise<string | null> {
  return settle(await api("POST", `${billingPath(quoteId, versionNo, claimId)}/paid`));
}

export async function cancelClaim(
  quoteId: string,
  versionNo: number,
  claimId: string,
  reason: string,
): Promise<string | null> {
  const text = reason.trim();
  if (text === "" || text.length > 200) return "취소 사유를 200자 이내로 적어 주세요.";
  return settle(await api("POST", `${billingPath(quoteId, versionNo, claimId)}/cancel`, { reason: text }));
}
