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
 * relay routes, Next.js internals (/_next/*) and this app's favicon.
 */
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (
    pathname === "/" ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/pijar") ||
    pathname.startsWith("/web") ||
    pathname === "/favicon.svg"
  ) {
    return NextResponse.next();
  }
  const url = req.nextUrl.clone();
  url.pathname = `/pijar/portal${pathname}`;
  return NextResponse.rewrite(url);
}

export const config = {
  matcher: ["/((?!_next|pijar|web|favicon\\.svg).*)"],
};
