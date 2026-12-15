import "server-only";
import { API_PREFIX } from "@sitequote/shared";
import { apiUrl } from "./server-env";

const REFUSED: Record<number, string> = {
  401: "로그인이 필요합니다.",
  404: "파일을 찾을 수 없습니다.",
  409: "PDF를 만들고 있습니다. 잠시 후 다시 시도해 주세요.",
  429: "요청이 많습니다. 잠시 후 다시 시도해 주세요.",
};

/**
 * Streams a PDF from the API to the browser (the bucket stays private). Refusals become a short
 * Korean text with the same status.
 */
export async function proxyPdf(
  path: string,
  headers: Record<string, string>,
): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${apiUrl()}${API_PREFIX}${path}`, {
      headers,
      cache: "no-store",
    });
  } catch {
    return text(503, "서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.");
  }
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    return text(
      res.status,
      REFUSED[res.status] ?? "파일을 내려받지 못했습니다.",
    );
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
