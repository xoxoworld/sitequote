import { describe, expect, it } from "vitest";
import { safeNext } from "./safe-next";

describe("safeNext", () => {
  it("/quotes/1 is kept", () => {
    expect(safeNext("/quotes/1?v=2")).toBe("/quotes/1?v=2");
  });

  it.each([
    "//evil.example",
    "https://evil.example",
    "/\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/\r/evil.example",
    "\t//evil.example",
    "",
    null,
    undefined,
    "quotes",
  ])(
    "%s → /requests",
    (next) => {
      expect(safeNext(next)).toBe("/requests");
    },
  );

  it("an encoded backslash stays a path on this site", () => {
    expect(safeNext("/%5C%5Cevil.example")).toBe("/%5C%5Cevil.example");
  });
});
