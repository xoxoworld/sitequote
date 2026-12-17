import { DEMO_EMAILS } from "@sitequote/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signIn, signInAsDemo } from "./actions";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {} }),
  headers: async () => new Headers(),
}));

const ASLEEP = {
  asleep: true,
  message: "서버가 쉬고 있었습니다. 깨어나면 다시 눌러 주세요.",
};

describe("signing in from a page left open", () => {
  const calls: string[] = [];
  let api: (path: string) => Response;

  beforeEach(() => {
    calls.length = 0;
    vi.stubEnv("API_URL", "http://api.test");
    vi.stubEnv("DEMO_ENABLED", "true");
    vi.stubGlobal("fetch", async (url: string) => {
      const { pathname } = new URL(url);
      calls.push(pathname);
      return api(pathname);
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const form = (values: Record<string, string>) => {
    const data = new FormData();
    for (const [k, v] of Object.entries(values)) data.set(k, v);
    return data;
  };
  const live = () => Response.json({ status: "ok", details: {} });

  it("a sleeping server is told apart at once, without waiting on the sign-in call", async () => {
    api = () =>
      new Response("<html></html>", {
        headers: { "content-type": "text/html" },
      });
    expect(await signInAsDemo(null, form({ role: "owner" }))).toEqual(ASLEEP);
    expect(
      await signIn(null, form({ email: DEMO_EMAILS.owner, password: "x" })),
    ).toEqual(ASLEEP);
    expect(calls).toEqual(["/v1/health/live", "/v1/health/live"]);
  });

  it("a wrong password is not a sleeping server", async () => {
    api = (path) =>
      path.endsWith("/live")
        ? live()
        : Response.json({ message: "no" }, { status: 401 });
    expect(
      await signIn(null, form({ email: "a@b.co", password: "x" })),
    ).toEqual({
      asleep: false,
      message: "이메일 또는 비밀번호가 맞지 않습니다.",
    });
  });
});
