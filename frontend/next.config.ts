import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Lets test builds use their own folder (e.g. NEXT_DIST_DIR=.next-test) while `next dev` owns .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  typedRoutes: false,
  allowedDevOrigins: ["127.0.0.1", "localhost"],
};

export default nextConfig;
