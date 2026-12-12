import { describe, expect, it } from "vitest";
import { formatDate, formatPhone, formatWon } from "./format";

describe("formatWon", () => {
  it.each([
    [0, "0원"],
    [1938750, "1,938,750원"],
  ])("%d → %s", (n, s) => {
    expect(formatWon(n)).toBe(s);
  });
});

describe("formatPhone", () => {
  it.each([
    ["01012345678", "010-1234-5678"],
    ["0212345678", "02-1234-5678"],
    ["021234567", "02-123-4567"],
    ["0311234567", "031-123-4567"],
    ["12", "12"],
  ])("%s → %s", (digits, s) => {
    expect(formatPhone(digits)).toBe(s);
  });
});

describe("formatDate", () => {
  it("uses the Seoul calendar", () => {
    expect(formatDate("2026-12-31T15:00:00Z")).toBe("2027. 1. 1.");
  });
});
