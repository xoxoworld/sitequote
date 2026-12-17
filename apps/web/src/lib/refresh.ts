import { API_PREFIX } from "@sitequote/shared";
import { decodeExp } from "./jwt-exp";
import { apiUrl } from "./server-env";

/** Refresh this long before the access token expires, so a request never carries a dead one. */
const MARGIN_SECONDS = 60;

export type TokenPair = { accessToken: string; refreshToken: string };

export function needsRefresh(
  accessToken: string | undefined,
  nowSec: number,
): boolean {
  if (!accessToken) return true;
  const exp = decodeExp(accessToken);
  return exp === null || exp - nowSec <= MARGIN_SECONDS;
}

/** Rotates the refresh token once; null when the API refuses it or cannot be reached. */
export async function fetchRefresh(
  refreshToken: string,
  fetchImpl: typeof fetch = fetch,
  forward: Record<string, string> = {},
): Promise<TokenPair | null> {
  try {
    const res = await fetchImpl(`${apiUrl()}${API_PREFIX}/auth/token/refresh`, {
      method: "POST",
      headers: { ...forward, "content-type": "application/json" },
      body: JSON.stringify({ refreshToken }),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<TokenPair>;
    return body.accessToken && body.refreshToken
      ? { accessToken: body.accessToken, refreshToken: body.refreshToken }
      : null;
  } catch {
    return null;
  }
}

type Held = { result: Promise<TokenPair | null>; settledAt: number | null };

/**
 * The API rotates refresh tokens and treats a second use of one as theft, revoking the whole
 * session. Requests from one browser can arrive together (two tabs, a double click, a link
 * clicked before the last one answered), so callers presenting the same refresh token share one
 * call, and its new pair is handed to latecomers for holdMs after it arrives. Failures are not
 * held. Per process: web servers that do not share this one are covered by the API, which
 * does the same for callers holding WEB_PROXY_SECRET (apps/api/src/auth/shared-refresh.ts).
 */
export function createRefresher(
  run: (
    refreshToken: string,
    forward: Record<string, string>,
  ) => Promise<TokenPair | null>,
  {
    holdMs = 30_000,
    now = Date.now,
  }: { holdMs?: number; now?: () => number } = {},
) {
  const held = new Map<string, Held>();
  return (
    refreshToken: string,
    forward: Record<string, string> = {},
  ): Promise<TokenPair | null> => {
    const t = now();
    for (const [key, entry] of held) {
      if (entry.settledAt !== null && t - entry.settledAt > holdMs)
        held.delete(key);
    }
    const existing = held.get(refreshToken);
    if (existing) return existing.result;

    const entry: Held = { result: run(refreshToken, forward), settledAt: null };
    held.set(refreshToken, entry);
    void entry.result.then((pair) => {
      if (pair) entry.settledAt = now();
      else held.delete(refreshToken);
    });
    return entry.result;
  };
}

export const refreshSession = createRefresher((refreshToken, forward) =>
  fetchRefresh(refreshToken, fetch, forward),
);
