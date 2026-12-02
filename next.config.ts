import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // P2-7: the parent page must never be framed by another site — anyone
  // could load this app inside their own iframe and overlay a fake UI on
  // top of the Pijar login form (clickjacking the session). frame-ancestors
  // 'none' forbids all framing of this origin.
  // Source is "/" ONLY, deliberately not "/:path*": the /pijar/* and /web/*
  // relay responses are MEANT to be framed — by this app's own iframes.
  // A frame-ancestors header on them would make the browser refuse to load
  // every proxied page inside the app. The app has no other own pages.
  async headers() {
    return [
      {
        source: "/",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'none'",
          },
        ],
      },
      {
        // Aset OCR Tesseract.js (public/ocr/*): file statis berversi
        // konten — wasm + traineddata tidak berubah tanpa ganti pin
        // versi; immutable aman (hemat ~5,8 MB di kunjungan ulang;
        // traineddata juga di-cache IndexedDB oleh Tesseract).
        source: "/ocr/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        // Static brand assets, no user data: revalidating them on every
        // fresh visit (Next's default `public, max-age=0`) buys nothing.
        // 1 day + SWR; a rebrand would take at most a day to propagate.
        // RECONCILE: retargeted from /favicon.svg (INSTANT-REBASE) back
        // to the rebrand assets, as BATCH-2 MERGE originally had them —
        // both files now exist in public/.
        source: "/favicon.ico",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400, stale-while-revalidate=86400",
          },
        ],
      },
      {
        // Same cache rule for the toolbar brand logo (see above).
        source: "/pijar-logo.png",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400, stale-while-revalidate=86400",
          },
        ],
      },
    ];
  },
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
