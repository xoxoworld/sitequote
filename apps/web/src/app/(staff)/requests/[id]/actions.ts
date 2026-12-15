"use server";

import { redirect } from "next/navigation";
import { api } from "@/lib/api";

/** Opens the request's quote (version 1, the caller's draft) and goes to it. */
export async function createQuote(requestId: string): Promise<void> {
  const result = await api<{ id: string }>(
    "POST",
    `/quote-requests/${requestId}/quote`,
  );
  if (result.ok) redirect(`/quotes/${result.data.id}`);
  if (result.status === 401) redirect("/login");
  // Someone else made it a moment ago: show the request, which now links to the quote.
  redirect(`/requests/${requestId}`);
}
