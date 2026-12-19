import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { confirmDeposit } from "./deposit-confirm";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("server-only", () => ({}));

const TOKEN = "a".repeat(43);
const BODY = { paymentKey: "pk", orderId: "sq-x", amount: 1000 };
const paid = { amount: 1000, status: "paid", paidAt: "2026-12-19T00:00:00Z", receiptUrl: null, refundedAmount: 0 };
const paths: string[] = [];

beforeEach(() => {
  paths.length = 0;
  vi.stubEnv("API_URL", "http://api.test");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const answer = (map: (url: URL, method: string) => Response) =>
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const u = new URL(url);
    paths.push(`${init.method} ${u.pathname}`);
    return map(u, init.method ?? "GET");
  });

it("200 gives the paid deposit; 202 gives the processing one", async () => {
  answer(() => Response.json(paid));
  expect(await confirmDeposit(TOKEN, BODY)).toEqual({ kind: "deposit", deposit: paid });
  answer(() => Response.json({ ...paid, status: "processing" }, { status: 202 }));
  const out = await confirmDeposit(TOKEN, BODY);
  expect(out.kind === "deposit" && out.deposit.status).toBe("processing");
});

it("a duplicate payment re-reads the link and shows its payment", async () => {
  answer((u, m) =>
    m === "POST"
      ? Response.json({ code: "DUPLICATE_PAYMENT", message: "x" }, { status: 400 })
      : Response.json({ payment: paid }),
  );
  expect(await confirmDeposit(TOKEN, BODY)).toEqual({ kind: "deposit", deposit: paid });
  expect(paths.at(-1)).toBe(`GET /v1/public/links/${TOKEN}`);
});

it("another 400 says the payment failed", async () => {
  answer(() => Response.json({ code: "REJECT_CARD_COMPANY", message: "x" }, { status: 400 }));
  expect(await confirmDeposit(TOKEN, BODY)).toEqual({
    kind: "failed",
    message: "결제하지 못했습니다. 다시 시도해 주세요.",
  });
});

it("a 404 says the payment was not found, not that the link is gone", async () => {
  answer(() => Response.json({ message: "Not Found" }, { status: 404 }));
  expect(await confirmDeposit(TOKEN, BODY)).toEqual({
    kind: "failed",
    message: "결제 정보를 찾지 못했습니다. 견적서로 돌아가 다시 시도해 주세요.",
  });
});
