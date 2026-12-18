import { expect, it } from "vitest";
import { depositLabel, tossFailMessage } from "./deposit";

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
