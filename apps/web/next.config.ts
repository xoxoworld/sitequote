import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // proxy.ts buffers request bodies up to this size. Photos are shrunk in the browser to 4 MB
    // at most, and Vercel takes no more than 4.5 MB.
    proxyClientMaxBodySize: "5mb",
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
