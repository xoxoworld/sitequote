import { describe, expect, it } from "vitest";
import { clientIpFrom, forwardingHeaders } from "./client-ip";

const SECRET = "s".repeat(32);

describe("clientIpFrom", () => {
  it("takes the address the nearest hop added (the last one)", () => {
    expect(
      clientIpFrom(new Headers({ "x-forwarded-for": "1.1.1.1, 203.0.113.9" })),
    ).toBe("203.0.113.9");
  });

  it("a single address", () => {
    expect(clientIpFrom(new Headers({ "x-forwarded-for": "::1" }))).toBe("::1");
  });

  it("no header → null", () => {
    expect(clientIpFrom(new Headers())).toBeNull();
    expect(clientIpFrom(new Headers({ "x-forwarded-for": " , " }))).toBeNull();
  });
});

describe("forwardingHeaders", () => {
  it("sends the secret and the address when WEB_PROXY_SECRET is set", () => {
    expect(
      forwardingHeaders("203.0.113.9", { WEB_PROXY_SECRET: SECRET }),
    ).toEqual({
      "x-sitequote-proxy": SECRET,
      "x-sitequote-client-ip": "203.0.113.9",
    });
  });

  it("sends nothing without the secret or the address", () => {
    expect(forwardingHeaders("203.0.113.9", {})).toEqual({});
    expect(forwardingHeaders(null, { WEB_PROXY_SECRET: SECRET })).toEqual({});
  });
});
