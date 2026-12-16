import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // proxy.ts buffers request bodies up to this size; photo uploads are up to 10 MB plus the
    // multipart overhead, so the default 10 MB would cut the largest ones short.
    proxyClientMaxBodySize: "11mb",
  },
  async headers() {
    return [
      {
        // Customer links carry their key in the path: never send it on as a referrer, never
        // index it, never cache it.
        source: "/q/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "private, no-store" },
        ],
      },
    ];
  },
};

export default nextConfig;
