import { demoMessage } from "./action-messages";
import { MAX_PHOTO_BYTES } from "./shrink-photo";

/** A shrunk photo's limit plus room for the multipart boundaries and part headers. */
export const MAX_UPLOAD_BYTES = MAX_PHOTO_BYTES + 64 * 1024;

const MESSAGES: Record<number, string> = {
  400: "사진 파일을 첨부해 주세요.",
  401: "로그인이 필요합니다.",
  403: "이 작업을 할 수 없습니다.",
  404: "공정을 찾을 수 없습니다. 화면을 새로 고쳐 주세요.",
  409: "공정 하나에 사진은 30장까지 올릴 수 있습니다.",
  413: "사진이 너무 큽니다.",
  415: "JPEG, PNG, WebP 사진만 올릴 수 있습니다.",
  429: "요청이 많습니다. 잠시 후 다시 시도해 주세요.",
  503: "서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.",
};

/** What the staff screen says for an upload that did not go through. */
export function uploadMessage(status: number): string {
  return (
    MESSAGES[status] ?? "사진을 올리지 못했습니다. 잠시 후 다시 시도해 주세요."
  );
}

const refuse = (status: number) =>
  Response.json({ message: uploadMessage(status) }, { status });

/**
 * Passes a photo upload from the browser to the API as a stream (proxy.ts has already buffered it,
 * up to 5 MB). Refuses cross-site posts and anything over the limit before a byte is sent on.
 */
export async function forwardPhotoUpload(
  request: Request,
  deps: {
    url: string;
    headers: Record<string, string>;
    fetchImpl?: typeof fetch;
  },
): Promise<Response> {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return refuse(403);
  const length = Number(request.headers.get("content-length") ?? NaN);
  if (!Number.isFinite(length) || length > MAX_UPLOAD_BYTES) return refuse(413);
  const type = request.headers.get("content-type") ?? "";
  if (!type.startsWith("multipart/form-data") || !request.body)
    return refuse(400);

  let res: Response;
  try {
    res = await (deps.fetchImpl ?? fetch)(deps.url, {
      method: "POST",
      headers: {
        ...deps.headers,
        "content-type": type,
        "content-length": String(length),
      },
      body: request.body,
      duplex: "half",
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    } as RequestInit & { duplex: "half" });
  } catch {
    return refuse(503);
  }
  if (res.status === 403) {
    const body = (await res.json().catch(() => null)) as {
      message?: unknown;
    } | null;
    const message = demoMessage(String(body?.message)) ?? uploadMessage(403);
    return Response.json({ message }, { status: 403 });
  }
  if (!res.ok) {
    await res.body?.cancel();
    return refuse(res.status);
  }
  // A sleeping server's host answers 200 with its own HTML page.
  const photo: unknown = await res.json().catch(() => null);
  return photo ? Response.json(photo, { status: res.status }) : refuse(503);
}
