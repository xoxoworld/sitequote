import { API_PREFIX } from "@sitequote/shared";
import { decodeExp } from "./jwt-exp";
import { apiUrl } from "./server-env";

/** Refresh this long before the access token expires, so a request never carries a dead one. */
const MARGIN_SECONDS = 60;

export type TokenPair = { accessToken: string; refreshToken: string };

export function needsRefresh(accessToken: string | undefined, nowSec: number): boolean {
  if (!accessToken) return true;
  const exp = decodeExp(accessToken);
  return exp === null || exp - nowSec <= MARGIN_SECONDS;
}

/** Rotates the refresh token; null when the API refuses it or cannot be reached. */
export async function refreshSession(refreshToken: string, fetchImpl: typeof fetch = fetch): Promise<TokenPair | null> {
  try {
    const res = await fetchImpl(`${apiUrl()}${API_PREFIX}/auth/token/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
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
