import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { acceptQuote, declineQuote, requestChanges } from "./actions";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ refresh: () => {} }));
vi.mock("server-only", () => ({}));

const TOKEN = "a".repeat(43);
const calls: string[] = [];

beforeEach(() => {
  calls.length = 0;
  vi.stubEnv("API_URL", "http://api.test");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("a decision made while the server sleeps says to press again, and is not sent", async () => {
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push(new URL(url).pathname);
    throw new TypeError("fetch failed");
  });
  const text = "서버를 깨우는 중입니다. 1분쯤 뒤에 다시 눌러 주세요.";
  expect(await acceptQuote(TOKEN)).toBe(text);
  expect(await requestChanges(TOKEN, "타일 변경")).toBe(text);
  expect(await declineQuote(TOKEN, "price")).toBe(text);
  expect(new Set(calls)).toEqual(new Set(["/v1/health/live"]));
});

it("with the server awake the decision is sent", async () => {
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push(new URL(url).pathname);
    return Response.json({ status: "ok" });
  });
  expect(await acceptQuote(TOKEN)).toBeNull();
  expect(calls.at(-1)).toBe(`/v1/public/links/${TOKEN}/accept`);
});
