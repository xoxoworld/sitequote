import type { PublicProgressView } from "@sitequote/shared";
import { formatIsoDate } from "./format";

/** Shown once every step is done: when the customer's view of the progress closes. */
export function completionNote(progress: PublicProgressView): string | null {
  if (!progress.completedAt || !progress.closesAt) return null;
  return `공사가 완료되었습니다. 이 화면은 ${formatIsoDate(progress.closesAt)}까지 볼 수 있습니다.`;
}
