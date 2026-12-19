import { expect, it } from "vitest";
import { depositLabel, refundKey, tossFailMessage, tossWindowMessage } from "./deposit";

it("names the five statuses", () => {
  expect(depositLabel("unpaid")).toBe("결제 대기");
  expect(depositLabel("processing")).toBe("결제 확인 중");
  expect(depositLabel("paid")).toBe("결제 완료");
  expect(depositLabel("partially_refunded")).toBe("일부 환불");
  expect(depositLabel("refunded")).toBe("환불 완료");
});

it("a cancelled window says cancelled; anything else says try again", () => {
  expect(tossFailMessage("PAY_PROCESS_CANCELED")).toBe("결제를 취소했습니다.");
  expect(tossFailMessage("USER_CANCEL")).toBe("결제를 취소했습니다.");
  expect(tossFailMessage("REJECT_CARD_COMPANY")).toBe("결제하지 못했습니다. 다시 시도해 주세요.");
  expect(tossFailMessage(null)).toBe("결제하지 못했습니다. 다시 시도해 주세요.");
});

it("a closed Toss window says cancelled; an error without a code says it could not open", () => {
  expect(tossWindowMessage({ code: "USER_CANCEL", message: "x" })).toBe("결제를 취소했습니다.");
  expect(tossWindowMessage({ code: "PAY_PROCESS_CANCELED" })).toBe("결제를 취소했습니다.");
  expect(tossWindowMessage({ code: "INVALID_CARD_NUMBER" })).toBe("결제하지 못했습니다. 다시 시도해 주세요.");
  expect(tossWindowMessage(new Error("network"))).toBe("결제창을 열지 못했습니다. 다시 시도해 주세요.");
  expect(tossWindowMessage(undefined)).toBe("결제창을 열지 못했습니다. 다시 시도해 주세요.");
});

it("reuses the refund key for the same body and makes a new one when it changed", () => {
  const make = () => "new";
  expect(refundKey(null, 100, "사유", make)).toBe("new");
  const last = { amount: 100, reason: "사유", key: "k1" };
  expect(refundKey(last, 100, "사유", make)).toBe("k1");
  expect(refundKey(last, 200, "사유", make)).toBe("new");
  expect(refundKey(last, 100, "다른 사유", make)).toBe("new");
});
