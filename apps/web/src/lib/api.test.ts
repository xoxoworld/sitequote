import { describe, expect, it, vi } from "vitest";
import { createApi } from "./api";

const json = (body: unknown, status = 200) => Response.json(body, { status });

describe("api", () => {
  it("sends the bearer token and returns data", async () => {
    const fetchImpl = vi.fn(async () => json({ id: "1" }));
    const api = createApi({
      baseUrl: "http://api.test",
      token: async () => "tok",
      fetchImpl,
    });
    await expect(api("GET", "/me")).resolves.toEqual({
      ok: true,
      data: { id: "1" },
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://api.test/v1/me");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer tok");
  });

  it("maps a 409 body to { ok: false, status: 409, message }", async () => {
    const fetchImpl = vi.fn(async () =>
      json(
        {
          statusCode: 409,
          message: "Already handled",
          status: "ready_to_send",
        },
        409,
      ),
    );
    const api = createApi({
      baseUrl: "http://api.test",
      token: async () => "tok",
      fetchImpl,
    });
    await expect(api("POST", "/quotes/q/versions/1/approve")).resolves.toEqual({
      ok: false,
      status: 409,
      message: "Already handled",
    });
  });

  it("uses the first message of a validation array", async () => {
    const fetchImpl = vi.fn(async () =>
      json(
        { message: ["customerPhone must be a Korean phone number", "x"] },
        400,
      ),
    );
    const api = createApi({
      baseUrl: "http://api.test",
      token: async () => undefined,
      fetchImpl,
    });
    const res = await api("POST", "/quote-requests", { customerPhone: "1" });
    expect(res).toEqual({
      ok: false,
      status: 400,
      message: "customerPhone must be a Korean phone number",
    });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(new Headers(init.headers).get("authorization")).toBeNull();
    expect(new Headers(init.headers).get("content-type")).toBe(
      "application/json",
    );
  });

  it("sends the forwarding headers it is given", async () => {
    const fetchImpl = vi.fn(async () => Response.json({}));
    const api = createApi({
      baseUrl: "http://api.test",
      token: async () => undefined,
      forward: async () => ({ "x-sitequote-client-ip": "203.0.113.9" }),
      fetchImpl,
    });
    await api("GET", "/me");
    const [, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(new Headers(init.headers).get("x-sitequote-client-ip")).toBe(
      "203.0.113.9",
    );
  });
});
