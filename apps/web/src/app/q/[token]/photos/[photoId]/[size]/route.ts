import { clientIpFrom, forwardingHeaders } from "@/lib/client-ip";
import { proxyFile } from "@/lib/file-proxy";
import { isLinkToken } from "@/lib/link-token";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIZES = new Set(["view", "thumb"]);

/** A step photo on the customer's link: only the rendered sizes, only this link's photos. */
export async function GET(request: Request, { params }: RouteContext<"/q/[token]/photos/[photoId]/[size]">) {
  const { token, photoId, size } = await params;
  if (!isLinkToken(token) || !UUID.test(photoId) || !SIZES.has(size)) {
    return new Response("사진을 찾을 수 없습니다.", { status: 404 });
  }
  return proxyFile(
    `/public/links/${token}/photos/${photoId}/${size}`,
    forwardingHeaders(clientIpFrom(request.headers)),
    "image",
  );
}
