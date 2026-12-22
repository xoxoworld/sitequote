import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { acceptChange, acceptQuote, declineChange, declineQuote, requestChanges, startDepositPayment } from "./actions";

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

const order = {
  orderId: "sq-abc",
  orderName: "Q-1 계약금",
  amount: 1000,
  clientKey: "test_ck_x",
  customerName: "홍길동",
};

it("starting a payment returns the order for the Toss window", async () => {
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push(new URL(url).pathname);
    return url.includes("/payment") ? Response.json(order) : Response.json({ status: "ok" });
  });
  expect(await startDepositPayment(TOKEN)).toEqual(order);
  expect(calls.at(-1)).toBe(`/v1/public/links/${TOKEN}/payment`);
});

it("a payment being confirmed says so; a paid one asks for a refresh", async () => {
  const refuse = (code: string) =>
    vi.stubGlobal("fetch", async (url: string) =>
      url.includes("/payment")
        ? Response.json({ code, message: "x" }, { status: 409 })
        : Response.json({ status: "ok" }),
    );
  refuse("PAYMENT_PROCESSING");
  expect(await startDepositPayment(TOKEN)).toEqual({
    error: "결제를 확인하고 있습니다. 잠시 뒤 새로고침해 주세요.",
  });
  refuse("PAYMENT_DONE");
  expect(await startDepositPayment(TOKEN)).toEqual({
    error: "이미 결제되었습니다. 화면을 새로 고쳤습니다.",
  });
});

it("payments being off (404) or a sleeping server give a message, not an order", async () => {
  vi.stubGlobal("fetch", async (url: string) =>
    url.includes("/payment") ? Response.json({ message: "x" }, { status: 404 }) : Response.json({ status: "ok" }),
  );
  expect(await startDepositPayment(TOKEN)).toEqual({ error: expect.any(String) });
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("fetch failed");
  });
  expect(await startDepositPayment(TOKEN)).toEqual({
    error: "서버를 깨우는 중입니다. 1분쯤 뒤에 다시 눌러 주세요.",
  });
});

it("a contract change is accepted or declined by its number, the reason optional", async () => {
  const bodies: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push(new URL(url).pathname);
    bodies.push(init?.body ? JSON.parse(String(init.body)) : undefined);
    return Response.json({ status: "ok" });
  });
  expect(await acceptChange(TOKEN, 2)).toBeNull();
  expect(calls.at(-1)).toBe(`/v1/public/links/${TOKEN}/changes/2/accept`);
  expect(await declineChange(TOKEN, 2, "  예산 초과 ")).toBeNull();
  expect(calls.at(-1)).toBe(`/v1/public/links/${TOKEN}/changes/2/decline`);
  expect(bodies.at(-1)).toEqual({ reason: "예산 초과" });
  expect(await declineChange(TOKEN, 2, " ")).toBeNull();
  expect(bodies.at(-1)).toEqual({});
  expect(await declineChange(TOKEN, 2, "가".repeat(201))).toBe("거절 사유는 200자 이내로 적어 주세요.");
  await expect(acceptChange(TOKEN, 1.5)).rejects.toThrow("Invalid change");
});

it("a change withdrawn meanwhile says it was not accepted", async () => {
  vi.stubGlobal("fetch", async (url: string) =>
    url.includes("/changes/")
      ? Response.json({ message: "Already handled" }, { status: 409 })
      : Response.json({ status: "ok" }),
  );
  expect(await acceptChange(TOKEN, 1)).toBe(
    "업체가 회수했거나 이미 처리된 변경 견적이라 반영하지 못했습니다. 화면을 새로 고쳤습니다.",
  );
});
