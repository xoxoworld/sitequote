import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxyFile } from "./file-proxy";

vi.mock("server-only", () => ({}));

describe("proxyFile", () => {
  beforeEach(() => {
    vi.stubEnv("API_URL", "http://api.test");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const answer = (type: string) =>
    vi.stubGlobal(
      "fetch",
      async () => new Response("body", { headers: { "content-type": type } }),
    );

  it.each(["pdf", "image"] as const)(
    "the host's HTML loading page is never passed on as a %s",
    async (kind) => {
      answer("text/html; charset=utf-8");
      const res = await proxyFile("/x", {}, kind);
      expect(res.status).toBe(503);
      expect(res.headers.get("content-type")).toContain("text/plain");
      expect(await res.text()).toBe(
        "서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.",
      );
    },
  );

  it.each([
    ["pdf", "application/pdf"],
    ["image", "image/webp"],
  ] as const)("a real %s is streamed with its type", async (kind, type) => {
    answer(type);
    const res = await proxyFile("/x", {}, kind);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(type);
    expect(await res.text()).toBe("body");
  });
});
