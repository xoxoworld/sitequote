import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // @sitequote/shared ships TypeScript source, not a build.
  transpilePackages: ["@sitequote/shared"],
};

export default nextConfig;
