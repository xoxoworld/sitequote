/** Every quote version status, in the database enum's order (a drift test pins it). */
export const QUOTE_STATUSES = [
  "draft",
  "in_review",
  "ready_to_send",
  "sent",
  "accepted",
  "changes_requested",
  "declined",
  "expired",
  "withdrawn",
  "superseded",
] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

/** The spec's words for each status (§4.2). */
export const STATUS_LABELS: Record<QuoteStatus, string> = {
  draft: "작성중",
  in_review: "내부검토",
  ready_to_send: "발송대기",
  sent: "고객검토",
  accepted: "계약확정",
  changes_requested: "수정요청",
  declined: "거절",
  expired: "만료",
  withdrawn: "회수됨",
  superseded: "대체됨",
};

export const ROLES = ["owner", "manager", "estimator"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: "대표",
  manager: "팀장",
  estimator: "견적 담당",
};

/** Why a customer declines (spec §4.2 "거절(사유 선택)"); `other` needs a written detail. */
export const DECLINE_REASONS = [
  "price",
  "schedule",
  "other_company",
  "cancelled",
  "other",
] as const;
export type DeclineReason = (typeof DECLINE_REASONS)[number];

export const DECLINE_REASON_LABELS: Record<DeclineReason, string> = {
  price: "가격",
  schedule: "일정",
  other_company: "다른 업체 선택",
  cancelled: "공사 취소",
  other: "기타",
};
