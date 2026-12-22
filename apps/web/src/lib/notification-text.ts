import type { NotificationView } from "@sitequote/shared";

/** One line for a notification, in Korean. */
export function notificationText(n: NotificationView): string {
  const quote = `${n.quoteNumber} ${n.versionNo}판`;
  const actor = n.actorName ?? "누군가";
  switch (n.kind) {
    case "submitted":
      return `${actor}님이 ${quote} 승인을 요청했습니다.`;
    case "approved":
      return `${actor}님이 ${quote}을 승인했습니다. 고객에게 보낼 수 있습니다.`;
    case "rejected":
      return `${actor}님이 ${quote}을 반려했습니다.`;
    case "customer_accepted":
      return `${n.customerName} 님이 ${quote}을 승인했습니다. 계약이 확정되었습니다.`;
    case "customer_requested_changes":
      return `${n.customerName} 님이 ${quote}의 수정을 요청했습니다.`;
    case "customer_declined":
      return `${n.customerName} 님이 ${quote}을 거절했습니다.`;
    case "expiring_soon":
      return `${quote}의 유효기간이 3일 남았습니다.`;
    case "request_received":
      return `홈페이지에서 새 견적 요청이 들어왔습니다 · ${n.customerName}`;
    case "payment_completed":
      return `계약금이 결제되었습니다 · ${n.customerName}`;
    case "payment_refunded":
      return `계약금이 환불되었습니다 · ${n.customerName}`;
    case "change_submitted":
      return `${actor}님이 ${n.quoteNumber} 계약 변경 승인을 요청했습니다.`;
    case "change_approved":
      return `${actor}님이 ${n.quoteNumber} 계약 변경을 승인했습니다. 고객에게 보낼 수 있습니다.`;
    case "change_rejected":
      return `${actor}님이 ${n.quoteNumber} 계약 변경을 반려했습니다.`;
    case "change_accepted":
      return `${n.customerName} 님이 ${n.quoteNumber} 계약 변경을 승인했습니다. 계약 금액이 바뀌었습니다.`;
    case "change_declined":
      return `${n.customerName} 님이 ${n.quoteNumber} 계약 변경을 거절했습니다.`;
  }
}

/** Where a notification leads: the request a partner sent, or the quote at that version. */
export function notificationHref(
  n: Pick<NotificationView, "quoteId" | "versionNo" | "requestId">,
): string {
  if (n.requestId) return `/requests/${n.requestId}`;
  return `/quotes/${n.quoteId}?v=${n.versionNo}`;
}
