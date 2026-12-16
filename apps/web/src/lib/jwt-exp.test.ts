import { describe, expect, it } from "vitest";
import { decodeExp } from "./jwt-exp";

export function tokenWithExp(exp: number): string {
  const part = (o: object) =>
    Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${part({ alg: "HS256" })}.${part({ sub: "u", exp })}.sig`;
}

describe("decodeExp", () => {
  it("reads exp", () => {
    expect(decodeExp(tokenWithExp(1_800_000_000))).toBe(1_800_000_000);
  });

  it("returns null for garbage", () => {
    expect(decodeExp("garbage")).toBeNull();
    expect(decodeExp("a.b.c")).toBeNull();
  });
});
