import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // R6 (PERF-BASELINE.md): accept trailing-slash URLs as-is instead of
  // 308-redirecting them. Every generic navigation (/web/<host>/, from the
  // address bar) and every Pijar path with a trailing slash used to pay
  // one extra round-trip (308 -> same URL without the slash) before the
  // route handler ran. Both forms are now served directly by the same
  // handler. Verified in staging: /web/example.com/ and /web/example.com
  // both 200, /pijar/portal/.../login/ still 200.
  skipTrailingSlashRedirect: true,
};

export default nextConfig;
