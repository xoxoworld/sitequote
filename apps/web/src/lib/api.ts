import "server-only";
import { API_PREFIX } from "@sitequote/shared";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { clientIpFrom, forwardingHeaders } from "./client-ip";
import { apiUrl } from "./server-env";
import { ACCESS_COOKIE } from "./session";

export type ApiResult<T> =
  | { ok: true; data: T }
  /** `code` is the body's machine code (payment errors carry one), when it has one. */
  | { ok: false; status: number; message: string; code?: string };
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** How long one call may take. A sleeping server is waited for in the browser, not here. */
export const callTimeoutMs = (method: Method) =>
  method === "GET" ? 10_000 : 30_000;

const UNREACHABLE = {
  ok: false,
  status: 503,
  message: "API unreachable",
} as const;

/** An API caller with its base URL, token source and fetch injected (tests use fakes). */
export function createApi(deps: {
  baseUrl: string;
  token: () => Promise<string | undefined>;
  /** Headers naming the person's address for the API's rate limits (see client-ip.ts). */
  forward?: () => Promise<Record<string, string>>;
  fetchImpl?: typeof fetch;
  timeoutMs?: (method: Method) => number;
}) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  return async function call<T>(
    method: Method,
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<ApiResult<T>> {
    const headers = new Headers(
      deps.forward ? await deps.forward() : undefined,
    );
    for (const [name, value] of Object.entries(extraHeaders ?? {}))
      headers.set(name, value);
    const token = await deps.token();
    if (token) headers.set("authorization", `Bearer ${token}`);
    if (body !== undefined) headers.set("content-type", "application/json");
    let res: Response;
    try {
      res = await fetchImpl(`${deps.baseUrl}${API_PREFIX}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: "no-store",
        signal: AbortSignal.timeout((deps.timeoutMs ?? callTimeoutMs)(method)),
      });
    } catch {
      return UNREACHABLE;
    }
    const data: unknown =
      res.status === 204 ? undefined : await res.json().catch(() => undefined);
    // The API's only empty answer is 204: anything else without JSON is the host's loading page.
    if (res.ok && res.status !== 204 && data === undefined) return UNREACHABLE;
    if (res.ok) return { ok: true, data: data as T };
    const err = data as { message?: unknown; code?: unknown } | undefined;
    const message = err?.message;
    return {
      ok: false,
      status: res.status,
      ...(typeof err?.code === "string" ? { code: err.code } : {}),
      message: Array.isArray(message)
        ? String(message[0])
        : typeof message === "string"
          ? message
          : res.statusText,
    };
  };
}

/**
 * Calls the API as the signed-in staff member (the access token from the cookie). The cookie
 * is read first: that makes the render request-time, so API_URL is never read while prerendering.
 */
export async function api<T>(
  method: Method,
  path: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<ApiResult<T>> {
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  return createApi({
    baseUrl: apiUrl(),
    token: async () => token,
    forward: requestForwarding,
  })<T>(method, path, body, extraHeaders);
}

/** Forwarding headers for the browser request being handled now. */
export async function requestForwarding(): Promise<Record<string, string>> {
  return forwardingHeaders(clientIpFrom(await headers()));
}

/** For page reads: 401 → sign-in, 404 → not-found page, anything else is an error. */
export async function apiOrRedirect<T>(
  method: Method,
  path: string,
): Promise<T> {
  const result = await api<T>(method, path);
  if (result.ok) return result.data;
  if (result.status === 401) redirect("/login");
  if (result.status === 404) notFound();
  throw new Error(
    `API ${method} ${path} failed: ${result.status} ${result.message}`,
  );
}
