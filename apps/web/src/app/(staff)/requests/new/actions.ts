"use server";

import type { QuoteRequestView } from "@sitequote/shared";
import { redirect } from "next/navigation";
import { demoMessage } from "@/lib/action-messages";
import { api } from "@/lib/api";

const REQUEST_FIELDS = ["customerName", "customerPhone", "customerEmail", "region", "category", "description"] as const;
export type RequestFormState = { error: string | null; values: Record<string, string> };

/** Creates the request; on failure returns the API's message and the typed values. */
export async function createRequest(_prev: RequestFormState, form: FormData): Promise<RequestFormState> {
  const values = Object.fromEntries(REQUEST_FIELDS.map((k) => [k, String(form.get(k) ?? "").trim()]));
  const body = { ...values, customerEmail: values.customerEmail || undefined };
  const result = await api<QuoteRequestView>("POST", "/quote-requests", body);
  if (!result.ok) {
    if (result.status === 401) redirect("/login");
    return {
      error: demoMessage(result.message) ?? requestError(result.message),
      values,
    };
  }
  redirect(`/requests/${result.data.id}`);
}

function requestError(message: string): string {
  if (message.startsWith("customerPhone")) return "전화번호를 확인하세요. 예: 010-1234-5678";
  if (message.startsWith("customerEmail")) return "이메일 형식을 확인하세요.";
  return `입력을 확인하세요. (${message})`;
}
