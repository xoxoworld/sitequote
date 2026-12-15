import type { ApiResult } from "./api";

/** API refusals as the staff screen says them; null on success. */
export function messageFor(result: ApiResult<unknown>): string | null {
  if (result.ok) return null;
  const m = result.message;
  if (result.status === 403) return "이 작업을 할 권한이 없습니다.";
  if (m === "Already handled") return "다른 사람이 먼저 처리했습니다. 화면을 새로 고쳤습니다.";
  if (m === "Version is not editable") return "이 버전은 더 이상 고칠 수 없습니다.";
  if (m === "Add at least one item before submitting") return "항목을 하나 이상 저장한 뒤 승인 요청하세요.";
  if (m === "A new version can't be started now") return "지금은 새 버전을 만들 수 없습니다.";
  if (m.startsWith("validUntil")) return "유효기한은 오늘 이후 날짜여야 합니다.";
  if (m.startsWith("The total may not exceed")) return "합계는 1조 원을 넘을 수 없습니다.";
  return m;
}
