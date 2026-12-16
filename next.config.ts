import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Inlined into the browser bundle at build time (the SDK needs both in the browser). Amplify
  // sets them on every deployment. Both are public: the data API is protected by grants + RLS.
  env: {
    AMPLIFY_BACKEND_URL: process.env.AMPLIFY_BACKEND_URL,
    AMPLIFY_BACKEND_PUBLISHABLE_KEY: process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY,
  },
  cacheComponents: true,
  // The starter's /protected page is gone; keep old links working.
  async redirects() {
    return [
      { source: "/protected", destination: "/dashboard", permanent: true },
    ];
  },
  // Service worker headers from the Next.js PWA guide: never cache the worker file itself.
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          {
            key: "Content-Type",
            value: "application/javascript; charset=utf-8",
          },
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
          {
            key: "Content-Security-Policy",
            value: "default-src 'self'; script-src 'self'",
          },
        ],
      },
    ];
  },
  partialPrefetching: true,
  experimental: {
    serverActions: {
      // QR uploads: 5 MB file + multipart overhead (docs: leave 10-20 KB extra).
      bodySizeLimit: "6mb",
    },
  },
};

export default nextConfig;
