import { API_PREFIX } from "@sitequote/shared";
import { cookies } from "next/headers";
import { clientIpFrom, forwardingHeaders } from "@/lib/client-ip";
import { forwardPhotoUpload, uploadMessage } from "@/lib/photo-upload";
import { apiUrl } from "@/lib/server-env";
import { ACCESS_COOKIE } from "@/lib/session";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A staff member's step photo upload. Server Actions cap bodies at 1 MB, so the browser posts
 * the multipart body here and it is streamed on to the API with the session's token.
 */
export async function POST(request: Request, { params }: RouteContext<"/files/progress/steps/[stepId]/photos">) {
  const { stepId } = await params;
  if (!UUID.test(stepId)) return Response.json({ message: uploadMessage(404) }, { status: 404 });
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  return forwardPhotoUpload(request, {
    url: `${apiUrl()}${API_PREFIX}/progress/steps/${stepId}/photos`,
    headers: {
      ...forwardingHeaders(clientIpFrom(request.headers)),
      ...(token && { authorization: `Bearer ${token}` }),
    },
  });
}
