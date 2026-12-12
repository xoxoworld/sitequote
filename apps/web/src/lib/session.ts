import type { TokenPair } from "./refresh";

export const ACCESS_COOKIE = "sq_access";
export const REFRESH_COOKIE = "sq_refresh";

const ACCESS_MAX_AGE = 15 * 60;
const REFRESH_MAX_AGE = 14 * 24 * 60 * 60;

/** Anything with Next's cookie `set`/`delete` (cookies(), NextResponse.cookies). */
type CookieWriter = {
  set(name: string, value: string, options: Record<string, unknown>): unknown;
  delete(name: string): unknown;
};

function options(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge,
  };
}

export function setSession(store: CookieWriter, tokens: TokenPair): void {
  store.set(ACCESS_COOKIE, tokens.accessToken, options(ACCESS_MAX_AGE));
  store.set(REFRESH_COOKIE, tokens.refreshToken, options(REFRESH_MAX_AGE));
}

export function clearSession(store: CookieWriter): void {
  store.delete(ACCESS_COOKIE);
  store.delete(REFRESH_COOKIE);
}
