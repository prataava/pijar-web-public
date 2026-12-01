import type { NextRequest } from "next/server";
import { gunzipSync, inflateSync } from "node:zlib";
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
 * - Sends `Accept-Encoding: gzip` upstream so the server-to-upstream leg is
 *   compressed, then decodes textual bodies (by sniffing gzip/zlib magic
 *   bytes, so it works whether or not the fetch layer already decompressed)
 *   to rewrite them. Responses are returned PLAIN from the route handler:
 *   Next.js strips Content-Encoding/Content-Length from route-handler
 *   responses (FORBIDDEN_HEADERS in its sendResponse), so a handler-set
 *   gzip would arrive as raw gzip bytes labelled plain JS. Compression to
 *   the browser is the hosting edge's job — Vercel's edge already serves
 *   these responses Brotli-compressed (verified live: main.1.23.3.js
 *   arrives as 267 KB br, not 999 KB).
 * - Non-textual bodies stream through untouched, EXCEPT when upstream
 *   actually compressed them (Content-Encoding present): those are buffered
 *   and decompressed first, for the same FORBIDDEN_HEADERS reason — a
 *   gzipped image/font forwarded with its encoding header stripped would
 *   arrive corrupt.
 * - Fingerprinted static assets (version/hash in the filename, e.g.
 *   main.1.23.3.js) get `Cache-Control: public, max-age=31536000,
 *   immutable` on GET 200 responses without Set-Cookie. HTML, JSON/API
 *   responses, unversioned files and anything authenticated are never
 *   given a long cache.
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

/** Relay prefix for an upstream Pijar host ("" = the virtual portal path).
 *  Mirrors HOST_RELAYS + the generic fallback in rewriteLocation, so the
 *  root-relative rewrite below always targets the same relay as the
 *  absolute-URL rewrite. */
function relayPrefixForHost(hostname: string): string {
  if (hostname === PORTAL_HOST) return "";
  const prefix = HOST_RELAYS[hostname];
  if (prefix !== undefined) return prefix;
  if (hostname === "pijarsekolah.id") return "/pijar-api/pijarsekolah.id";
  if (hostname.endsWith(".pijarsekolah.id")) {
    return `/pijar-api/${hostname.replace(/\.pijarsekolah\.id$/, "")}`;
  }
  return "";
}

/** Paths that are already relay paths (or this app's own): never re-prefix. */
const ALREADY_RELAYED = /^\/(?:pijar\/|pijar-api\/|web\/|_next\/)/;

/**
 * Rewrite root-relative URLs in a proxied text body so they resolve inside
 * the relay instead of at the proxy origin root.
 *
 * Why: the exam shell (exam.pijarsekolah.id) serves `<base href="/">` plus
 * `src="/main.2.13.0....js"`, `href="/main.2.13.0....css"` and fonts as
 * `url(/....woff2)` inside its CSS. Left alone, the browser resolves those
 * against the proxy origin, middleware rewrites them to
 * /pijar/portal/<path>, and upstream siswa answers 404 — the exam SPA
 * never boots. The portal itself needs no rewrite (prefix "") because
 * middleware already maps the proxy root to the portal.
 *
 * Covers: <base href>, src/href/action/poster/data attributes, srcset, and
 * CSS url(...) — in HTML and in CSS/JS text bodies. Already-relayed paths
 * (e.g. absolute Pijar URLs already rewritten by rewriteTextUrls) and
 * protocol-relative URLs (//...) are left alone.
 */
function rewriteRootRelativeUrls(text: string, prefix: string): string {
  if (!prefix) return text;
  let out = text;
  // <base href="/"> -> <base href="<prefix>/"> (also "/cbt/" -> "<prefix>/cbt/").
  out = out.replace(
    /(<base\b[^>]*?\bhref\s*=\s*["'])\/(?!\/)([^"']*?)(["'])/gi,
    (m, pre, rest, q) => {
      if (ALREADY_RELAYED.test(`/${rest}`)) return m;
      return `${pre}${prefix}/${rest}${q}`;
    },
  );
  // src="/..." href="/..." action="/..." poster="/..." data="/..."
  out = out.replace(
    /((?:src|href|action|poster|data)\s*=\s*["'])\/(?!\/|pijar\/|pijar-api\/|web\/|_next\/)/gi,
    `$1${prefix}/`,
  );
  // srcset="/a.png 1x, /b.png 2x"
  out = out.replace(
    /(\ssrcset\s*=\s*["'])([^"']*)(["'])/gi,
    (m, pre, val, q) =>
      `${pre}${val.replace(/(^|,\s*)\/(?!\/|pijar\/|pijar-api\/|web\/|_next\/)/g, `$1${prefix}/`)}${q}`,
  );
  // CSS url(/...) — fonts/backgrounds inside stylesheets and <style>.
  out = out.replace(
    /url\(\s*(["']?)\/(?!\/|pijar\/|pijar-api\/|web\/|_next\/)/gi,
    `url($1${prefix}/`,
  );
  return out;
}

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

/**
 * Strip subresource-integrity attributes from proxied HTML. We rewrite
 * textual bodies, so any SRI hash in the page is stale after rewriting; a
 * stale hash makes the browser refuse the (rewritten) subresource entirely
 * (observed: Google reCAPTCHA blocked, `solveSimpleChallenge is not defined`
 * on the search page). Stripping is safe here: the content is served
 * same-origin through our own relay.
 */
function stripIntegrityAttrs(html: string): string {
  return html.replace(/\s+integrity=(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

/**
 * Neutralise subresource integrity set from inside proxied JavaScript.
 * Some pages (observed: Google's /sorry/ bot-check) do not put the hash in
 * an HTML attribute at all — a loader script assigns it at runtime, e.g.
 * `po.integrity = "sha384-..."` in enterprise.js before loading
 * recaptcha__en.js. Because the proxy rewrites that script's bytes, the
 * hash no longer matches and the browser refuses the script
 * (`solveSimpleChallenge is not defined`). So, in proxied JS (and inline
 * scripts in HTML), SRI-hash assignments are retargeted to a dummy property
 * / attribute / key, leaving the element with no integrity to enforce.
 * Only values that actually look like an SRI hash (sha256/384/512-...) are
 * touched; plain `integrity` data fields are left alone. Applied to HTML
 * and JavaScript bodies only — never to JSON, so data payloads are not
 * corrupted.
 */
function stripJSIntegrity(js: string): string {
  let out = js;
  // Direct assignment: el.integrity = "sha384-..." -> dummy property.
  out = out.replace(
    /\.integrity\s*=\s*(['"])sha(256|384|512)-[^'"]*\1/gi,
    ".__proxySRI=''",
  );
  // setAttribute("integrity", "sha384-...") -> dummy attribute.
  out = out.replace(
    /\.setAttribute\(\s*(['"])integrity\1/gi,
    ".setAttribute($1__proxySRI$1",
  );
  // Object literal: { integrity: "sha384-..." } -> dummy key.
  out = out.replace(
    /([,{]\s*)integrity(\s*:\s*)(['"])sha(256|384|512)-[^'"]*\3/g,
    "$1__proxySRI$2$3$3",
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

/* ---------------- Compression + long-lived static cache ---------------- */
/**
 * Decode an upstream body to text. The fetch layer may or may not have
 * already decompressed it, so sniff the magic bytes instead of trusting the
 * Content-Encoding header alone: gzip starts 1f 8b, zlib starts 78 xx.
 */
function decodeUpstreamBytes(buf: Uint8Array): Uint8Array {
  try {
    if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
      return gunzipSync(buf);
    }
    if (
      buf.length >= 2 &&
      buf[0] === 0x78 &&
      (buf[1] === 0x01 || buf[1] === 0x9c || buf[1] === 0xda)
    ) {
      return inflateSync(buf);
    }
  } catch {
    // Not actually compressed (or corrupt): fall through to plain bytes.
  }
  return buf;
}

function decodeUpstreamText(buf: Uint8Array): string {
  return new TextDecoder("utf-8").decode(decodeUpstreamBytes(buf));
}

const STATIC_EXT = /\.(?:js|mjs|css|png|jpe?g|gif|webp|svg|avif|woff2?|ttf|eot|otf|ico)$/i;
/** Version or content hash embedded in the filename: main.1.23.3.js,
 *  app.ab12cd34.css. Unversioned names (main.css, firebase.js) never match. */
const FINGERPRINT = /[.-](?:\d+\.\d+\.\d+|[0-9a-f]{8,})(?:[.-]|$)/;

/** True when this response may be cached by the browser for a year. */
function isImmutableAsset(
  req: NextRequest,
  upstream: Response,
  pathSegments: string[],
  contentType: string,
  hasSetCookie: boolean,
): boolean {
  if (req.method !== "GET" || upstream.status !== 200 || hasSetCookie) {
    return false;
  }
  if (contentType.includes("text/html") || contentType.includes("json")) {
    return false;
  }
  const last = pathSegments[pathSegments.length - 1] ?? "";
  return STATIC_EXT.test(last) && FINGERPRINT.test(last);
}

function applyStaticCache(
  req: NextRequest,
  resHeaders: Headers,
  upstream: Response,
  pathSegments: string[],
  contentType: string,
  hasSetCookie: boolean,
): void {
  if (isImmutableAsset(req, upstream, pathSegments, contentType, hasSetCookie)) {
    resHeaders.set(
      "cache-control",
      "public, max-age=31536000, immutable",
    );
  }
}

/* ---------------- Generic "any link" relay (/web/<host>/...) ---------------- */

const MAX_GENERIC_BYTES = 10 * 1024 * 1024;

/** Hosts the generic relay refuses: localhost, private/loopback/link-local
 *  IPs (incl. cloud metadata 169.254.169.254), the app's own host (self-loop),
 *  and anything that is not a plausible public hostname. Host may carry an
 *  explicit :port. DNS rebinding (a public name resolving to a private IP)
 *  is out of scope for this check and is noted in the report. */
export function isAllowedGenericHost(host: string, selfHost: string | null): boolean {
  const h = host.toLowerCase();
  if (!h || h.length > 253) return false;
  const m = h.match(/^([a-z0-9._-]+)(?::(\d{1,5}))?$/);
  if (!m) return false;
  const name = m[1] ?? "";
  const port = m[2] ? Number(m[2]) : 443;
  if (port < 1 || port > 65535) return false;
  if (selfHost && name === selfHost.toLowerCase().split(":")[0]) return false;
  if (
    name === "localhost" ||
    name.endsWith(".localhost") ||
    name.endsWith(".local") ||
    name.endsWith(".internal") ||
    name === "metadata.google.internal" ||
    name.startsWith(".") ||
    name.endsWith(".") ||
    name.includes("..")
  ) {
    return false;
  }
  const v4 = name.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const o = v4.slice(1).map(Number);
    if (o.some((n) => Number.isNaN(n) || n > 255)) return false;
    if (o[0] === 0 || o[0] === 10 || o[0] === 127) return false;
    if (o[0] === 169 && o[1] === 254) return false;
    if (o[0] === 172 && o[1] !== undefined && o[1] >= 16 && o[1] <= 31) return false;
    if (o[0] === 192 && o[1] === 168) return false;
    if (o[0] !== undefined && o[0] >= 224) return false;
    return true;
  }
  // IPv6 literals (contain ":") are rejected.
  if (name.includes(":")) return false;
  return true;
}

function rewriteGenericUrls(text: string): string {
  // Any absolute http(s) URL -> same-origin /web/<host><path>. The regex
  // consumes only scheme+host; the path that follows is left in place, so
  // https://example.com/foo becomes /web/example.com/foo.
  let out = text.replace(
    /https?:\/\/([A-Za-z0-9._~:!$&'()*+,;=%@-]+)(?=[/?#"'\s>]|$)/g,
    "/web/$1",
  );
  out = out.replace(/\/\/([A-Za-z0-9._-]+)(?=[/?#]|$)/g, "/web/$1");
  return out;
}

async function readCapped(
  body: ReadableStream<Uint8Array> | null,
): Promise<{ buf: Uint8Array; capped: boolean }> {
  if (!body) return { buf: new Uint8Array(0), capped: false };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > MAX_GENERIC_BYTES) {
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        return { buf: new Uint8Array(0), capped: true };
      }
      chunks.push(value);
    }
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  return { buf, capped: false };
}

function genericBlocked(message: string, status = 400): Response {
  return new Response(JSON.stringify({ success: false, message }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * Generic reverse proxy for arbitrary public sites, used by the /web/<host>/...
 * route. Same framing/cookie treatment as the Pijar relay, but the target is
 * any allowed public host: http input is upgraded to https, absolute URLs in
 * textual bodies are rewritten to /web/<host> form, redirects are followed
 * only through the relay (each hop re-validated), and the bridge shim is
 * injected into HTML (it runs in generic mode there). Responses are capped
 * at 10 MB.
 */
export async function proxyToGenericHost(
  req: NextRequest,
  host: string,
  pathSegments: string[],
): Promise<Response> {
  const selfHost = req.headers.get("host");
  const path = pathSegments.map((s) => encodeURIComponent(s)).join("/");
  const upstreamParams = new URLSearchParams(req.nextUrl.search);
  upstreamParams.delete("__pijar_desktop");
  const qs = upstreamParams.toString();
  const search = qs ? `?${qs}` : "";
  const upstreamUrl = `https://${host}/${path}${search}`;

  const headers = new Headers();
  req.headers.forEach((value, key) => {
    if (!HOP_HEADERS.has(key.toLowerCase())) headers.set(key, value);
  });
  headers.set("Accept-Encoding", "gzip");
  headers.set("Origin", `https://${host}`);
  headers.set("Referer", `https://${host}/`);

  let body: ArrayBuffer | undefined;
  if (req.method !== "GET" && req.method !== "HEAD") {
    const buf = await req.arrayBuffer();
    if (buf.byteLength > 0) body = buf;
  }

  let upstream: Response;
  try {
    // redirect: "manual" on purpose: redirects are re-validated hop by hop
    // below instead of being followed blindly server-side (an upstream
    // redirect to a private IP must never be followed).
    upstream = await upstreamFetch(upstreamUrl, {
      method: req.method,
      headers,
      body,
      redirect: "manual",
    });
  } catch (err) {
    console.error(`[web-proxy] upstream fetch failed: ${upstreamUrl}`, err);
    return genericBlocked("Situs tidak dapat dihubungi dari server aplikasi ini.", 502);
  }

  const contentType = upstream.headers.get("content-type") || "";
  const contentLength = Number(upstream.headers.get("content-length") || "0");
  if (contentLength > MAX_GENERIC_BYTES) {
    try {
      await upstream.body?.cancel();
    } catch {
      /* ignore */
    }
    return genericBlocked("Respons situs melebihi batas 10 MB.", 413);
  }
  const isMap =
    pathSegments.length > 0 &&
    (pathSegments[pathSegments.length - 1] ?? "").endsWith(".map");
  // Range responses (206 / Content-Range) are byte ranges, never rewritten.
  const isRange =
    upstream.status === 206 || upstream.headers.has("content-range");
  const textual = !isMap && !isRange && isTextual(contentType);
  const upstreamEncoding = upstream.headers.get("content-encoding") || "";

  // Build response headers: copy upstream, strip framing/CSP/CORS, rewrite cookies.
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
  const setCookies =
    typeof upstream.headers.getSetCookie === "function"
      ? upstream.headers.getSetCookie()
      : [];
  for (const cookie of setCookies) {
    resHeaders.append("set-cookie", rewriteSetCookie(cookie));
  }
  applyStaticCache(
    req,
    resHeaders,
    upstream,
    pathSegments,
    contentType,
    setCookies.length > 0,
  );

  // Redirects: rewrite Location through the relay, but only to allowed hosts.
  const location = upstream.headers.get("location");
  if (location && upstream.status >= 300 && upstream.status < 400) {
    let target: URL | null = null;
    try {
      target = new URL(location, upstreamUrl);
    } catch {
      target = null;
    }
    if (target && (target.protocol === "http:" || target.protocol === "https:")) {
      const targetHost =
        target.hostname + (target.port ? `:${target.port}` : "");
      if (!isAllowedGenericHost(targetHost, selfHost)) {
        try {
          await upstream.body?.cancel();
        } catch {
          /* ignore */
        }
        return genericBlocked("Situs mengarahkan ke host yang tidak diizinkan.");
      }
      resHeaders.set(
        "location",
        `/web/${targetHost}${target.pathname}${target.search}${target.hash}`,
      );
    }
    return new Response(null, { status: upstream.status, headers: resHeaders });
  }
  if (location) {
    // Non-3xx with a Location header: rewrite it the same way if possible.
    try {
      const target = new URL(location, upstreamUrl);
      if (target.protocol === "http:" || target.protocol === "https:") {
        const targetHost =
          target.hostname + (target.port ? `:${target.port}` : "");
        if (isAllowedGenericHost(targetHost, selfHost)) {
          resHeaders.set(
            "location",
            `/web/${targetHost}${target.pathname}${target.search}${target.hash}`,
          );
        }
      }
    } catch {
      /* leave the header as-is */
    }
  }

  const { buf, capped } = await readCapped(upstream.body);
  if (capped) {
    return genericBlocked("Respons situs melebihi batas 10 MB.", 413);
  }
  if (!textual) {
    // Opaque body: pass the bytes through as upstream sent them — unless
    // upstream compressed them, in which case decompress first: Next.js
    // strips Content-Encoding from route-handler responses, so forwarding
    // gzipped bytes without the header would arrive corrupt.
    const bytes = upstreamEncoding ? decodeUpstreamBytes(buf) : buf;
    return new Response(bytes as BodyInit, {
      status: upstream.status,
      headers: resHeaders,
    });
  }
  let text = decodeUpstreamText(buf);
  text = rewriteGenericUrls(text);
  // Root-relative assets (/static/..., url(/...)) would otherwise resolve
  // against the proxy origin root and land on the portal via middleware.
  // <base href="/"> is rewritten too, so document-relative URLs also stay
  // inside this host's relay.
  text = rewriteRootRelativeUrls(text, `/web/${host}`);
  if (contentType.includes("javascript")) {
    text = stripJSIntegrity(text);
  }
  if (contentType.includes("text/html")) {
    text = stripIntegrityAttrs(text);
    text = stripJSIntegrity(text);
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

  // Forward headers, minus hop-by-hop ones; ask upstream for gzip (we
  // decode textual bodies to rewrite them, then return them plain — the
  // hosting edge compresses to the browser).
  const headers = new Headers();
  req.headers.forEach((value, key) => {
    if (!HOP_HEADERS.has(key.toLowerCase())) headers.set(key, value);
  });
  headers.set("Accept-Encoding", "gzip");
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
  // Range responses (206 / Content-Range) are byte ranges, never rewritten.
  const isRange =
    upstream.status === 206 || upstream.headers.has("content-range");
  const textual = !isMap && !isRange && isTextual(contentType);
  const upstreamEncoding = upstream.headers.get("content-encoding") || "";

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
  applyStaticCache(
    req,
    resHeaders,
    upstream,
    pathSegments,
    contentType,
    setCookies.length > 0,
  );

  // No-body statuses pass through with headers only (a 304 keeps its ETag
  // so the browser can use its cached copy).
  if (upstream.status === 304 || upstream.status === 204) {
    try {
      await upstream.body?.cancel();
    } catch {
      /* ignore */
    }
    return new Response(null, { status: upstream.status, headers: resHeaders });
  }

  if (!textual) {
    // Binary / opaque body: stream straight through — unless upstream
    // compressed it, in which case buffer + decompress first (Next.js
    // strips Content-Encoding from route-handler responses, so forwarding
    // gzipped bytes without the header would arrive corrupt).
    if (upstreamEncoding) {
      const rawBuf = new Uint8Array(await upstream.arrayBuffer());
      return new Response(decodeUpstreamBytes(rawBuf) as BodyInit, {
        status: upstream.status,
        headers: resHeaders,
      });
    }
    return new Response(upstream.body, {
      status: upstream.status,
      headers: resHeaders,
    });
  }

  const rawBuf = new Uint8Array(await upstream.arrayBuffer());
  let text = decodeUpstreamText(rawBuf);
  text = rewriteTextUrls(text);
  // Root-relative URLs: the exam shell (and any other non-portal host)
  // serves its bundle/CSS/fonts as /main....js, /....woff2 and
  // <base href="/">. Without this they resolve to the proxy root and
  // middleware sends them to the portal (404). Portal pages have prefix ""
  // and are untouched — middleware already maps the proxy root to the portal.
  text = rewriteRootRelativeUrls(
    text,
    relayPrefixForHost(new URL(upstreamOrigin).hostname),
  );
  if (contentType.includes("javascript")) {
    text = stripJSIntegrity(text);
  }
  if (contentType.includes("text/html")) {
    text = stripIntegrityAttrs(text);
    text = stripJSIntegrity(text);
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
