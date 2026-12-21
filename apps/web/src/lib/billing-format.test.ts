import { describe, expect, it } from "vitest";
import {
  claimStatusLabel,
  cumulativePercent,
  customerStatusLabel,
  deductionLine,
} from "./billing-format";

describe("billing-format", () => {
  it("staff and customer status words", () => {
    expect(claimStatusLabel("issued")).toBe("발행됨");
    expect(claimStatusLabel("paid")).toBe("입금 완료");
    expect(claimStatusLabel("canceled")).toBe("취소됨");
    expect(customerStatusLabel("issued")).toBe("입금 대기");
    expect(customerStatusLabel("paid")).toBe("입금 완료");
  });

  it("the claimed share of the contract, rounded down; 0 for an empty contract", () => {
    expect(cumulativePercent(7_150_000, 11_550_000)).toBe("61%");
    expect(cumulativePercent(11_550_000, 11_550_000)).toBe("100%");
    expect(cumulativePercent(0, 0)).toBe("0%");
  });

  it("the deposit deduction as a minus amount, nothing when it is 0", () => {
    expect(deductionLine(330_000)).toBe("계약금 차감 −330,000원");
    expect(deductionLine(0)).toBeNull();
  });
});
