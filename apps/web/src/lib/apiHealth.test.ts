import { describe, expect, it } from "vitest";
import { fetchApiReadiness } from "./apiHealth";

function fakeFetch(
  status: number,
  body: unknown,
  seen: string[] = [],
): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    seen.push(String(input));
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

describe("fetchApiReadiness", () => {
  it("reads up/down from a 200 response", async () => {
    const f = fakeFetch(200, {
      details: { database: { status: "up" }, redis: { status: "up" } },
    });
    expect(await fetchApiReadiness("http://api", f)).toEqual({
      ok: true,
      database: "up",
      redis: "up",
    });
  });

  it("reads which dependency is down from a 503", async () => {
    const f = fakeFetch(503, {
      details: { database: { status: "up" }, redis: { status: "down" } },
    });
    expect(await fetchApiReadiness("http://api", f)).toEqual({
      ok: false,
      database: "up",
      redis: "down",
    });
  });

  it("returns unknown when the API is unreachable", async () => {
    const f = (() =>
      Promise.reject(new TypeError("fetch failed"))) as typeof fetch;
    expect(await fetchApiReadiness("http://api", f)).toEqual({
      ok: false,
      database: "unknown",
      redis: "unknown",
    });
  });

  it("returns unknown when the response is not JSON", async () => {
    const f = (async () =>
      new Response("<html>bad gateway</html>", {
        status: 502,
      })) as typeof fetch;
    expect(await fetchApiReadiness("http://api", f)).toEqual({
      ok: false,
      database: "unknown",
      redis: "unknown",
    });
  });

  it("calls the v1 ready route", async () => {
    const seen: string[] = [];
    await fetchApiReadiness(
      "http://api",
      fakeFetch(200, { details: {} }, seen),
    );
    expect(seen).toEqual(["http://api/v1/health/ready"]);
  });
});
