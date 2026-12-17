import { describe, expect, it, vi } from "vitest";
import {
  MAX_UPLOAD_BYTES,
  forwardPhotoUpload,
  uploadMessage,
} from "./photo-upload";

const URL_ = "http://api.test/v1/progress/steps/s1/photos";
const BOUNDARY = "----x";

function upload(
  opts: {
    size?: number;
    site?: string | null;
    type?: string;
    length?: string | null;
  } = {},
) {
  const body = new Uint8Array(opts.size ?? 100);
  const headers = new Headers({
    "content-type": opts.type ?? `multipart/form-data; boundary=${BOUNDARY}`,
  });
  if (opts.length !== null)
    headers.set("content-length", opts.length ?? String(body.length));
  if (opts.site !== null)
    headers.set("sec-fetch-site", opts.site ?? "same-origin");
  return new Request("http://web.test/files/progress/steps/s1/photos", {
    method: "POST",
    headers,
    body,
  });
}

const deps = (fetchImpl: typeof fetch) => ({
  url: URL_,
  headers: { authorization: "Bearer tok" },
  fetchImpl,
});

describe("forwardPhotoUpload", () => {
  it("a cross-site post is refused with 403 and never reaches the API", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const res = await forwardPhotoUpload(
      upload({ site: "cross-site" }),
      deps(fetchImpl),
    );
    expect(res.status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("a body over the limit is refused with 413 and the Korean text, without fetching", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const res = await forwardPhotoUpload(
      upload({ length: String(MAX_UPLOAD_BYTES + 1) }),
      deps(fetchImpl),
    );
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({
      message: "사진이 너무 큽니다.",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("a missing content-length is refused with 413", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const res = await forwardPhotoUpload(
      upload({ length: null }),
      deps(fetchImpl),
    );
    expect(res.status).toBe(413);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("a body that is not multipart is refused with 400", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const res = await forwardPhotoUpload(
      upload({ type: "application/json" }),
      deps(fetchImpl),
    );
    expect(res.status).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("a multipart body is forwarded with its content type, the token and duplex half", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({ id: "p1", state: "processing" }, { status: 201 }),
    );
    const res = await forwardPhotoUpload(
      upload({ size: 4 * 1024 * 1024 }),
      deps(fetchImpl),
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: "p1", state: "processing" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit & { duplex?: string },
    ];
    expect(url).toBe(URL_);
    expect(init.method).toBe("POST");
    expect(init.duplex).toBe("half");
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe("Bearer tok");
    expect(headers.get("content-type")).toBe(
      `multipart/form-data; boundary=${BOUNDARY}`,
    );
    expect(init.body).toBeInstanceOf(ReadableStream);
  });

  it("API refusals become the Korean message with the same status", async () => {
    for (const [status, text] of [
      [415, "JPEG, PNG, WebP 사진만 올릴 수 있습니다."],
      [409, "공정 하나에 사진은 30장까지 올릴 수 있습니다."],
      [413, "사진이 너무 큽니다."],
      [500, "사진을 올리지 못했습니다. 잠시 후 다시 시도해 주세요."],
    ] as const) {
      const fetchImpl = vi.fn<typeof fetch>(async () =>
        Response.json({ message: "x" }, { status }),
      );
      const res = await forwardPhotoUpload(upload(), deps(fetchImpl));
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ message: text });
    }
  });

  it("a demo limit is passed on in Korean; any other 403 is not", async () => {
    for (const [message, text] of [
      ["Demo limit reached", "데모 한도에 도달했습니다. 내일 초기화됩니다."],
      ["Forbidden resource", "이 작업을 할 수 없습니다."],
    ]) {
      const res = await forwardPhotoUpload(
        upload(),
        deps(async () => Response.json({ message }, { status: 403 })),
      );
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ message: text });
    }
  });

  it("the host's HTML loading page with status 200 is 503, not a stored photo", async () => {
    const res = await forwardPhotoUpload(
      upload(),
      deps(
        async () =>
          new Response("<html></html>", {
            headers: { "content-type": "text/html" },
          }),
      ),
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ message: uploadMessage(503) });
  });

  it("an unreachable API is 503 with the Korean text", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    const res = await forwardPhotoUpload(upload(), deps(fetchImpl));
    expect(res.status).toBe(503);
    expect(uploadMessage(503)).toBe(
      "서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.",
    );
  });
});
