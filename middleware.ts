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
 * GSEARCH (Des 2026): /api/gsearch is this app's own search API for the
 * selection-search bottom sheet — without this exclusion the middleware
 * rewrites it to /pijar/portal/api/gsearch and the sheet gets Pijar HTML
 * instead of JSON. Only this exact path is excluded, not /api/* (the
 * Pijar SPA has no /api/gsearch route of its own).
 * OCR (Des 2026, §12b): /ocr/* is this app's own Tesseract.js vendor
 * bundle (public/ocr/) — without this exclusion the middleware rewrites
 * it to /pijar/portal/ocr/... and the worker/wasm/lang files come back
 * as Pijar login HTML (or upstream nginx 404), so OCR silently never
 * loads. Same trap as /api/translate before it got its exclusion.
 * ITEM 2 (Des 2026): /api/img is this app's own image relay for OCR —
 * without this exclusion it is rewritten to /pijar/portal/api/img and
 * the shim gets Pijar HTML instead of image bytes, so cross-origin
 * images stay un-OCR-able. Same trap as /api/gsearch above.
 * P2-6: standard non-Pijar paths (/favicon.ico, /robots.txt, the manifest,
 * /.well-known/*) are also excluded — they used to be rewritten to the
 * portal and fire a slow upstream 404 on every page load.
 */
/**
 * Parse an exam-context cookie value ("1" or "1:<port>").
 *
 * The exam cookies (__pijar_exam from the shim, __pijar_exam_srv from
 * the exam relay route) carry the relay port so a reload of a stripped
 * exam URL (/cbt/*, /login, /logout) returns to the same relay:
 *   "1"      -> { context: true, portSuffix: "" }       (default relay)
 *   "1:8443" -> { context: true, portSuffix: ":8443" }  (ported relay)
 *   "1:443"  -> { context: true, portSuffix: "" }       (443 is default)
 * Anything else (missing, "0", garbage, out-of-range port) is NOT
 * exam context — fail closed to the portal behaviour rather than
 * redirecting on a forged cookie.
 */
function parseExamCookie(
  value: string | undefined,
): { context: boolean; portSuffix: string } {
  if (value === undefined) return { context: false, portSuffix: "" };
  const m = /^1(?::(\d{1,5}))?$/.exec(value);
  if (!m) return { context: false, portSuffix: "" };
  const port = m[1] ? Number(m[1]) : 0;
  if (port && (port < 1 || port > 65535)) {
    return { context: false, portSuffix: "" };
  }
  return {
    context: true,
    portSuffix: port && port !== 443 ? `:${port}` : "",
  };
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  // G-07 RESCUE (Dec 2026): typing /web/<host>/... in the address bar
  // makes the parent build /pijar/portal/web/<host>/... — resolveAddress
  // returns a Pijar tab for any leading-"/" input, and iframeSrc then
  // prepends /pijar/portal because the path starts with neither
  // /pijar-api/ nor /pijar/. That URL used to reach the portal route and
  // 404 upstream (siswa has no /web/... path). The parent-side fix
  // belongs in app/page.tsx; server-side, rescue the mis-prefixed shape
  // here with a REDIRECT (not a rewrite) so the browser, the shim and
  // the address pill all see the correct relay path afterwards. The
  // hostname guard (dot or colon in the first segment) keeps genuine
  // portal paths — school slugs never contain "." or ":" — untouched.
  // /pijar/portal/pijar-api/... is the same mis-prefix for a relay path
  // typed in the address bar (harmless to rescue unconditionally: the
  // portal SPA has no /pijar-api/... route of its own).
  if (pathname.startsWith("/pijar/portal/web/")) {
    const rest = pathname.slice("/pijar/portal/web/".length);
    const first = rest.split("/")[0] ?? "";
    if (first.includes(".") || first.includes(":")) {
      const url = req.nextUrl.clone();
      url.pathname = `/web/${rest}`;
      return NextResponse.redirect(url);
    }
  }
  if (pathname.startsWith("/pijar/portal/pijar-api/")) {
    const rest = pathname.slice("/pijar/portal/pijar-api/".length);
    if (rest) {
      const url = req.nextUrl.clone();
      url.pathname = `/pijar-api/${rest}`;
      return NextResponse.redirect(url);
    }
  }
  if (
    pathname === "/" ||
    pathname === "/shim.js" ||
    pathname === "/api/gsearch" ||
    pathname === "/api/translate" ||
    pathname === "/api/img" ||
    pathname.startsWith("/ocr/") ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/pijar") ||
    pathname.startsWith("/web") ||
    pathname === "/favicon.ico" ||
    pathname === "/favicon.svg" ||
    pathname === "/robots.txt" ||
    pathname === "/manifest.webmanifest" ||
    pathname.startsWith("/.well-known/")
  ) {
    return NextResponse.next();
  }
  // FIX-404-SPA-UJIAN (Dec 2026): the bridge shim strips /pijar-api/exam
  // from the exam SPA's URL so its basename-less router sees /cbt/<uuid>,
  // /login, /logout. A reload of that bare path must serve the exam shell
  // again — without this the rewrite below would send it to the portal
  // (/pijar/portal/cbt/...), which 404s upstream. A redirect (not a
  // rewrite) keeps the shim's world uniform: after the redirect the
  // document loads at the relay path, the shim strips it again, and
  // relayBase()/isExamPage() keep working (a server-side rewrite would
  // leave the browser URL bare, so the reloaded page would silently lose
  // its exam context — no option-(c) fullscreen hold, no popstate block).
  // /cbt/* is unambiguous: only the exam SPA routes there, so it always
  // maps to the exam relay. /login and /logout are shared with the portal
  // login flow (the portal SPA routes bare /login too), so they map to
  // the exam relay only with exam context — the __pijar_exam cookie the
  // shim sets when it strips, refreshed while an exam page stays open
  // and cleared on any non-exam page load, OR the __pijar_exam_srv
  // cookie the exam relay route sets server-side (HttpOnly, so no page
  // JS can delete it — G-11: a portal tab opened beside an exam tab no
  // longer wipes the exam context). Chromium sends no Referer on
  // reload, so the cookie is the only signal. Anything else (direct
  // visit, portal Referer, no cookie) keeps the portal behaviour below.
  // G-08 follow-up (Dec 2026): the exam cookies carry the relay port
  // — "1" for the default relay, "1:<port>" (e.g. "1:8443") for a
  // ported relay — so the redirect below returns to the SAME relay
  // instead of dropping the port (a ported exam reloaded to the
  // portless relay hits the wrong server). Legacy "1" cookies keep
  // working (no port suffix); ":443" is the https default and is
  // dropped too. The server cookie (__pijar_exam_srv, HttpOnly, set on
  // every exam-relay response) is authoritative; the shim cookie is
  // the fallback.
  const srvExam = parseExamCookie(req.cookies.get("__pijar_exam_srv")?.value);
  const jsExam = parseExamCookie(req.cookies.get("__pijar_exam")?.value);
  const exam = srvExam.context ? srvExam : jsExam;
  if (
    pathname === "/cbt" ||
    pathname.startsWith("/cbt/") ||
    ((pathname === "/login" || pathname === "/logout") && exam.context)
  ) {
    const url = req.nextUrl.clone();
    url.pathname = `/pijar-api/exam${exam.portSuffix}${pathname}`;
    return NextResponse.redirect(url);
  }
  const url = req.nextUrl.clone();
  url.pathname = `/pijar/portal${pathname}`;
  return NextResponse.rewrite(url);
}

export const config = {
  // G-07 rescue paths are matched explicitly: the catch-all below still
  // excludes /pijar/* (the portal route must not be re-run through the
  // middleware rewrite), but /pijar/portal/web/* and
  // /pijar/portal/pijar-api/* must reach middleware so the rescue branch
  // above can redirect them to the real relay.
  matcher: [
    "/((?!_next|pijar|web|ocr|shim\\.js|favicon\\.ico|robots\\.txt|manifest\\.webmanifest|\\.well-known).*)",
    "/pijar/portal/web/:path*",
    "/pijar/portal/pijar-api/:path*",
  ],
};
