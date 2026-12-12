import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenWithExp } from "./jwt-exp.test";
import { needsRefresh, refreshSession } from "./refresh";

const NOW = 1_800_000_000;

describe("needsRefresh", () => {
  it("missing token", () => {
    expect(needsRefresh(undefined, NOW)).toBe(true);
  });

  it("expires in 30s → true", () => {
    expect(needsRefresh(tokenWithExp(NOW + 30), NOW)).toBe(true);
  });

  it("expires in 10 min → false", () => {
    expect(needsRefresh(tokenWithExp(NOW + 600), NOW)).toBe(false);
  });
});

describe("refreshSession", () => {
  beforeEach(() => {
    vi.stubEnv("API_URL", "http://api.test");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("posts the refresh token to /v1/auth/token/refresh and returns the pair", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ accessToken: "a2", refreshToken: "r2" }),
    );
    await expect(refreshSession("r1", fetchImpl)).resolves.toEqual({ accessToken: "a2", refreshToken: "r2" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://api.test/v1/auth/token/refresh");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ refreshToken: "r1" });
  });

  it("returns null on 401", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ message: "no" }, { status: 401 }));
    await expect(refreshSession("r1", fetchImpl)).resolves.toBeNull();
  });

  it("returns null when fetch throws", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("down");
    });
    await expect(refreshSession("r1", fetchImpl)).resolves.toBeNull();
  });
});
