import type { NextRequest } from "next/server";
import { gunzipSync, inflateSync } from "node:zlib";
import { ProxyAgent, fetch as undiciFetch } from "undici";
import { BRIDGE_SHIM_MIN_HASH } from "./bridge-shim.min";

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

function getProxyAgent(proxyUrl: string): ProxyAgent {
  if (!proxyAgent) {
    // allowH2: false — HTTP/2 through the egress proxy to Vercel edge
    // HANGS (proven 2 Dec 2026: `curl --http2` via the proxy to
    // asesmen-super-ketat.vercel.app times out at 20 s, `curl --http1.1`
    // answers 200 in 0.73 s; the relay hung identically at 15/30/60 s
    // while plain-Node undici 8.14 with h2 disabled answered in <1 s).
    // The Next.js-bundled undici offers ALPN ["h2", "http/1.1"] (h2
    // first) by default, so Vercel negotiates h2 and the tunnel stalls.
    // Forcing HTTP/1.1 removes the h2 path entirely. Pijar (non-Vercel)
    // is unaffected — it was fast either way.
    proxyAgent = new ProxyAgent({ uri: proxyUrl, allowH2: false });
  }
  return proxyAgent;
}

/** Flatten an undici error's cause chain into one string for matching. */
function errorChainText(err: unknown): string {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let i = 0; i < 5 && cur instanceof Error; i++) {
    parts.push(cur.message);
    cur = (cur as { cause?: unknown }).cause;
  }
  return parts.join(" | ");
}

/**
 * True when undici reports the egress proxy refused the CONNECT tunnel
 * with 407 (cause chain: "Proxy response (407) !== 200 when HTTP
 * Tunneling"). The credential in process.env is frozen at server start
 * and the egress token rotates, so a 407 can only be fixed by restarting
 * the server — retrying with the same credential is pointless.
 */
function isProxyAuthFailure(err: unknown): boolean {
  return /Proxy response \(407\)/.test(errorChainText(err));
}

/**
 * Per-attempt upstream timeout. Measured healthy upstream latency
 * (2 Dec 2026, ~30 samples: curl, fresh Node via the same egress proxy,
 * and the relay itself for Pijar) is 0.14–1.34 s, so 15 s is >10x
 * headroom. The old single 60 s attempt let one poisoned pooled
 * connection hang every request for a full minute (observed 2 Dec 2026:
 * 12 consecutive 60.01 s timeouts on the generic relay while fresh
 * processes through the same proxy answered in <1 s). Two attempts of
 * 15 s bound the worst case at 30 s, tighter than the old 60 s.
 */
const UPSTREAM_ATTEMPT_TIMEOUT_MS = 15_000;
const UPSTREAM_MAX_ATTEMPTS = 2;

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
  const useProxy = !!proxyUrl && !proxyBypassed(host);
  let lastErr: unknown;
  for (let attempt = 1; attempt <= UPSTREAM_MAX_ATTEMPTS; attempt++) {
    try {
      const signal = AbortSignal.timeout(UPSTREAM_ATTEMPT_TIMEOUT_MS);
      if (useProxy) {
        // Undici's RequestInit body type is narrower than Next's (no
        // ReadableStream); our callers only ever pass an ArrayBuffer body, so
        // the cast is safe.
        const undiciInit = {
          ...init,
          dispatcher: getProxyAgent(proxyUrl as string),
          signal,
        } as Parameters<typeof undiciFetch>[1];
        return (await undiciFetch(url, undiciInit)) as unknown as Response;
      }
      return fetch(url, { ...init, signal });
    } catch (err) {
      lastErr = err;
      if (isProxyAuthFailure(err)) {
        console.error(
          `[proxy] egress proxy rejected credentials (407) for ${host}: ` +
            `restart the server to pick up rotated proxy credentials; not retrying.`,
        );
        throw err;
      }
      if (attempt < UPSTREAM_MAX_ATTEMPTS) {
        // Drop the pooled agent before retrying: a stale / half-open
        // pooled connection to the egress proxy makes every subsequent
        // request hang identically, while a fresh agent opens a new
        // connection and succeeds. No agent exists on the direct path.
        if (useProxy) proxyAgent = null;
        console.error(
          `[proxy] upstream fetch attempt ${attempt} failed for ${host}, ` +
            `retrying with a fresh agent: ${errorChainText(err)}`,
        );
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

/**
 * Shared reverse-proxy logic for all /pijar/* relay routes.
 *
 * Behaviour:
 * - Forwards method, query string, headers (minus hop-by-hop ones) and body
 *   to the upstream Pijar host, streams the response back with its status.
 * - Strips X-Frame-Options and Content-Security-Policy (frame-ancestors /
 *   connect-src would otherwise block iframing and same-origin API calls),
 *   plus Permissions-Policy / COOP / COEP (P2-18): an upstream
 *   `Permissions-Policy: fullscreen=()` would otherwise switch off
 *   fullscreen from the upstream side even with a permissive iframe.
 * - Rewrites Set-Cookie: drops any Domain attribute so the cookie binds to
 *   this app's origin as a first-party cookie, keeps Secure, and forces
 *   SameSite=Lax when none is present. Pijar cookies are normalised to
 *   Path=/ (P2-16) so a narrow upstream Path can never silently lose the
 *   session on other relay paths. Handles multiple Set-Cookie headers.
 * - Rewrites absolute https://*.pijarsekolah.id URLs inside textual responses
 *   (JS / JSON / HTML / text) to the matching /pijar/* relay, so code that
 *   builds URLs outside fetch/XHR still stays same-origin. Root-relative
 *   URLs are prefixed FIRST (before the absolute-URL rewrite), so an
 *   absolute siswa URL never gets re-prefixed with a non-portal relay.
 * - Injects the bridge shim as an external <script src="/shim.js?v=<hash>">
 *   as the FIRST script in <head> of HTML pages (R2): a plain <script src>
 *   without defer/async is parser-blocking and executes in document order,
 *   so the shim still runs before the deferred SPA bundle — the shim is no
 *   longer inlined (~57 KB) into every proxied page. The hash versions the
 *   URL because the route serves it immutable (see app/shim.js/route.ts).
 *   On the Pijar portal shell, <link rel="preload"> tags for the SPA's
 *   boot chunks + 1916.css are injected ahead of the shim (R5): the chunks
 *   used to start downloading only after the main bundle finished, ~1.8 s
 *   into the load; preloading lets them arrive in parallel with it.
 *   Preloads are version-pinned to the observed bundle (main.1.23.3.js)
 *   and silently skipped for any other version.
 *   Strips <meta http-equiv="Content-Security-Policy"> from proxied HTML
 *   first, so a meta CSP can never silently refuse the injected shim.
 * - Upstream redirects are NOT followed server-side: a 3xx whose Location
 *   stays inside *.pijarsekolah.id is handed back to the browser with the
 *   Location rewritten to the relay; anything else is refused (502).
 * - Responses are capped at 10 MB (same as the generic relay); bodies
 *   without a Content-Length stream through a capped wrapper.
 * - Unversioned but stable Pijar assets (main.css, 1916.css, firebase.js,
 *   fonts) get Cache-Control: max-age=3600 + stale-while-revalidate —
 *   never immutable. /s.js (portal) always 404s upstream, so it is
 *   answered 404 directly without an upstream fetch.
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
  // Next.js adds x-forwarded-* (plus RFC 7239 `forwarded`) to the
  // incoming request, describing the hop TO this app. Forwarding them
  // upstream is wrong — and it BREAKS upstream: proven 2 Dec 2026, the
  // generic relay to asesmen-super-ketat.vercel.app hangs until the
  // 15 s timeout exactly when these four headers are present
  // (x-forwarded-for: ::1, x-forwarded-host: localhost:3230,
  // x-forwarded-port: 3230, x-forwarded-proto: http), while the identical
  // request without them answers 200 in <1 s (proven 2 Dec 2026 by an
  // in-process A/B test with vs without these headers). Vercel's edge
  // stalls on the foreign x-forwarded-host; the relay must never forward
  // hop metadata.
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-port",
  "x-forwarded-proto",
  "forwarded",
]);

/** Headers stripped ONLY on the generic relay (proxyToGenericHost): the
 *  hop-by-hop set plus anything carrying this app's credentials. The
 *  browser sends the app-origin cookies (incl. the Pijar session refresh
 *  token ps_rf/ps_exprf, Path=/) on EVERY /web/<host>/… request — forwarding
 *  them would hand the Pijar session to any site the user opens. The Pijar
 *  relay (proxyToUpstream) is unaffected: it must keep forwarding cookies. */
const GENERIC_STRIP_HEADERS = new Set([
  ...HOP_HEADERS,
  "cookie",
  "authorization",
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

/**
 * Strip <meta http-equiv="Content-Security-Policy"> (and the report-only
 * variant) from proxied HTML. The CSP *header* is already stripped, but a
 * meta CSP in the body would still apply — and a page whose meta CSP lacks
 * 'unsafe-inline' would silently refuse the injected bridge shim, killing
 * every stay-put/anti-detect protection without any visible error.
 * Applied to HTML only, before the shim is injected.
 */
function stripMetaCSP(html: string): string {
  return html.replace(
    /<meta\b[^>]*?http-equiv\s*=\s*(["']?)content-security-policy(-report-only)?\1[^>]*>/gi,
    "",
  );
}

/**
 * Rewrite one upstream Set-Cookie for this app's origin: drop any Domain
 * attribute (so the cookie binds here as first-party), force SameSite=Lax
 * when none is present. With `pathOverride` the cookie's Path is replaced
 * (used by the generic relay to confine a foreign site's cookies under
 * /web/<host>, so they can never be sent to /pijar/* or overwrite the
 * Pijar session cookies); without it the upstream Path is kept (Pijar). */
function rewriteSetCookie(value: string, pathOverride?: string): string {
  const parts = value
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean)
    .filter((p) => !/^domain=/i.test(p));
  if (pathOverride !== undefined) {
    const scoped = parts.filter((p) => !/^path=/i.test(p));
    scoped.push(`Path=${pathOverride}`);
    parts.length = 0;
    parts.push(...scoped);
  }
  const hasSameSite = parts.some((p) => /^samesite=/i.test(p));
  if (!hasSameSite) parts.push("SameSite=Lax");
  return parts.join("; ");
}

/** True when a hostname belongs to Pijar (apex or any subdomain). Used to
 *  validate redirect targets: the Pijar relay must never follow — or hand
 *  the browser — a redirect to a host outside *.pijarsekolah.id. */
function isPijarHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === "pijarsekolah.id" || h.endsWith(".pijarsekolah.id");
}

function rewriteLocation(location: string, upstreamOrigin: string): string {
  try {
    const url = new URL(location, upstreamOrigin);
    if (!isPijarHost(url.hostname)) {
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

/**
 * External shim tag (R2): the minified shim is served from our own origin
 * at /shim.js (see app/shim.js/route.ts) with an immutable cache, and
 * versioned by the content hash so a shim change is never hidden behind
 * that cache. A plain <script src> without defer/async in <head> still
 * executes before any deferred bundle script — the anti-detect ordering
 * (shim first) is unchanged, while the proxied HTML shrinks from ~58 KB
 * back to roughly its upstream size (~600 B for the login shell).
 */
const SHIM_TAG = `<script src="/shim.js?v=${BRIDGE_SHIM_MIN_HASH}"></script>`;

/**
 * Boot preloads for the Pijar portal SPA (R5, PERF-BASELINE.md).
 *
 * Measured (1 Dec 2026, staging): the main bundle starts ~1.8 s into the
 * load and all 7 dynamic chunks + 1916.css only start downloading AFTER
 * it finishes downloading and executes (chunk startTime ≈ bundle end),
 * adding ~0.9–1.1 s to the boot gap before the login input appears. The
 * chunk URLs are root-relative (/<id>.<version>.js) on this origin, so a
 * <link rel="preload"> in the shell HTML lets the browser fetch them in
 * parallel with the bundle — same URLs the SPA will request, so the
 * preloaded responses are reused from the memory cache.
 *
 * Version-pinned: only injected when the shell references the observed
 * bundle (main.1.23.3.js). If Pijar ships a new version (different chunk
 * ids), no preloads are injected — the page simply boots the old way.
 * main.css is NOT preloaded: the shell already carries a parser-discovered
 * <link rel="stylesheet"> for it, so preloading would add nothing.
 * firebase.js is likewise already a parser-discovered <script defer>.
 */
const PIJAR_BOOT_VERSION = "1.23.3";
const PIJAR_BOOT_CHUNKS = [
  "4293",
  "1916",
  "9620",
  "9460",
  "9380",
  "4692",
  "4861",
];

function pijarBootPreloads(html: string): string {
  if (!html.includes(`main.${PIJAR_BOOT_VERSION}.js`)) return "";
  let tags = "";
  for (const id of PIJAR_BOOT_CHUNKS) {
    tags += `<link rel="preload" as="script" href="/${id}.${PIJAR_BOOT_VERSION}.js">`;
  }
  tags += `<link rel="preload" as="style" href="/1916.css">`;
  return tags;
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
 *  app.ab12cd34.css. Unversioned names (main.css, firebase.js) never match.
 *  P2-12: a bare 8-digit run is NOT a hash — photo-20240101.jpg (a date)
 *  used to match [0-9a-f]{8,} and get `immutable` for a year, serving a
 *  stale file if upstream replaced its content under the same name. A hex
 *  run only counts when it contains at least one a–f letter. */
const VERSIONED_NAME = /[.-]\d+\.\d+\.\d+(?:[.-]|$)/;
const HASHED_NAME = /[.-]([0-9a-f]{8,})(?:[.-]|$)/;

function hasFingerprint(name: string): boolean {
  if (VERSIONED_NAME.test(name)) return true;
  const m = HASHED_NAME.exec(name);
  return !!m && /[a-f]/.test(m[1] ?? "");
}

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
  // P2-12: never grant a 1-year immutable cache to a response upstream
  // explicitly marked no-store / no-cache — the upstream author is saying
  // this content may change under the same name.
  const upstreamCache = upstream.headers.get("cache-control") || "";
  if (/no-store|no-cache/i.test(upstreamCache)) return false;
  const last = pathSegments[pathSegments.length - 1] ?? "";
  return STATIC_EXT.test(last) && hasFingerprint(last);
}

function applyStaticCache(
  req: NextRequest,
  resHeaders: Headers,
  upstream: Response,
  pathSegments: string[],
  contentType: string,
  hasSetCookie: boolean,
  allowShortCache = false,
): void {
  // P2-12: an upstream `no-store` is a hard prohibition — never turn it
  // into any browser cache, immutable or short. (`no-cache` still allows
  // the Pijar short-cache allow-list below: that is the deliberate R1
  // override for known-stable per-release assets, capped at 1 h — but it
  // never grants `immutable`; see isImmutableAsset.)
  const upstreamCache = upstream.headers.get("cache-control") || "";
  if (/no-store/i.test(upstreamCache)) return;
  if (isImmutableAsset(req, upstream, pathSegments, contentType, hasSetCookie)) {
    resHeaders.set(
      "cache-control",
      "public, max-age=31536000, immutable",
    );
    return;
  }
  if (
    allowShortCache &&
    isShortCacheAsset(req, upstream, pathSegments, contentType, hasSetCookie)
  ) {
    resHeaders.set(
      "cache-control",
      "public, max-age=3600, stale-while-revalidate=86400",
    );
  }
}

/** Unversioned but stable-per-release Pijar assets: main.css, 1916.css,
 *  firebase.js and font files. Their content only changes when Pijar
 *  ships a new release, so a short 1 h cache + stale-while-revalidate is
 *  safe — but never `immutable`: the filename does not change when the
 *  content does. Pijar relay only: a generic site's unversioned files may
 *  change at any time. ETag/Last-Modified from upstream keep flowing
 *  through, so revalidation can still answer 304. */
const SHORT_CACHE_NAMES = /^(?:main\.css|1916\.css|firebase\.js)$/i;
const SHORT_CACHE_EXT = /\.(?:woff2?|ttf|otf)$/i;

function isShortCacheAsset(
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
  return SHORT_CACHE_NAMES.test(last) || SHORT_CACHE_EXT.test(last);
}

/* ---------------- Generic "any link" relay (/web/<host>/...) ---------------- */

const MAX_GENERIC_BYTES = 10 * 1024 * 1024;

/** Same 10 MB response cap as the generic relay, applied to the Pijar
 *  relay too (it previously buffered without any limit). */
const MAX_PIJAR_BYTES = 10 * 1024 * 1024;

/**
 * Parse a hostname that looks like a numeric IPv4 address in any of the
 * forms inet_aton() (and browsers / getaddrinfo) accept, and return its
 * four octets — or null when the name is not numeric-IP-like at all (an
 * ordinary DNS name). Returns "invalid" when the name LOOKS numeric but
 * does not parse as a valid IPv4: it is an IP in disguise, not a hostname,
 * and must be rejected rather than passed on to DNS.
 *
 * Forms covered (all resolve to 127.0.0.1 and must be rejected):
 *   0177.0.0.1   (octal octet), 127.1 (short form), 2130706433 (single
 *   32-bit decimal), 0x7f000001 / 0x7f.0.0.1 (hex). A leading-0 octet
 *   containing 8/9 ("08.0.0.1") is malformed, not decimal — rejected too.
 */
function numericIPv4Octets(name: string): number[] | "invalid" | null {
  const labels = name.split(".");
  const isNumericLabel = (s: string) =>
    /^(?:0[xX][0-9a-fA-F]+|[0-9]+)$/.test(s);
  if (!labels.every(isNumericLabel)) return null;
  if (labels.length > 4) return "invalid";
  const values: number[] = [];
  for (const label of labels) {
    let v: number;
    if (/^0[xX]/.test(label)) {
      v = parseInt(label.slice(2), 16);
    } else if (label.length > 1 && label.startsWith("0")) {
      if (/[89]/.test(label)) return "invalid";
      v = parseInt(label, 8);
    } else {
      v = parseInt(label, 10);
    }
    if (!Number.isSafeInteger(v) || v < 0) return "invalid";
    values.push(v);
  }
  // inet_aton semantics: every part but the last must fit in one octet;
  // the last part fills the remaining bytes (up to 256^(5-n) - 1).
  const n = values.length;
  for (let i = 0; i < n - 1; i++) {
    if ((values[i] ?? 0) > 255) return "invalid";
  }
  if ((values[n - 1] ?? 0) > Math.pow(256, 5 - n) - 1) return "invalid";
  let total = 0;
  for (let i = 0; i < n - 1; i++) {
    total += (values[i] ?? 0) * Math.pow(256, 3 - i);
  }
  total += values[n - 1] ?? 0;
  return [
    (total >>> 24) & 255,
    (total >>> 16) & 255,
    (total >>> 8) & 255,
    total & 255,
  ];
}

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
    name === "localhost.localdomain" ||
    name === "ip6-localhost" ||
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
  // Numeric IPv4 in ANY spelling (decimal / octal / hex / short form /
  // single integer): normalise to octets first, then judge the octets.
  // Anything that looks numeric but does not parse is rejected outright.
  const numeric = numericIPv4Octets(name);
  if (numeric === "invalid") return false;
  if (numeric) {
    const o = numeric;
    if (o[0] === 0 || o[0] === 10 || o[0] === 127) return false;
    if (o[0] === 169 && o[1] === 254) return false;
    if (o[0] === 172 && o[1] >= 16 && o[1] <= 31) return false;
    if (o[0] === 192 && o[1] === 168) return false;
    if (o[0] === 100 && o[1] >= 64 && o[1] <= 127) return false;
    if (o[0] === 192 && o[1] === 0 && (o[2] === 0 || o[2] === 2)) return false;
    if (o[0] === 198 && o[1] === 51 && o[2] === 100) return false;
    if (o[0] === 203 && o[1] === 0 && o[2] === 113) return false;
    if (o[0] >= 224) return false;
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
  // P2-10: protocol-relative URLs with a port (//host:8080/path) were not
  // rewritten — the browser then loaded them from the real host, outside
  // the relay and without the shim. The port is part of the captured host.
  out = out.replace(/\/\/([A-Za-z0-9._-]+(?::\d+)?)(?=[/?#]|$)/g, "/web/$1");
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

/** Friendly error page for top-level navigations (P2-4): an upstream
 *  failure used to render as raw JSON inside the iframe, with no way to
 *  retry. When the request looks like a browser navigation
 *  (Accept: text/html) return a small HTML page with the message and a
 *  retry button that reloads the relay URL; API/XHR callers still get
 *  JSON so their parsing does not break. */
export function errorResponse(
  req: NextRequest,
  message: string,
  status: number,
): Response {
  const accept = req.headers.get("accept") || "";
  if (!accept.includes("text/html")) {
    return new Response(JSON.stringify({ success: false, message }), {
      status,
      headers: { "content-type": "application/json" },
    });
  }
  const safe = message
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return new Response(
    `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Terjadi kesalahan</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:32em;margin:20vh auto;padding:0 1.5em;text-align:center;color:#202124}button{font:inherit;padding:.6em 1.4em;border:none;border-radius:999px;background:#1a73e8;color:#fff;cursor:pointer}</style></head><body><h1>Terjadi kesalahan</h1><p>${safe}</p><button type="button" onclick="location.reload()">Muat ulang</button></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

function genericBlocked(
  req: NextRequest,
  message: string,
  status = 400,
): Response {
  return errorResponse(req, message, status);
}

function pijarBlocked(
  req: NextRequest,
  message: string,
  status = 502,
): Response {
  return errorResponse(req, message, status);
}

/**
 * Wrap an upstream body stream so it can still be passed through without
 * buffering, but aborts (with an error) once more than `maxBytes` have
 * flowed. Used for non-textual Pijar responses whose Content-Length is
 * unknown: without this, a huge upstream body would stream unbounded.
 */
function capReadableStream(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): ReadableStream<Uint8Array> | null {
  if (!body) return null;
  const reader = body.getReader();
  let total = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            /* ignore */
          }
          controller.error(
            new Error(`Response exceeds ${maxBytes} bytes`),
          );
          return;
        }
        controller.enqueue(value);
      }
    },
    async cancel() {
      try {
        await reader.cancel();
      } catch {
        /* ignore */
      }
    },
  });
}

/**
 * Generic reverse proxy for arbitrary public sites, used by the /web/<host>/...
 * route. Unlike the Pijar relay it NEVER forwards this app's credentials:
 * Cookie and Authorization are stripped from the request, and upstream
 * Set-Cookie is confined to Path=/web/<host> so foreign cookies can never
 * reach /pijar/* or overwrite the Pijar session. The target is any allowed
 * public host: http input is upgraded to https, absolute URLs in textual
 * bodies are rewritten to /web/<host> form, redirects are followed only
 * through the relay (each hop re-validated), and the bridge shim is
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
    // GENERIC_STRIP_HEADERS (not just HOP_HEADERS): Cookie and
    // Authorization are stripped here — the browser sends this app's
    // cookies (incl. the Pijar session) on every /web/<host>/… request,
    // and they must never reach an arbitrary foreign host.
    if (!GENERIC_STRIP_HEADERS.has(key.toLowerCase())) headers.set(key, value);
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
    // P2-5: log hanya path, tanpa query — query string upstream bisa
    // membawa token (mis. ?token= di URL aktivasi) dan log Vercel
    // menyimpannya apa adanya.
    const logPath = new URL(upstreamUrl).pathname;
    console.error(`[web-proxy] upstream fetch failed: ${logPath}`, err);
    return genericBlocked(req, "Situs tidak dapat dihubungi dari server aplikasi ini.", 502);
  }

  const contentType = upstream.headers.get("content-type") || "";
  const contentLength = Number(upstream.headers.get("content-length") || "0");
  if (contentLength > MAX_GENERIC_BYTES) {
    try {
      await upstream.body?.cancel();
    } catch {
      /* ignore */
    }
    return genericBlocked(req, "Respons situs melebihi batas 10 MB.", 413);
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
      lower === "permissions-policy" ||
      lower === "cross-origin-opener-policy" ||
      lower === "cross-origin-embedder-policy" ||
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
    // Confine the foreign site's cookies under /web/<host>: they keep
    // working inside this host's relay, but can never be sent to /pijar/*
    // or overwrite the Pijar session cookies (same name, Path=/).
    resHeaders.append("set-cookie", rewriteSetCookie(cookie, `/web/${host}`));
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
        return genericBlocked(req, "Situs mengarahkan ke host yang tidak diizinkan.");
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

  // No-body statuses (304 / 204 / 205): the Response constructor forbids
  // ANY non-null body with these statuses — even an empty one. Upstream
  // answers 304 on conditional revalidation (reloads, repeat loads), so
  // falling through to readCapped + `new Response(buf, { status: 304 })`
  // throws `TypeError: Response constructor: Invalid response status code
  // 304` and Next.js answers 500 to the browser (proven 2 Des 2026, run 4:
  // G2 + G8 failed exactly this way). Forward the 304 with a null body
  // instead — the browser then uses its cached copy, which is what a 304
  // means. ETag / Last-Modified / Cache-Control stay in resHeaders, so
  // the cached copy remains usable. Same handling as proxyToUpstream.
  if (
    upstream.status === 304 ||
    upstream.status === 204 ||
    upstream.status === 205
  ) {
    try {
      await upstream.body?.cancel();
    } catch {
      /* ignore */
    }
    return new Response(null, { status: upstream.status, headers: resHeaders });
  }

  const { buf, capped } = await readCapped(upstream.body);
  if (capped) {
    return genericBlocked(req, "Respons situs melebihi batas 10 MB.", 413);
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
    text = stripMetaCSP(text);
    text = stripJSIntegrity(text);
    // R2: external shim (same-origin <script src>, parser-blocking, still
    // the first script in <head>). No preloads here: chunk names are
    // Pijar-specific and this relay serves arbitrary foreign sites.
    if (/<head[^>]*>/i.test(text)) {
      text = text.replace(/<head[^>]*>/i, (m) => `${m}${SHIM_TAG}`);
    } else if (/<html[^>]*>/i.test(text)) {
      text = text.replace(/<html[^>]*>/i, (m) => `${m}<head>${SHIM_TAG}</head>`);
    } else {
      text = `${SHIM_TAG}${text}`;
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

  // R4: /s.js on the portal 404s on every login load (observed: upstream
  // answers 404 with a ~34 KB body that then gets the shim injected).
  // Answer the 404 directly — no upstream round-trip, no shimmed body.
  if (path === "s.js" && upstreamOrigin === `https://${PORTAL_HOST}`) {
    return new Response(null, { status: 404 });
  }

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
    // redirect: "manual" on purpose, same as the generic relay: an
    // upstream redirect to a host outside *.pijarsekolah.id must never be
    // followed blindly server-side (its content would be served under this
    // app's origin, shim included). 3xx responses are validated and handed
    // back to the browser below instead.
    upstream = await upstreamFetch(upstreamUrl, {
      method: req.method,
      headers,
      body,
      redirect: "manual",
    });
  } catch (err) {
    // P2-5: log hanya path, tanpa query (potensi token di query string).
    // Responsnya juga tidak lagi menggemakan URL upstream lengkap.
    const logPath = new URL(upstreamUrl).pathname;
    console.error(`[pijar-proxy] upstream fetch failed: ${logPath}`, err);
    return errorResponse(
      req,
      "Upstream Pijar tidak dapat dihubungi dari server aplikasi ini.",
      502,
    );
  }

  const contentType = upstream.headers.get("content-type") || "";
  // P2-5: log per-request hanya method + path + status — tanpa query.
  const logPath = new URL(upstreamUrl).pathname;
  console.error(
    `[pijar-proxy] ${req.method} ${logPath} -> ${upstream.status} fetch=${Date.now() - fetchStart}ms`,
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
      lower === "permissions-policy" ||
      lower === "cross-origin-opener-policy" ||
      lower === "cross-origin-embedder-policy" ||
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
    // P2-16: normalisasi Path ke / — bila upstream suatu hari mengirim
    // Set-Cookie dengan Path sempit (mis. /v1/auth), cookie tidak akan
    // terkirim pada request relay lain dan sesi hilang diam-diam.
    resHeaders.append("set-cookie", rewriteSetCookie(cookie, "/"));
  }
  // allowShortCache: unversioned Pijar assets (main.css, fonts, ...) get
  // a 1 h cache + stale-while-revalidate — never immutable. See R1.
  applyStaticCache(
    req,
    resHeaders,
    upstream,
    pathSegments,
    contentType,
    setCookies.length > 0,
    true,
  );

  // Redirects are NOT followed server-side (redirect: "manual" above).
  // A 3xx whose Location stays inside *.pijarsekolah.id is handed back to
  // the browser with its Location rewritten to the matching relay (the
  // browser then re-requests through the relay, shim intact). A redirect
  // to any other host — or an unparseable/non-http(s) target — is refused:
  // serving foreign content under this app's origin, shim included, is
  // exactly what the manual-redirect policy exists to prevent.
  if (upstream.status >= 300 && upstream.status < 400) {
    const loc = upstream.headers.get("location");
    if (loc) {
      let target: URL | null = null;
      try {
        target = new URL(loc, upstreamOrigin);
      } catch {
        target = null;
      }
      if (
        !target ||
        (target.protocol !== "http:" && target.protocol !== "https:") ||
        !isPijarHost(target.hostname)
      ) {
        try {
          await upstream.body?.cancel();
        } catch {
          /* ignore */
        }
        return pijarBlocked(
          req,
          "Upstream Pijar mengarahkan ke host di luar pijarsekolah.id.",
          502,
        );
      }
      // resHeaders already carries the rewritten Location (above).
    }
    try {
      await upstream.body?.cancel();
    } catch {
      /* ignore */
    }
    return new Response(null, { status: upstream.status, headers: resHeaders });
  }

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

  // Response cap (same 10 MB as the generic relay): refuse anything
  // larger before buffering it. Content-Length is checked first; bodies
  // without one are capped while reading/streaming below.
  const contentLength = Number(upstream.headers.get("content-length") || "0");
  if (contentLength > MAX_PIJAR_BYTES) {
    try {
      await upstream.body?.cancel();
    } catch {
      /* ignore */
    }
    return pijarBlocked(req, "Respons Pijar melebihi batas 10 MB.", 413);
  }

  if (!textual) {
    // Binary / opaque body: stream straight through — unless upstream
    // compressed it, in which case buffer + decompress first (Next.js
    // strips Content-Encoding from route-handler responses, so forwarding
    // gzipped bytes without the header would arrive corrupt).
    if (upstreamEncoding) {
      const { buf: rawBuf, capped } = await readCapped(upstream.body);
      if (capped) {
        return pijarBlocked(req, "Respons Pijar melebihi batas 10 MB.", 413);
      }
      return new Response(decodeUpstreamBytes(rawBuf) as BodyInit, {
        status: upstream.status,
        headers: resHeaders,
      });
    }
    // No Content-Length header: the size is unknown, so stream through a
    // capped wrapper instead of unbounded. When Content-Length is present
    // it was already checked against the cap above.
    const hasLength = upstream.headers.has("content-length");
    return new Response(
      hasLength
        ? upstream.body
        : capReadableStream(upstream.body, MAX_PIJAR_BYTES),
      {
        status: upstream.status,
        headers: resHeaders,
      },
    );
  }

  const { buf: rawBuf, capped } = await readCapped(upstream.body);
  if (capped) {
    return pijarBlocked(req, "Respons Pijar melebihi batas 10 MB.", 413);
  }
  let text = decodeUpstreamText(rawBuf);
  // ORDER MATTERS (P1-3): root-relative URLs are prefixed FIRST, while
  // absolute Pijar URLs are still absolute — then rewriteTextUrls turns
  // absolute https://siswa.pijarsekolah.id/foo into the portal path /foo.
  // The old order did it backwards: /foo was then re-prefixed to
  // /pijar-api/exam/foo on exam pages, and upstream answered 404.
  text = rewriteRootRelativeUrls(
    text,
    relayPrefixForHost(new URL(upstreamOrigin).hostname),
  );
  text = rewriteTextUrls(text);
  if (contentType.includes("javascript")) {
    text = stripJSIntegrity(text);
  }
  if (contentType.includes("text/html")) {
    text = stripIntegrityAttrs(text);
    text = stripMetaCSP(text);
    text = stripJSIntegrity(text);
    // R2 + R5: boot preloads FIRST (so the browser discovers them before
    // the parser-blocking shim script fetch), then the external shim tag.
    // Preloads only exist on the portal shell (version-pinned inside
    // pijarBootPreloads); everywhere else this is just the shim tag.
    const headExtra = pijarBootPreloads(text) + SHIM_TAG;
    if (/<head[^>]*>/i.test(text)) {
      text = text.replace(/<head[^>]*>/i, (m) => `${m}${headExtra}`);
    } else if (/<html[^>]*>/i.test(text)) {
      text = text.replace(/<html[^>]*>/i, (m) => `${m}<head>${headExtra}</head>`);
    } else {
      text = `${headExtra}${text}`;
    }
  }
  return new Response(text, { status: upstream.status, headers: resHeaders });
}
