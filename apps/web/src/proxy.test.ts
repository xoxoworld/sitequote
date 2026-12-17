import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config, proxy } from "./proxy";

/** Not the same token twice: refreshSession shares one call per refresh token. */
let n = 0;
const visit = (path: string, headers: Record<string, string> = {}) =>
  new NextRequest(`http://web.test${path}`, {
    headers: { cookie: `sq_refresh=r${++n}`, ...headers },
  });

describe("proxy with an expired access token", () => {
  const calls: string[] = [];
  let api: (path: string) => Response;

  beforeEach(() => {
    calls.length = 0;
    vi.stubEnv("API_URL", "http://api.test");
    vi.stubGlobal("fetch", async (url: string | URL) => {
      const { pathname } = new URL(url);
      calls.push(pathname);
      return api(pathname);
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const asleep = () =>
    new Response("<html>waking</html>", {
      headers: { "content-type": "text/html" },
    });
  const live = () => Response.json({ status: "ok", details: {} });

  it("a sleeping API sends the visitor to /wake with the session untouched", async () => {
    api = asleep;
    const res = await proxy(visit("/quotes?cursor=a"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "http://web.test/wake?next=%2Fquotes%3Fcursor%3Da",
    );
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(calls).toEqual(["/v1/health/live"]);
  });

  it("a button pressed meanwhile navigates to /wake", async () => {
    api = asleep;
    const res = await proxy(visit("/quotes", { "next-action": "x" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-action-redirect")).toBe(
      "/wake?next=%2Fquotes;replace",
    );
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it.each(["/files/progress/steps/s/photos", "/realtime/ticket"])(
    "a background call to %s is 503, not a page",
    async (path) => {
      api = asleep;
      const res = await proxy(visit(path));
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({
        message: "서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.",
      });
    },
  );

  it("an awake API rotates the session", async () => {
    api = (path) =>
      path.endsWith("/live")
        ? live()
        : Response.json({ accessToken: "a2", refreshToken: "r-new" });
    const res = await proxy(visit("/quotes"));
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("sq_refresh=r-new");
  });

  it("an awake API that refuses the session signs out", async () => {
    api = (path) =>
      path.endsWith("/live")
        ? live()
        : Response.json({ message: "no" }, { status: 401 });
    const res = await proxy(visit("/quotes"));
    expect(res.headers.get("location")).toBe(
      "http://web.test/login?next=%2Fquotes",
    );
    expect(res.headers.get("set-cookie")).toContain("sq_refresh=;");
  });
});

describe("which paths need a session", () => {
  const guarded = (path: string) =>
    config.matcher.some((m) => new RegExp(`^${m}$`).test(path));

  it.each(["/wake", "/wake/status", "/demo/customer/pending", "/login", "/q/t"])(
    "%s does not",
    (path) => expect(guarded(path)).toBe(false),
  );
  it.each(["/", "/quotes", "/requests/new", "/files/quotes/a/1"])(
    "%s does",
    (path) => expect(guarded(path)).toBe(true),
  );
});
