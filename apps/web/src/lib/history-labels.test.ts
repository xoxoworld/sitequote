import { describe, expect, it } from "vitest";
import { historyActor, historyReason } from "./history-labels";

describe("historyReason", () => {
  it("decline codes become labels", () => {
    expect(historyReason("decline", "price")).toBe("가격");
    expect(historyReason("decline", "other_company")).toBe("다른 업체 선택");
  });

  it("other keeps the detail", () => {
    expect(historyReason("decline", "other: 예산이 줄었어요")).toBe(
      "기타: 예산이 줄었어요",
    );
  });

  it("other actions keep the reason as written", () => {
    expect(historyReason("reject", "price 항목을 다시 보세요")).toBe(
      "price 항목을 다시 보세요",
    );
    expect(historyReason("request_changes", "타일 색을 바꿔 주세요")).toBe(
      "타일 색을 바꿔 주세요",
    );
    expect(historyReason("approve", null)).toBeNull();
  });
});

describe("historyActor", () => {
  it("names staff, the customer, or the system for expiry", () => {
    expect(historyActor("approve", { id: "u", name: "박팀장" })).toBe("박팀장");
    expect(historyActor("accept", null)).toBe("고객");
    expect(historyActor("expire", null)).toBe("자동 만료");
  });
});
