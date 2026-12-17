import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchApiAwake, watchAwake, type AwakeState } from "./awake";

describe("fetchApiAwake", () => {
  const ask = (answer: () => Promise<Response>) =>
    fetchApiAwake("http://api.test", vi.fn(answer));

  it("asks /v1/health/live and is true for its JSON", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ status: "ok", details: {} }),
    );
    await expect(fetchApiAwake("http://api.test", fetchImpl)).resolves.toBe(
      true,
    );
    expect((fetchImpl.mock.calls[0] as unknown[])[0]).toBe(
      "http://api.test/v1/health/live",
    );
  });

  it("is false for the host's HTML loading page, even with status 200", async () => {
    await expect(
      ask(
        async () =>
          new Response("<html>Service waking up</html>", {
            headers: { "content-type": "text/html" },
          }),
      ),
    ).resolves.toBe(false);
  });

  it("is false for a 503 and for no answer", async () => {
    await expect(
      ask(async () => Response.json({ status: "ok" }, { status: 503 })),
    ).resolves.toBe(false);
    await expect(
      ask(async () => {
        throw new TypeError("fetch failed");
      }),
    ).resolves.toBe(false);
  });
});

describe("watchAwake", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const watch = (check: () => Promise<boolean>) => {
    const states: AwakeState[] = [];
    const stop = new AbortController();
    void watchAwake({
      check,
      onState: (s) => states.push(s),
      signal: stop.signal,
    });
    return { states, stop };
  };

  it("an awake server is never called waking", async () => {
    const { states } = watch(async () => true);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(states).toEqual(["checking", "awake"]);
  });

  it("says waking after 3 seconds, also while a check is still out, then awake", async () => {
    let answer!: (awake: boolean) => void;
    const check = vi
      .fn<() => Promise<boolean>>()
      .mockReturnValueOnce(new Promise((r) => (answer = r)))
      .mockResolvedValue(true);
    const { states } = watch(check);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(states).toEqual(["checking"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(states).toEqual(["checking", "waking"]);
    answer(false);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(states).toEqual(["checking", "waking", "awake"]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("gives up after 90 seconds", async () => {
    const check = vi.fn(async () => false);
    const { states } = watch(check);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(states).toEqual(["checking", "waking", "failed"]);
    const calls = check.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(check).toHaveBeenCalledTimes(calls);
  });

  it("stops when aborted", async () => {
    const check = vi.fn(async () => false);
    const { states, stop } = watch(check);
    await vi.advanceTimersByTimeAsync(0);
    stop.abort();
    await vi.advanceTimersByTimeAsync(90_000);
    expect(states).toEqual(["checking"]);
    expect(check).toHaveBeenCalledTimes(1);
  });
});
