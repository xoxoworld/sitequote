import { cookies } from "next/headers";
import { clientIpFrom, forwardingHeaders } from "@/lib/client-ip";
import { proxyFile } from "@/lib/file-proxy";
import { ACCESS_COOKIE } from "@/lib/session";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A staff member's PDF download (behind the session proxy like every staff path). */
export async function GET(request: Request, { params }: RouteContext<"/files/quotes/[id]/[no]">) {
  const { id, no } = await params;
  if (!UUID.test(id) || !/^[1-9]\d{0,5}$/.test(no)) return new Response("파일을 찾을 수 없습니다.", { status: 404 });
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  return proxyFile(`/quotes/${id}/versions/${no}/pdf`, {
    ...forwardingHeaders(clientIpFrom(request.headers)),
    ...(token && { authorization: `Bearer ${token}` }),
  }, "pdf");
}
