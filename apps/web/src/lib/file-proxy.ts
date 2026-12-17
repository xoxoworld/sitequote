import "server-only";
import { API_PREFIX } from "@sitequote/shared";
import { apiUrl } from "./server-env";

export type FileKind = "pdf" | "image";

const UNREACHABLE = "서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.";
const TYPE: Record<FileKind, RegExp> = {
  pdf: /^application\/pdf\b/,
  image: /^image\//,
};

const REFUSED: Record<FileKind, Record<number, string>> = {
  pdf: {
    401: "로그인이 필요합니다.",
    404: "파일을 찾을 수 없습니다.",
    409: "PDF를 만들고 있습니다. 잠시 후 다시 시도해 주세요.",
    429: "요청이 많습니다. 잠시 후 다시 시도해 주세요.",
  },
  image: {
    401: "로그인이 필요합니다.",
    404: "사진을 찾을 수 없습니다.",
    409: "사진을 처리하고 있습니다. 잠시 후 다시 시도해 주세요.",
    429: "요청이 많습니다. 잠시 후 다시 시도해 주세요.",
  },
};

/**
 * Streams a file (a PDF or a step photo) from the API to the browser, so the bucket stays
 * private. Refusals become a short Korean text with the same status.
 */
export async function proxyFile(
  path: string,
  headers: Record<string, string>,
  kind: FileKind,
): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${apiUrl()}${API_PREFIX}${path}`, {
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return text(503, UNREACHABLE);
  }
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    return text(
      res.status,
      REFUSED[kind][res.status] ?? "파일을 내려받지 못했습니다.",
    );
  }
  // A sleeping server's host answers 200 with its own HTML page.
  const type = res.headers.get("content-type") ?? "";
  if (!TYPE[kind].test(type)) {
    await res.body.cancel();
    return text(503, UNREACHABLE);
  }
  if (kind === "image") {
    return new Response(res.body, {
      headers: {
        "content-type": type,
        "content-disposition": "inline",
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  }
  return new Response(res.body, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition":
        res.headers.get("content-disposition") ?? "attachment",
      "cache-control": "private, no-store",
    },
  });
}

function text(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
