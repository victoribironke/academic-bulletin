import type { NextConfig } from "next";
import { securityHeaders } from "./lib/security-headers";

const nextConfig: NextConfig = {
  // DAP's security test, December 3, 2026 (issue 4): responses don't name
  // the framework (no "x-powered-by: Next.js").
  poweredByHeader: false,

  // pdfkit reads its built-in font files from disk at runtime, so load it
  // from node_modules instead of bundling it.
  serverExternalPackages: ["pdfkit"],

  // The installable app compares the build a page loaded with the one live
  // (components/pwa/pwa-register.tsx); Railway names each build's commit.
  env: {
    NEXT_PUBLIC_BUILD_ID: process.env.RAILWAY_GIT_COMMIT_SHA ?? "dev",
  },

  // The proxy reads each request's body first, up to 10 MB by default; a
  // whole-bulletin proof from Babcock Press (task N7) is up to 60 MB.
  experimental: {
    proxyClientMaxBodySize: "64mb",
  },

  // Every response, pages and API alike, carries the security headers.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders({
          development: process.env.NODE_ENV === "development",
        }),
      },
    ];
  },
};

export default nextConfig;
