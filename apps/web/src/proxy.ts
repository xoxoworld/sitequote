import { NextResponse, type NextRequest } from "next/server";
import { clientIpFrom, forwardingHeaders } from "./lib/client-ip";
import { fetchApiAwake } from "./lib/awake";
import { needsRefresh, refreshSession } from "./lib/refresh";
import { apiUrl } from "./lib/server-env";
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

  // Asked first, and the refresh never cut short: a sleeping API could still rotate the token
  // after we stopped waiting, and the browser's old one would then count as stolen.
  if (!(await fetchApiAwake(apiUrl()))) return toWaiting(request);

  const pair = await refreshSession(refreshToken, forwardingHeaders(clientIpFrom(request.headers)));
  if (!pair) return toLogin(request);

  request.cookies.set(ACCESS_COOKIE, pair.accessToken);
  request.cookies.set(REFRESH_COOKIE, pair.refreshToken);
  const response = NextResponse.next({ request: { headers: request.headers } });
  setSession(response.cookies, pair);
  return response;
}

/** The API sleeps: wait for it on a page of its own and keep the session as it is. */
function toWaiting(request: NextRequest) {
  if (/^\/(files|realtime)\//.test(request.nextUrl.pathname)) {
    return NextResponse.json(
      { message: "서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요." },
      { status: 503 },
    );
  }
  return sendTo("/wake", request);
}

function toLogin(request: NextRequest) {
  const response = sendTo("/login", request);
  clearSession(response.cookies);
  return response;
}

/** Redirects to a page that comes back here afterwards. */
function sendTo(page: string, request: NextRequest) {
  const url = new URL(page, request.url);
  url.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
  // A button's Server Action is a fetch: it would follow a 307 and POST to /login, and the
  // router would show an error page. Answer the way Next answers an action's redirect():
  // 200 with x-action-redirect, which the router turns into a navigation.
  return request.headers.has("next-action")
    ? new NextResponse(null, { headers: { "x-action-redirect": `${url.pathname}${url.search};replace` } })
    : NextResponse.redirect(url);
}

export const config = {
  // Everything except the sign-in page, the pages a sleeping server leads to, the health page,
  // customer links, the share image (link previews have no session) and Next's own files.
  matcher: ["/((?!login|wake|demo/|status|q/|_next/|favicon.ico|opengraph-image.png).*)"],
};
