import { clientIpFrom, forwardingHeaders } from "@/lib/client-ip";
import { isLinkToken } from "@/lib/link-token";
import { proxyPdf } from "@/lib/pdf-proxy";

/** The customer's PDF download, streamed from the API. */
export async function GET(request: Request, { params }: RouteContext<"/q/[token]/pdf">) {
  const { token } = await params;
  if (!isLinkToken(token)) return new Response("파일을 찾을 수 없습니다.", { status: 404 });
  return proxyPdf(`/public/links/${token}/pdf`, forwardingHeaders(clientIpFrom(request.headers)));
}
