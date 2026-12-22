import type { NotificationKind, NotificationView } from "@sitequote/shared";
import { describe, expect, it } from "vitest";
import { notificationHref, notificationText } from "./notification-text";

const n = (
  kind: NotificationKind,
  actorName: string | null = "이팀장",
): NotificationView => ({
  id: "n1",
  kind,
  quoteId: "q1",
  quoteNumber: "Q-2026-0001",
  versionNo: 2,
  requestId: null,
  customerName: "김민지",
  actorName,
  createdAt: "2026-12-16T03:00:00.000Z",
  readAt: null,
});

describe("notificationText", () => {
  it.each([
    ["submitted", "이팀장님이 Q-2026-0001 2판 승인을 요청했습니다."],
    [
      "approved",
      "이팀장님이 Q-2026-0001 2판을 승인했습니다. 고객에게 보낼 수 있습니다.",
    ],
    ["rejected", "이팀장님이 Q-2026-0001 2판을 반려했습니다."],
  ] as const)("%s names the staff member", (kind, text) => {
    expect(notificationText(n(kind))).toBe(text);
  });

  it.each([
    [
      "customer_accepted",
      "김민지 님이 Q-2026-0001 2판을 승인했습니다. 계약이 확정되었습니다.",
    ],
    [
      "customer_requested_changes",
      "김민지 님이 Q-2026-0001 2판의 수정을 요청했습니다.",
    ],
    ["customer_declined", "김민지 님이 Q-2026-0001 2판을 거절했습니다."],
    ["expiring_soon", "Q-2026-0001 2판의 유효기간이 3일 남았습니다."],
  ] as const)("%s needs no staff name", (kind, text) => {
    expect(notificationText(n(kind, null))).toBe(text);
  });

  it.each([
    ["change_submitted", "이팀장님이 Q-2026-0001 계약 변경 승인을 요청했습니다."],
    ["change_approved", "이팀장님이 Q-2026-0001 계약 변경을 승인했습니다. 고객에게 보낼 수 있습니다."],
    ["change_rejected", "이팀장님이 Q-2026-0001 계약 변경을 반려했습니다."],
  ] as const)("%s names the staff member", (kind, text) => {
    expect(notificationText(n(kind))).toBe(text);
  });

  it.each([
    ["change_accepted", "김민지 님이 Q-2026-0001 계약 변경을 승인했습니다. 계약 금액이 바뀌었습니다."],
    ["change_declined", "김민지 님이 Q-2026-0001 계약 변경을 거절했습니다."],
  ] as const)("%s names the customer", (kind, text) => {
    expect(notificationText(n(kind, null))).toBe(text);
  });

  it("request_received names the customer of a partner inquiry", () => {
    expect(notificationText(n("request_received", null))).toBe(
      "홈페이지에서 새 견적 요청이 들어왔습니다 · 김민지",
    );
  });

  it.each([
    ["payment_completed", "계약금이 결제되었습니다 · 김민지"],
    ["payment_refunded", "계약금이 환불되었습니다 · 김민지"],
  ] as const)("%s names the customer", (kind, text) => {
    expect(notificationText(n(kind, null))).toBe(text);
  });
});

describe("notificationHref", () => {
  it("opens the quote at that version", () => {
    expect(notificationHref(n("submitted"))).toBe("/quotes/q1?v=2");
  });

  it("opens the request a partner inquiry made", () => {
    expect(
      notificationHref({ quoteId: null, versionNo: null, requestId: "r1" }),
    ).toBe("/requests/r1");
  });
});
