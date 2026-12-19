import { DEMO_LIMIT_REACHED, DEMO_REFUSED } from "@sitequote/shared";
import type { ApiResult } from "./api";

/** The two refusals only demo accounts get; null for any other message. */
export function demoMessage(message: string): string | null {
  if (message === DEMO_REFUSED) return "데모 계정에서는 할 수 없습니다.";
  if (message === DEMO_LIMIT_REACHED)
    return "데모 한도에 도달했습니다. 내일 초기화됩니다.";
  return null;
}

/** API refusals as the staff screen says them; null on success. */
export function messageFor(result: ApiResult<unknown>): string | null {
  if (result.ok) return null;
  const m = result.message;
  if (result.code === "REFUND_TOO_LARGE")
    return "남은 금액보다 많이 환불할 수 없습니다.";
  if (result.code === "REFUND_IN_PROGRESS")
    return "다른 환불을 처리하고 있습니다.";
  if (result.code === "IDEMPOTENCY_KEY_MISMATCH")
    return "요청 내용이 바뀌었습니다. 다시 시도해 주세요.";
  if (result.status === 403)
    return demoMessage(m) ?? "이 작업을 할 권한이 없습니다.";
  if (m === "Already handled")
    return "다른 사람이 먼저 처리했습니다. 화면을 새로 고쳤습니다.";
  if (m === "Version is not editable")
    return "이 버전은 더 이상 고칠 수 없습니다.";
  if (m === "Add at least one item before submitting")
    return "항목을 하나 이상 저장한 뒤 승인 요청하세요.";
  if (m === "A new version can't be started now")
    return "지금은 새 버전을 만들 수 없습니다.";
  if (m === "Validity has passed; start a new version")
    return "유효기간이 지났습니다. 새 버전을 만들어 보내세요.";
  if (m === "The steps changed; reload and try again")
    return "다른 사람이 공정을 바꿨습니다. 화면을 새로 고쳤습니다.";
  if (m === "startDate must not be after endDate")
    return "시작일이 종료일보다 늦습니다.";
  if (m === "percent can be set only while the step is in progress")
    return "진행률은 진행 중일 때만 입력할 수 있습니다.";
  if (m.startsWith("customerEmail")) return "이메일 주소를 확인해 주세요.";
  if (m.startsWith("validUntil"))
    return "유효기한은 오늘 이후 날짜여야 합니다.";
  if (m.startsWith("The total may not exceed"))
    return "합계는 1조 원을 넘을 수 없습니다.";
  return m;
}

/** API refusals as the customer link page says them (never the API's English); null on success. */
export function customerMessageFor(result: ApiResult<unknown>): string | null {
  if (result.ok) return null;
  if (result.status === 409)
    return "이미 처리된 견적서입니다. 화면을 새로 고쳤습니다.";
  if (result.status === 429)
    return "요청이 많습니다. 잠시 후 다시 시도해 주세요.";
  if (result.status === 404)
    return "링크를 찾을 수 없습니다. 회수되었거나 주소가 잘못되었을 수 있습니다.";
  if (result.status === 503)
    return "서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.";
  return "처리하지 못했습니다. 잠시 후 다시 시도해 주세요.";
}

/** Progress actions: a 404 means someone else deleted the step or photo while this page was open. */
/** What a progress action says when the step or photo was deleted by someone else. */
export const GONE_MESSAGE =
  "다른 사람이 이미 지웠습니다. 화면을 새로 고쳤습니다.";

export function progressMessageFor(result: ApiResult<unknown>): string | null {
  if (!result.ok && result.status === 404) return GONE_MESSAGE;
  return messageFor(result);
}
