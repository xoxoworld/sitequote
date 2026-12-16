import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenWithExp } from "./jwt-exp.test";
import {
  createRefresher,
  fetchRefresh,
  needsRefresh,
  type TokenPair,
} from "./refresh";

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

describe("fetchRefresh", () => {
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
    await expect(fetchRefresh("r1", fetchImpl)).resolves.toEqual({
      accessToken: "a2",
      refreshToken: "r2",
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://api.test/v1/auth/token/refresh");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ refreshToken: "r1" });
  });

  it("sends the forwarding headers it is given", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ accessToken: "a2", refreshToken: "r2" }),
    );
    await fetchRefresh("r1", fetchImpl, {
      "x-sitequote-client-ip": "203.0.113.9",
    });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(new Headers(init.headers).get("x-sitequote-client-ip")).toBe(
      "203.0.113.9",
    );
  });

  it("returns null on 401", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ message: "no" }, { status: 401 }),
    );
    await expect(fetchRefresh("r1", fetchImpl)).resolves.toBeNull();
  });

  it("returns null when fetch throws", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("down");
    });
    await expect(fetchRefresh("r1", fetchImpl)).resolves.toBeNull();
  });
});

describe("createRefresher", () => {
  const pair = (n: number): TokenPair => ({
    accessToken: `a${n}`,
    refreshToken: `r${n}`,
  });

  it("two requests refreshing the same token at once make one API call and get the same pair", async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const refresh = createRefresher(async () => {
      calls += 1;
      await gate;
      return pair(2);
    });
    const first = refresh("r1");
    const second = refresh("r1");
    release();
    await expect(Promise.all([first, second])).resolves.toEqual([
      pair(2),
      pair(2),
    ]);
    expect(calls).toBe(1);
  });

  it("a request arriving just after the refresh gets the same pair", async () => {
    let now = 0;
    let calls = 0;
    const refresh = createRefresher(async () => pair(++calls + 1), {
      holdMs: 30_000,
      now: () => now,
    });
    await refresh("r1");
    now = 10_000;
    await expect(refresh("r1")).resolves.toEqual(pair(2));
    expect(calls).toBe(1);
  });

  it("after the hold the token is presented again", async () => {
    let now = 0;
    let calls = 0;
    const refresh = createRefresher(async () => pair(++calls + 1), {
      holdMs: 30_000,
      now: () => now,
    });
    await refresh("r1");
    now = 31_000;
    await refresh("r1");
    expect(calls).toBe(2);
  });

  it("a failed refresh is not held", async () => {
    let calls = 0;
    const refresh = createRefresher(async () =>
      ++calls === 1 ? null : pair(2),
    );
    await expect(refresh("r1")).resolves.toBeNull();
    await expect(refresh("r1")).resolves.toEqual(pair(2));
  });

  it("different tokens do not share", async () => {
    const refresh = createRefresher(async (token) => ({
      accessToken: `a-${token}`,
      refreshToken: `n-${token}`,
    }));
    await expect(Promise.all([refresh("x"), refresh("y")])).resolves.toEqual([
      { accessToken: "a-x", refreshToken: "n-x" },
      { accessToken: "a-y", refreshToken: "n-y" },
    ]);
  });
});
