import { cookies } from "next/headers";
import { clientIpFrom, forwardingHeaders } from "@/lib/client-ip";
import { proxyFile } from "@/lib/file-proxy";
import { ACCESS_COOKIE } from "@/lib/session";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIZES = new Set(["original", "view", "thumb"]);

/** A step photo for staff: the original as uploaded, or the rendered view / thumb. */
export async function GET(request: Request, { params }: RouteContext<"/files/progress/photos/[photoId]/[size]">) {
  const { photoId, size } = await params;
  if (!UUID.test(photoId) || !SIZES.has(size)) return new Response("사진을 찾을 수 없습니다.", { status: 404 });
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  return proxyFile(
    `/progress/photos/${photoId}/${size}`,
    {
      ...forwardingHeaders(clientIpFrom(request.headers)),
      ...(token && { authorization: `Bearer ${token}` }),
    },
    "image",
  );
}
