import { readFileSync } from "node:fs";
import { join } from "node:path";

export const API = "http://localhost:4000/v1";
export const PASSWORD = "correct horse battery";
export const USERS_FILE = join(__dirname, ".auth-users.json");
export const stateFile = (role: "manager" | "estimator") =>
  join(__dirname, ".auth", `${role}.json`);

export type Users = { owner: string; manager: string; estimator: string; estimatorToken: string };

export function users(): Users {
  return JSON.parse(readFileSync(USERS_FILE, "utf8")) as Users;
}

export async function call<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
  const res = await fetch(API + path, {
    method,
    headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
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
export async function quoteInReview(customerName: string, submit = true): Promise<string> {
  const token = users().estimatorToken;
  const request = await call<{ id: string }>(
    "POST",
    "/quote-requests",
    { customerName, customerPhone: "01055556666", region: "서울 성동구", category: "욕실", description: "욕실 방수 공사" },
    token,
  );
  const quote = await call<{ id: string }>("POST", `/quote-requests/${request.id}/quote`, undefined, token);
  await call(
    "PUT",
    `/quotes/${quote.id}/versions/1/content`,
    { validUntil: monthAhead(), items: [{ name: "방수", unit: "m²", quantity: "8", unitPrice: 55000 }] },
    token,
  );
  if (submit) await call("POST", `/quotes/${quote.id}/versions/1/submit`, undefined, token);
  return quote.id;
}
