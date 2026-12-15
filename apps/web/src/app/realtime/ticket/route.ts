import { api } from "@/lib/api";
import { apiPublicUrl } from "@/lib/server-env";

/**
 * Trades the signed-in staff member's cookie for a single-use socket ticket and tells the
 * browser where the socket lives. The access token itself never reaches the browser.
 */
export async function POST(request: Request): Promise<Response> {
  // Only this site's own pages ask (browsers send Sec-Fetch-Site; other clients get no cookie).
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin")
    return new Response(null, { status: 403 });
  const result = await api<{ ticket: string }>("POST", "/realtime/tickets");
  if (!result.ok)
    return Response.json(
      { message: result.message },
      { status: result.status },
    );
  return Response.json(
    { ticket: result.data.ticket, url: apiPublicUrl() },
    { headers: { "cache-control": "no-store" } },
  );
}
