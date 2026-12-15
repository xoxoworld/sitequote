import { NextResponse, type NextRequest } from "next/server";
import { clientIpFrom, forwardingHeaders } from "./lib/client-ip";
import { needsRefresh, refreshSession } from "./lib/refresh";
import { ACCESS_COOKIE, clearSession, REFRESH_COOKIE, setSession } from "./lib/session";

/**
 * Every staff page passes through here before it renders. No refresh cookie → sign-in.
 * An access token that is missing or about to expire is rotated now, and the new pair is
 * written both to the response and to this request's cookies, so the render uses it.
 */
export async function proxy(request: NextRequest) {
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;
  if (!refreshToken) return toLogin(request);

  const accessToken = request.cookies.get(ACCESS_COOKIE)?.value;
  if (!needsRefresh(accessToken, Date.now() / 1000)) return NextResponse.next();
  // A prefetch must not rotate the token: a navigation racing it would present the old
  // refresh token, which the API treats as reuse and revokes the whole session.
  if (request.headers.get("next-router-prefetch")) return NextResponse.next();

  const pair = await refreshSession(refreshToken, forwardingHeaders(clientIpFrom(request.headers)));
  if (!pair) return toLogin(request);

  request.cookies.set(ACCESS_COOKIE, pair.accessToken);
  request.cookies.set(REFRESH_COOKIE, pair.refreshToken);
  const response = NextResponse.next({ request: { headers: request.headers } });
  setSession(response.cookies, pair);
  return response;
}

function toLogin(request: NextRequest) {
  const url = new URL("/login", request.url);
  url.search = "";
  url.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
  // A button's Server Action is a fetch: it would follow a 307 and POST to /login, and the
  // router would show an error page. Answer the way Next answers an action's redirect():
  // 200 with x-action-redirect, which the router turns into a navigation.
  const response = request.headers.has("next-action")
    ? new NextResponse(null, { headers: { "x-action-redirect": `${url.pathname}${url.search};replace` } })
    : NextResponse.redirect(url);
  clearSession(response.cookies);
  return response;
}

export const config = {
  // Everything except the sign-in page, the health page and Next's own files.
  matcher: ["/((?!login|status|q/|_next/|favicon.ico).*)"],
};
