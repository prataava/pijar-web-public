import type { NextRequest } from "next/server";
import { ProxyAgent, fetch as undiciFetch } from "undici";
import { BRIDGE_SHIM } from "./bridge-shim";

/**
 * Upstream fetch that honours the sandbox egress proxy.
 *
 * Plain Node fetch honours *_PROXY env vars when NODE_USE_ENV_PROXY=1, but
 * the fetch patched by Next.js in route handlers does not — in this sandbox
 * (and any environment behind an egress proxy) an upstream call through the
 * global fetch hangs forever. So: when a *_PROXY variable is set and the
 * upstream host is not in NO_PROXY, the call goes through undici's ProxyAgent
 * explicitly. When no proxy is configured (e.g. Vercel production) this is a
 * plain direct fetch — behaviour there is unchanged.
 */
let proxyAgent: ProxyAgent | null = null;

function proxyBypassed(host: string): boolean {
  const noProxy = process.env.NO_PROXY || process.env.no_proxy || "";
  return noProxy
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .some((entry) => host === entry || host.endsWith(`.${entry}`));
}

async function upstreamFetch(
  url: string,
  init: RequestInit,
): Promise<Response> {
  const proxyUrl =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy;
  const host = new URL(url).hostname;
  if (proxyUrl && !proxyBypassed(host)) {
    if (!proxyAgent) proxyAgent = new ProxyAgent(proxyUrl);
    // Undici's RequestInit body type is narrower than Next's (no
    // ReadableStream); our callers only ever pass an ArrayBuffer body, so
    // the cast is safe.
    const undiciInit = {
      ...init,
      dispatcher: proxyAgent,
      signal: AbortSignal.timeout(60_000),
    } as Parameters<typeof undiciFetch>[1];
    return (await undiciFetch(url, undiciInit)) as unknown as Response;
  }
  return fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
}

/**
 * Shared reverse-proxy logic for all /pijar/* relay routes.
 *
 * Behaviour:
 * - Forwards method, query string, headers (minus hop-by-hop ones) and body
 *   to the upstream Pijar host, streams the response back with its status.
 * - Strips X-Frame-Options and Content-Security-Policy (frame-ancestors /
 *   connect-src would otherwise block iframing and same-origin API calls).
 * - Rewrites Set-Cookie: drops any Domain attribute so the cookie binds to
 *   this app's origin as a first-party cookie, keeps Secure, and forces
 *   SameSite=Lax when none is present. Handles multiple Set-Cookie headers.
 * - Rewrites absolute https://*.pijarsekolah.id URLs inside textual responses
 *   (JS / JSON / HTML / text) to the matching /pijar/* relay, so code that
 *   builds URLs outside fetch/XHR still stays same-origin.
 * - Injects the bridge shim as the FIRST <script> in <head> of HTML pages.
 * - Sends `Accept-Encoding: identity` upstream so textual bodies arrive
 *   uncompressed and can be rewritten safely.
 * - Sends Origin/Referer as the upstream origin: Pijar APIs gate on origin,
 *   and the browser never talks to them directly anyway.
 */

const PORTAL_HOST = "siswa.pijarsekolah.id";

/** Fixed relay prefix per Pijar host ("" = virtual portal path, same-origin).
 *  Fixed routes from the original brief (/pijar/auth|api|student|common) plus
 *  the generic /pijar-api/<service> routes for every other API host hardcoded
 *  in the bundle (research §3). Anything else *.pijarsekolah.id falls through
 *  to the generic regex below. */
const HOST_RELAYS: Record<string, string> = {
  "siswa.pijarsekolah.id": "",
  "auth-api.pijarsekolah.id": "/pijar/auth",
  "api.pijarsekolah.id": "/pijar/api",
  "student-api.pijarsekolah.id": "/pijar/student",
  "common-api.pijarsekolah.id": "/pijar/common",
  "teacher-api.pijarsekolah.id": "/pijar-api/teacher-api",
  "task-api.pijarsekolah.id": "/pijar-api/task-api",
  "course-api.pijarsekolah.id": "/pijar-api/course-api",
  "content-api.pijarsekolah.id": "/pijar-api/content-api",
  "notice-api.pijarsekolah.id": "/pijar-api/notice-api",
  "virtual-class-api.pijarsekolah.id": "/pijar-api/virtual-class-api",
  "payment-api.pijarsekolah.id": "/pijar-api/payment-api",
  "helpguide-api.pijarsekolah.id": "/pijar-api/helpguide-api",
  "ukp-api.pijarsekolah.id": "/pijar-api/ukp-api",
  "usba-api.pijarsekolah.id": "/pijar-api/usba-api",
  "chat-api.pijarsekolah.id": "/pijar-api/chat-api",
  "activation-api.pijarsekolah.id": "/pijar-api/activation-api",
  "exam.pijarsekolah.id": "/pijar-api/exam",
};

const HOP_HEADERS = new Set([
  "host",
  "connection",
  "content-length",
  "accept-encoding",
  "keep-alive",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function rewriteTextUrls(text: string): string {
  let out = text;
  // siswa host -> virtual path. The trailing-slash form first so
  // "https://siswa.pijarsekolah.id/foo" becomes "/foo" (not "//foo"), then the
  // bare host (no path) becomes "/" (never an empty string).
  out = out.replace(/https?:\/\/siswa\.pijarsekolah\.id\//g, "/");
  out = out.replace(/https?:\/\/siswa\.pijarsekolah\.id(?![\w.\/-])/g, "/");
  // Known API hosts -> fixed relay routes.
  for (const [host, prefix] of Object.entries(HOST_RELAYS)) {
    if (host === "siswa.pijarsekolah.id") continue;
    out = out.split(`https://${host}`).join(prefix);
    out = out.split(`http://${host}`).join(prefix);
  }
  // Any other *.pijarsekolah.id host -> generic /pijar-api/<service> relay.
  out = out.replace(
    /https?:\/\/([A-Za-z0-9-]+)\.pijarsekolah\.id/g,
    "/pijar-api/$1",
  );
  out = out.replace(
    /https?:\/\/pijarsekolah\.id/g,
    "/pijar-api/pijarsekolah.id",
  );
  // Protocol-relative URLs for remaining Pijar hosts.
  out = out.replace(
    /\/\/([A-Za-z0-9-]+)\.pijarsekolah\.id/g,
    "/pijar-api/$1",
  );
  return out;
}

function rewriteSetCookie(value: string): string {
  const parts = value
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean)
    .filter((p) => !/^domain=/i.test(p));
  const hasSameSite = parts.some((p) => /^samesite=/i.test(p));
  if (!hasSameSite) parts.push("SameSite=Lax");
  return parts.join("; ");
}

function rewriteLocation(location: string, upstreamOrigin: string): string {
  try {
    const url = new URL(location, upstreamOrigin);
    if (!/\.pijarsekolah\.id$/.test(url.hostname) && url.hostname !== "pijarsekolah.id") {
      return location;
    }
    const tail = url.pathname + url.search + url.hash;
    if (url.hostname === PORTAL_HOST) return tail === "" ? "/" : tail;
    const prefix = HOST_RELAYS[url.hostname];
    if (prefix !== undefined) return prefix + tail;
    if (url.hostname === "pijarsekolah.id") return `/pijar-api/pijarsekolah.id${tail}`;
    if (url.hostname.endsWith(".pijarsekolah.id")) {
      return `/pijar-api/${url.hostname.replace(/\.pijarsekolah\.id$/, "")}${tail}`;
    }
    return location;
  } catch {
    return location;
  }
}

function isTextual(contentType: string): boolean {
  return (
    contentType.includes("text/html") ||
    contentType.includes("javascript") ||
    contentType.includes("json") ||
    contentType.includes("xml") ||
    contentType.startsWith("text/")
  );
}

export async function proxyToUpstream(
  req: NextRequest,
  upstreamOrigin: string,
  pathSegments: string[],
): Promise<Response> {
  const path = pathSegments
    .map((s) => encodeURIComponent(s))
    .join("/");
  // Internal-only param: the parent tells the bridge shim which navigator
  // mode (desktop/mobile) to report via ?__pijar_desktop=1|0 on the iframe
  // URL. It must never reach upstream (the SPA never sees it either: the
  // shim strips it from the visible URL before the bundle runs).
  const upstreamParams = new URLSearchParams(req.nextUrl.search);
  upstreamParams.delete("__pijar_desktop");
  const qs = upstreamParams.toString();
  const search = qs ? `?${qs}` : "";
  const upstreamUrl = `${upstreamOrigin}/${path}${search}`;

  // Forward headers, minus hop-by-hop ones; force identity encoding so we
  // can safely rewrite textual bodies.
  const headers = new Headers();
  req.headers.forEach((value, key) => {
    if (!HOP_HEADERS.has(key.toLowerCase())) headers.set(key, value);
  });
  headers.set("Accept-Encoding", "identity");
  headers.set("Origin", upstreamOrigin);
  headers.set("Referer", `${upstreamOrigin}/`);

  let body: ArrayBuffer | undefined;
  if (req.method !== "GET" && req.method !== "HEAD") {
    const buf = await req.arrayBuffer();
    if (buf.byteLength > 0) body = buf;
  }

  let upstream: Response;
  const fetchStart = Date.now();
  try {
    upstream = await upstreamFetch(upstreamUrl, {
      method: req.method,
      headers,
      body,
      redirect: "follow",
    });
  } catch (err) {
    console.error(`[pijar-proxy] upstream fetch failed: ${upstreamUrl}`, err);
    return new Response(
      JSON.stringify({
        success: false,
        message: "Upstream Pijar tidak dapat dihubungi dari server aplikasi ini.",
        upstream: upstreamUrl,
      }),
      { status: 502, headers: { "content-type": "application/json" } },
    );
  }

  const contentType = upstream.headers.get("content-type") || "";
  console.error(
    `[pijar-proxy] ${req.method} ${upstreamUrl} -> ${upstream.status} fetch=${Date.now() - fetchStart}ms`,
  );
  // Source maps are served untouched: rewriting them could break their
  // mappings, and they are devtools-only (never executed by the page).
  const isMap = pathSegments.length > 0 &&
    (pathSegments[pathSegments.length - 1] ?? "").endsWith(".map");
  const textual = !isMap && isTextual(contentType);

  // Build response headers: copy upstream, strip framing/CSP, rewrite cookies.
  // Upstream CORS headers are also stripped: the relay is same-origin by
  // design, so the browser never evaluates CORS for it, and a relayed
  // Access-Control-Allow-Origin naming the upstream host would only confuse.
  const resHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (
      lower === "x-frame-options" ||
      lower === "content-security-policy" ||
      lower === "content-security-policy-report-only" ||
      lower === "content-length" ||
      lower === "content-encoding" ||
      lower === "set-cookie" ||
      lower === "access-control-allow-origin" ||
      lower === "access-control-allow-credentials" ||
      lower === "access-control-allow-methods" ||
      lower === "access-control-allow-headers" ||
      lower === "access-control-expose-headers" ||
      lower === "access-control-max-age"
    ) {
      return;
    }
    resHeaders.set(key, value);
  });
  const location = upstream.headers.get("location");
  if (location) {
    resHeaders.set("location", rewriteLocation(location, upstreamOrigin));
  }
  const setCookies =
    typeof upstream.headers.getSetCookie === "function"
      ? upstream.headers.getSetCookie()
      : [];
  for (const cookie of setCookies) {
    resHeaders.append("set-cookie", rewriteSetCookie(cookie));
  }

  if (!textual) {
    // Binary / opaque body: stream straight through.
    return new Response(upstream.body, {
      status: upstream.status,
      headers: resHeaders,
    });
  }

  let text = await upstream.text();
  text = rewriteTextUrls(text);
  if (contentType.includes("text/html")) {
    const shimTag = `<script>${BRIDGE_SHIM}</script>`;
    if (/<head[^>]*>/i.test(text)) {
      text = text.replace(/<head[^>]*>/i, (m) => `${m}${shimTag}`);
    } else if (/<html[^>]*>/i.test(text)) {
      text = text.replace(/<html[^>]*>/i, (m) => `${m}<head>${shimTag}</head>`);
    } else {
      text = `${shimTag}${text}`;
    }
  }
  return new Response(text, { status: upstream.status, headers: resHeaders });
}
