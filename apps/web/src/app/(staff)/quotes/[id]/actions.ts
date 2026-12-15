"use server";

import type { SaveContentBody, VersionView } from "@sitequote/shared";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { messageFor } from "@/lib/action-messages";
import { api, type ApiResult } from "@/lib/api";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Server Actions are public endpoints: only well-formed ids reach the API's URL. */
function versionPath(quoteId: string, versionNo: number): string {
  if (!UUID.test(quoteId) || !Number.isInteger(versionNo) || versionNo < 1)
    throw new Error("Invalid quote reference");
  return `/quotes/${quoteId}/versions/${versionNo}`;
}

/** Success or a 409 refreshes the page (a 409 means it is stale); returns the message to show. */
function settle(result: ApiResult<unknown>): string | null {
  if (!result.ok && result.status === 401) redirect("/login");
  if (result.ok || result.status === 409) refresh();
  return messageFor(result);
}

export async function saveContent(
  quoteId: string,
  versionNo: number,
  body: SaveContentBody,
): Promise<string | null> {
  return settle(
    await api("PUT", `${versionPath(quoteId, versionNo)}/content`, body),
  );
}

export async function moveVersion(
  quoteId: string,
  versionNo: number,
  action: "submit" | "approve" | "reject",
  reason?: string,
): Promise<string | null> {
  if (!["submit", "approve", "reject"].includes(action))
    throw new Error("Invalid action");
  const body =
    action === "reject" ? { reason: String(reason ?? "") } : undefined;
  return settle(
    await api("POST", `${versionPath(quoteId, versionNo)}/${action}`, body),
  );
}

export async function startNewVersion(quoteId: string): Promise<string | null> {
  if (!UUID.test(quoteId)) throw new Error("Invalid quote reference");
  const result = await api<VersionView>("POST", `/quotes/${quoteId}/versions`);
  if (result.ok) redirect(`/quotes/${quoteId}?v=${result.data.versionNo}`);
  return settle(result);
}

export type SendResult = {
  error: string | null;
  linkUrl?: string;
  emailed?: boolean;
};

/** Sends (or resends) the version to the customer: issues a link, and emails it when there is an address. */
export async function sendVersion(
  quoteId: string,
  versionNo: number,
  mode: "send" | "resend",
  customerEmail?: string,
): Promise<SendResult> {
  if (mode !== "send" && mode !== "resend") throw new Error("Invalid action");
  const email = String(customerEmail ?? "").trim();
  const result = await api<{ linkUrl: string; emailed: boolean }>(
    "POST",
    `${versionPath(quoteId, versionNo)}/${mode}`,
    email ? { customerEmail: email } : {},
  );
  const error = settle(result);
  return result.ok
    ? {
        error: null,
        linkUrl: result.data.linkUrl,
        emailed: result.data.emailed,
      }
    : { error };
}

/** Withdraws the version: its customer link stops working at once. */
export async function withdrawVersion(
  quoteId: string,
  versionNo: number,
): Promise<string | null> {
  return settle(
    await api("POST", `${versionPath(quoteId, versionNo)}/withdraw`),
  );
}
