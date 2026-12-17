import { NextResponse } from "next/server";
import { fetchApiAwake } from "@/lib/awake";
import { publicApi } from "@/lib/public-api";
import { apiUrl } from "@/lib/server-env";

const KINDS = new Set(["pending", "progress"]);

/**
 * A fixed address for today's example customer page: its token changes with every reset. With no
 * link to show (a visitor took the quote back) it leads to the usual "link not found" page.
 */
export async function GET(
  request: Request,
  { params }: RouteContext<"/demo/customer/[kind]">,
) {
  const { kind } = await params;
  if (!KINDS.has(kind)) return new Response("Not found", { status: 404 });
  const go = (path: string) =>
    NextResponse.redirect(new URL(path, request.url), {
      headers: { "cache-control": "no-store" },
    });
  if (!(await fetchApiAwake(apiUrl())))
    return go(`/wake?next=${encodeURIComponent(`/demo/customer/${kind}`)}`);
  const result = await publicApi<{ token: string }>(
    "GET",
    `/public/demo/links/${kind}`,
  );
  return go(result.ok ? `/q/${result.data.token}` : "/q/none");
}
