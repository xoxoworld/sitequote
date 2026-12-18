import { readFileSync } from "node:fs";
import { join } from "node:path";

export const API = "http://localhost:4000/v1";
export const PASSWORD = "correct horse battery";
export const USERS_FILE = join(__dirname, ".auth-users.json");
export const stateFile = (role: "manager" | "estimator") =>
  join(__dirname, ".auth", `${role}.json`);

export type Users = {
  owner: string;
  manager: string;
  estimator: string;
  estimatorToken: string;
  managerToken: string;
  /** The company's integration key, made by the owner (stage 7). */
  integrationKey: string;
};

export function users(): Users {
  return JSON.parse(readFileSync(USERS_FILE, "utf8")) as Users;
}

export async function call<T>(
  method: string,
  path: string,
  body?: unknown,
  token?: string,
): Promise<T> {
  const res = await fetch(API + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

/** A date a month out, as the API's validUntil wants it. */
export function monthAhead(): string {
  return new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
}

/** Through the API as the estimator: a request and its quote, version 1 filled and (optionally) submitted. */
export async function quoteInReview(
  customerName: string,
  submit = true,
): Promise<string> {
  const token = users().estimatorToken;
  const request = await call<{ id: string }>(
    "POST",
    "/quote-requests",
    {
      customerName,
      customerPhone: "01055556666",
      region: "서울 성동구",
      category: "욕실",
      description: "욕실 방수 공사",
    },
    token,
  );
  const quote = await call<{ id: string }>(
    "POST",
    `/quote-requests/${request.id}/quote`,
    undefined,
    token,
  );
  await call(
    "PUT",
    `/quotes/${quote.id}/versions/1/content`,
    {
      validUntil: monthAhead(),
      items: [{ name: "방수", unit: "m²", quantity: "8", unitPrice: 55000 }],
    },
    token,
  );
  if (submit)
    await call(
      "POST",
      `/quotes/${quote.id}/versions/1/submit`,
      undefined,
      token,
    );
  return quote.id;
}

/** Through the API: an estimator's quote approved by the manager (발송대기). */
export async function readyToSend(customerName: string): Promise<string> {
  const quoteId = await quoteInReview(customerName);
  await call(
    "POST",
    `/quotes/${quoteId}/versions/1/approve`,
    undefined,
    users().managerToken,
  );
  return quoteId;
}

/** Through the API: sent to the customer; returns the quote id and the customer link (path only). */
export async function sentQuote(
  customerName: string,
): Promise<{ quoteId: string; link: string }> {
  const quoteId = await readyToSend(customerName);
  const { linkUrl } = await call<{ linkUrl: string }>(
    "POST",
    `/quotes/${quoteId}/versions/1/send`,
    {},
    users().managerToken,
  );
  return { quoteId, link: new URL(linkUrl).pathname };
}

type Item = { name: string; unit: string; quantity: string; unitPrice: number };

/**
 * Through the API: sent and accepted by the customer — the contract, with one step per trade.
 * The items default to two trades, so the quote has the steps 철거 and 방수.
 */
export async function acceptedQuote(
  customerName: string,
  items: Item[] = [
    { name: "철거", unit: "식", quantity: "1", unitPrice: 300000 },
    { name: "방수", unit: "m²", quantity: "8", unitPrice: 55000 },
  ],
): Promise<{ quoteId: string; link: string; token: string }> {
  const quoteId = await quoteInReview(customerName, false);
  const { estimatorToken, managerToken } = users();
  await call(
    "PUT",
    `/quotes/${quoteId}/versions/1/content`,
    { validUntil: monthAhead(), items },
    estimatorToken,
  );
  await call(
    "POST",
    `/quotes/${quoteId}/versions/1/submit`,
    undefined,
    estimatorToken,
  );
  await call(
    "POST",
    `/quotes/${quoteId}/versions/1/approve`,
    undefined,
    managerToken,
  );
  const { linkUrl } = await call<{ linkUrl: string }>(
    "POST",
    `/quotes/${quoteId}/versions/1/send`,
    {},
    managerToken,
  );
  const link = new URL(linkUrl).pathname;
  const token = link.split("/").at(-1)!;
  await call("POST", `/public/links/${token}/accept`);
  return { quoteId, link, token };
}

/** A partner inquiry, as the jayeon homepage sends it; returns the new request's id. */
export async function inboundInquiry(
  name: string,
  idempotencyKey: string = crypto.randomUUID(),
): Promise<string> {
  const res = await fetch(`${API}/integrations/inquiries`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${users().integrationKey}`,
      "idempotency-key": idempotencyKey,
    },
    body: JSON.stringify({
      name,
      phone: "010-1234-5678",
      category: "주거",
      region: "경기 화성시",
      description: "30평 아파트 욕실 두 곳 리모델링 상담 부탁드립니다.",
    }),
  });
  if (res.status !== 201) throw new Error(`inquiry → ${res.status} ${await res.text()}`);
  return ((await res.json()) as { id: string }).id;
}
