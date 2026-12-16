"use server";

import type { PatchStepBody } from "@sitequote/shared";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { progressMessageFor } from "@/lib/action-messages";
import { api, type ApiResult } from "@/lib/api";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Server Actions are public endpoints: only well-formed ids reach the API's URL. */
function id(value: string): string {
  if (!UUID.test(value)) throw new Error("Invalid reference");
  return value;
}

/** Success, a 409 or a 404 refreshes the page (both mean it is stale); returns the message to show. */
function settle(result: ApiResult<unknown>): string | null {
  if (!result.ok && result.status === 401) redirect("/login");
  if (result.ok || result.status === 409 || result.status === 404) refresh();
  return progressMessageFor(result);
}

const FIELDS = [
  "name",
  "startDate",
  "endDate",
  "status",
  "percent",
  "memo",
] as const;

export async function saveStep(
  stepId: string,
  patch: PatchStepBody,
): Promise<string | null> {
  // Only the known fields go on; the API validates each of them again.
  const body = Object.fromEntries(
    FIELDS.filter((f) => f in patch).map((f) => [f, patch[f]]),
  );
  return settle(await api("PATCH", `/progress/steps/${id(stepId)}`, body));
}

export async function addStep(
  quoteId: string,
  name: string,
): Promise<string | null> {
  return settle(
    await api("POST", `/quotes/${id(quoteId)}/progress/steps`, {
      name: String(name),
    }),
  );
}

export async function deleteStep(stepId: string): Promise<string | null> {
  return settle(await api("DELETE", `/progress/steps/${id(stepId)}`));
}

export async function reorderSteps(
  quoteId: string,
  stepIds: string[],
): Promise<string | null> {
  return settle(
    await api("PUT", `/quotes/${id(quoteId)}/progress/order`, {
      stepIds: stepIds.map(id),
    }),
  );
}

export async function deletePhoto(photoId: string): Promise<string | null> {
  return settle(await api("DELETE", `/progress/photos/${id(photoId)}`));
}
