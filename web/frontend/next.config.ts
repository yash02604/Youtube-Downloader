import type { NextConfig } from "next";
const config: NextConfig = {
  outputFileTracingRoot: process.cwd(),
  turbopack: { root: process.cwd() },
  async rewrites() {
    // Opt-in for the loopback-only standalone production web application.
    // Vercel owns /api routing and must never proxy to its own localhost.
    if (process.env.VERCEL === "1" || process.env.DOWNLOADER_LOCAL_WEB !== "1") {
      return [];
    }
    return [{ source: "/api/:path*", destination: "http://127.0.0.1:8000/api/:path*" }];
  },
};
export default config;
