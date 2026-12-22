"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { messageFor } from "@/lib/action-messages";
import { api, type ApiResult } from "@/lib/api";
import type { ChangeBody } from "@/lib/change-format";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MOVES = ["submit", "approve", "reject", "send", "withdraw"] as const;
export type ChangeMove = (typeof MOVES)[number];

/** Server Actions are public endpoints: only well-formed ids reach the API's URL. */
function changePath(quoteId: string, versionNo: number, changeNo?: number): string {
  if (!UUID.test(quoteId) || !Number.isInteger(versionNo) || versionNo < 1) throw new Error("Invalid quote reference");
  const base = `/quotes/${quoteId}/versions/${versionNo}/changes`;
  if (changeNo === undefined) return base;
  if (!Number.isInteger(changeNo) || changeNo < 1) throw new Error("Invalid change reference");
  return `${base}/${changeNo}`;
}

/** Success or a 409 (the page is stale) refreshes the page; returns the message to show. */
function settle(result: ApiResult<unknown>): string | null {
  if (!result.ok && result.status === 401) redirect("/login");
  if (result.ok || result.status === 409) refresh();
  return messageFor(result);
}

/** Starts a change with its lines, or saves the draft `changeNo`. */
export async function saveChange(
  quoteId: string,
  versionNo: number,
  changeNo: number | null,
  body: ChangeBody,
): Promise<string | null> {
  return settle(
    changeNo === null
      ? await api("POST", changePath(quoteId, versionNo), body)
      : await api("PUT", changePath(quoteId, versionNo, changeNo), body),
  );
}

export async function moveChange(
  quoteId: string,
  versionNo: number,
  changeNo: number,
  action: ChangeMove,
  reason?: string,
): Promise<string | null> {
  if (!MOVES.includes(action)) throw new Error("Invalid action");
  const text = String(reason ?? "").trim();
  if (action === "reject" && (text === "" || text.length > 200)) return "반려 사유를 200자 이내로 적어 주세요.";
  return settle(
    await api(
      "POST",
      `${changePath(quoteId, versionNo, changeNo)}/${action}`,
      action === "reject" ? { reason: text } : undefined,
    ),
  );
}
