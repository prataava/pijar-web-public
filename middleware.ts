import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Virtual-path rewrite.
 *
 * The Pijar SPA is served inside an iframe at a virtual Pijar path such as
 * /smaspergcikinijakarta/login (the SPA derives the school slug from
 * location.pathname.split("/")[1] and routes on it). When the browser later
 * requests that virtual path — an iframe reload, a root-relative asset like
 * /main.1.23.3.js, or a full-page navigation the SPA triggers — this
 * middleware rewrites it server-side to the portal proxy
 * (/pijar/portal/<path>) so the page keeps working.
 *
 * The app's own routes are never rewritten: the root page (/), the /pijar/*
 * relay routes, Next.js internals (/_next/*), this app's favicon, and the
 * external bridge shim (/shim.js, R2 — without this exclusion the shim
 * request would be rewritten to /pijar/portal/shim.js and 404 upstream,
 * leaving every proxied page without its stay-put/anti-detect protection).
 * P2-6: standard non-Pijar paths (/favicon.ico, /robots.txt, the manifest,
 * /.well-known/*) are also excluded — they used to be rewritten to the
 * portal and fire a slow upstream 404 on every page load.
 */
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (
    pathname === "/" ||
    pathname === "/shim.js" ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/pijar") ||
    pathname.startsWith("/web") ||
    pathname === "/favicon.svg" ||
    pathname === "/favicon.ico" ||
    pathname === "/robots.txt" ||
    pathname === "/manifest.webmanifest" ||
    pathname.startsWith("/.well-known/")
  ) {
    return NextResponse.next();
  }
  const url = req.nextUrl.clone();
  url.pathname = `/pijar/portal${pathname}`;
  return NextResponse.rewrite(url);
}

export const config = {
  matcher: ["/((?!_next|pijar|web|shim\\.js|favicon\\.svg|favicon\\.ico|robots\\.txt|manifest\\.webmanifest|\\.well-known).*)"],
};
