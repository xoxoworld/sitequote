"use server";

import type { CreatedIntegrationKey } from "@sitequote/shared";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { messageFor } from "@/lib/action-messages";
import { api } from "@/lib/api";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CreateKeyState = {
  error: string | null;
  /** The new key, shown this once. */
  created: { name: string; key: string } | null;
};

export async function createKey(_prev: CreateKeyState, form: FormData): Promise<CreateKeyState> {
  const name = String(form.get("name") ?? "").trim();
  const result = await api<CreatedIntegrationKey>("POST", "/integration-keys", { name });
  if (!result.ok) {
    if (result.status === 401) redirect("/login");
    return { error: result.status === 400 ? "이름은 1~50자로 입력하세요." : messageFor(result), created: null };
  }
  refresh();
  return { error: null, created: { name: result.data.name, key: result.data.key } };
}

/** Server Actions are public endpoints: only a well-formed id reaches the API's URL. */
export async function revokeKey(id: string): Promise<string | null> {
  if (!UUID.test(id)) throw new Error("Invalid key reference");
  const result = await api("POST", `/integration-keys/${id}/revoke`);
  if (!result.ok && result.status === 401) redirect("/login");
  if (result.ok) refresh();
  return messageFor(result);
}
