import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    serverActions: {
      // QR uploads: 5 MB file + multipart overhead (docs: leave 10-20 KB extra).
      bodySizeLimit: "6mb",
    },
  },
};

export default nextConfig;
