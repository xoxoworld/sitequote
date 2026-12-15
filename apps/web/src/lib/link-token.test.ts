import { describe, expect, it } from "vitest";
import { isLinkToken } from "./link-token";

describe("isLinkToken", () => {
  it("accepts a 43-character base64url token", () => {
    expect(isLinkToken("Ab3_-".repeat(8) + "xyz")).toBe(true);
  });

  it.each([
    ["too short", "a".repeat(42)],
    ["too long", "a".repeat(44)],
    ["slash", "a".repeat(20) + "/" + "a".repeat(22)],
    ["dot", "a".repeat(20) + "." + "a".repeat(22)],
    ["percent", "a".repeat(20) + "%" + "a".repeat(22)],
    ["dot-dot path", "../" + "a".repeat(40)],
  ])("rejects %s", (_, token) => {
    expect(isLinkToken(token)).toBe(false);
  });
});
