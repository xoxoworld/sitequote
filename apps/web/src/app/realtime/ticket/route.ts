import { api } from "@/lib/api";

/**
 * Trades the signed-in staff member's cookie for a single-use socket ticket. The access
 * token itself never reaches the browser.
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
    { ticket: result.data.ticket },
    { headers: { "cache-control": "no-store" } },
  );
}
