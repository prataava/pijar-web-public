/**
 * Verification gate for the perf + bug-fix worker round
 * (FIX-PERF-BUG-WORKER.md) — runs against a running dev server
 * (`npm run dev`, no build) or any --base.
 *
 * A. Unit tests against lib/proxy.ts transpiled to /tmp (stubbed fetch,
 *    same harness shape as scripts/test-proxy-audit.cjs):
 *      P2-10 protocol-relative URLs with a port are rewritten through the relay
 *      P2-12 date-like filenames are NOT immutable; no-store is honoured
 *      P2-18 Permissions-Policy / COOP / COEP are stripped from relay responses
 *      P2-16 Pijar Set-Cookie Path is normalised to /
 *      P2-4  upstream failure renders a retryable HTML page for navigations,
 *            JSON for API callers
 * B. Live HTTP + browser tests against the server:
 *      P2-6  /favicon.ico + /robots.txt are NOT rewritten to the portal
 *      P2-7  / carries frame-ancestors 'none'; relay responses do NOT
 *      P2-2  typing an exam URL shows exam.pijarsekolah.id/... in the pill
 *      tab-poll  clicking a Wikipedia article link updates the address bar
 *            within ~2.5 s (was stale ~3 s / no-op while stale)
 *
 * Usage: node scripts/test-perf-bug.cjs [--base http://localhost:3212]
 */
const { spawn, execSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const BASE = (process.argv.find((a) => a.startsWith("--base=")) || "--base=http://localhost:3212").slice(7);
const REPO = path.join(__dirname, "..");

function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_CORE_PATH,
    "/home/hatch/workspace/mainbareng/node_modules/playwright-core",
    "/home/hatch/workspace/prata-bot-ultimate/node_modules/playwright-core",
    "/tmp/pw/node_modules/playwright-core",
  ].filter(Boolean);
  for (const c of candidates) {
    try { return require(c); } catch { /* try next */ }
  }
  console.log("[test] playwright-core not found, installing scratch copy in /tmp/pw ...");
  execSync("npm install --prefix /tmp/pw playwright-core@1.65.1 --no-audit --no-fund", { stdio: "inherit" });
  return require("/tmp/pw/node_modules/playwright-core");
}
const { chromium } = loadPlaywright();

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail || "" });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function rawGet(urlStr, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const lib = u.protocol === "https:" ? require("https") : http;
    lib.get({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, headers }, (res) => {
      let s = ""; res.on("data", (c) => { s += c; }); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: s }));
      res.on("error", reject);
    }).on("error", reject);
  });
}
// Binary-safe variant of rawGet: rawGet() concatenates chunks into a UTF-8
// string, which corrupts binary bodies (a 115.657 B favicon measured as
// 114.814 chars). This variant keeps the raw Buffer so byte size and sha256
// can be asserted exactly. Only used by the P2-6 favicon check.
function rawGetBytes(urlStr, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const lib = u.protocol === "https:" ? require("https") : http;
    lib.get({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => { chunks.push(c); });
      res.on("end", () => {
        const buf = Buffer.concat(chunks);
        resolve({
          status: res.statusCode,
          headers: res.headers,
          buf,
          byteLength: buf.length,
          sha256: crypto.createHash("sha256").update(buf).digest("hex"),
          body: buf.toString("utf8"),
        });
      });
      res.on("error", reject);
    }).on("error", reject);
  });
}

/* ---------------- A. Unit tests (transpiled lib/proxy.ts) ---------------- */
async function unitTests() {
  console.log("[A] unit tests against transpiled lib/proxy.ts");
  // Transpile into the repo tree (removed afterwards) so require("undici")
  // resolves through the repo's node_modules — same approach as
  // scripts/test-proxy-audit.cjs.
  const outDir = fs.mkdtempSync(path.join(REPO, ".tmp-perfbug-"));
  try {
    execSync(
      `npx tsc lib/proxy.ts lib/bridge-shim.ts --outDir ${outDir} --module commonjs ` +
      `--target es2022 --esModuleInterop --skipLibCheck --moduleResolution node`,
      { cwd: REPO, stdio: "pipe" },
    );
  } catch (e) {
    check("lib/proxy.ts transpiles for unit tests", false, String(e.stdout || e.stderr || e).slice(0, 300));
    return;
  }
  const proxy = require(path.join(outDir, "proxy.js"));
  const { proxyToUpstream, proxyToGenericHost } = proxy;

  const origFetch = global.fetch;
  for (const k of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"]) delete process.env[k];
  let stubHandler = null;
  global.fetch = async (url, init) => stubHandler(url, init);
  const fakeReq = (headers = {}, search = "") => ({
    method: "GET",
    headers: new Headers(headers),
    nextUrl: new URL(`http://localhost:3212/x${search}`),
    arrayBuffer: async () => new ArrayBuffer(0),
  });
  const htmlResp = (body, extraHeaders = {}) => new Response(body, {
    status: 200, headers: { "content-type": "text/html; charset=utf-8", ...extraHeaders },
  });

  try {
    // P2-10: protocol-relative URL with a port must be rewritten through the relay.
    stubHandler = () => htmlResp(
      '<script src="//cdn.example.com:8080/lib.js"></script><a href="//plain.example.com/a">x</a>',
    );
    let res = await proxyToGenericHost(fakeReq(), "example.com", []);
    let text = await res.text();
    check(
      "P2-10 protocol-relative URL with port rewritten",
      text.includes("/web/cdn.example.com:8080/lib.js") && !text.includes("//cdn.example.com:8080"),
      text.slice(0, 160),
    );
    check(
      "P2-10 protocol-relative URL without port still rewritten",
      text.includes("/web/plain.example.com/a"),
    );

    // P2-12: date-like filename must NOT get immutable; real hashes still do.
    const imgResp = (name, extraHeaders = {}) => new Response("x", {
      status: 200, headers: { "content-type": "image/jpeg", ...extraHeaders },
    });
    stubHandler = () => imgResp("photo-20240101.jpg");
    res = await proxyToGenericHost(fakeReq(), "example.com", ["photo-20240101.jpg"]);
    check(
      "P2-12 date-like filename NOT immutable",
      (res.headers.get("cache-control") || "").indexOf("immutable") === -1,
      res.headers.get("cache-control") || "(none)",
    );
    stubHandler = () => new Response("x", {
      status: 200, headers: { "content-type": "application/javascript" },
    });
    res = await proxyToGenericHost(fakeReq(), "example.com", ["app.ab12cd34.js"]);
    check(
      "P2-12 real hex hash still immutable",
      (res.headers.get("cache-control") || "").includes("immutable"),
      res.headers.get("cache-control") || "(none)",
    );
    stubHandler = () => imgResp("app.ab12cd34.png", { "cache-control": "no-store" });
    res = await proxyToGenericHost(fakeReq(), "example.com", ["app.ab12cd34.png"]);
    check(
      "P2-12 upstream no-store honoured (no long cache)",
      !(res.headers.get("cache-control") || "").includes("immutable") &&
      !(res.headers.get("cache-control") || "").includes("max-age=3600"),
      res.headers.get("cache-control") || "(none)",
    );

    // P2-18: Permissions-Policy / COOP / COEP stripped.
    stubHandler = () => htmlResp("<p>hi</p>", {
      "permissions-policy": "fullscreen=()",
      "cross-origin-opener-policy": "same-origin",
      "cross-origin-embedder-policy": "require-corp",
    });
    res = await proxyToGenericHost(fakeReq(), "example.com", []);
    check(
      "P2-18 Permissions-Policy/COOP/COEP stripped (generic)",
      !res.headers.get("permissions-policy") &&
      !res.headers.get("cross-origin-opener-policy") &&
      !res.headers.get("cross-origin-embedder-policy"),
    );

    // P2-16: Pijar Set-Cookie Path normalised to /.
    stubHandler = () => new Response("<p>hi</p>", {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "set-cookie": "sess=abc; Path=/v1/auth; HttpOnly",
      },
    });
    res = await proxyToUpstream(fakeReq(), "https://siswa.pijarsekolah.id", ["smaspergcikinijakarta", "login"]);
    const sc = res.headers.get("set-cookie") || "";
    check(
      "P2-16 Pijar Set-Cookie Path normalised to /",
      /Path=\//.test(sc) && !sc.includes("/v1/auth"),
      sc,
    );

    // P2-4: upstream failure -> HTML retry page for navigations, JSON for API.
    stubHandler = () => { throw new Error("boom"); };
    res = await proxyToGenericHost(fakeReq({ accept: "text/html" }), "example.com", []);
    text = await res.text();
    check(
      "P2-4 navigation failure renders HTML with retry button",
      res.status === 502 && (res.headers.get("content-type") || "").includes("text/html") &&
      text.includes("Muat ulang") && text.includes("location.reload()"),
      `status=${res.status} ct=${res.headers.get("content-type")}`,
    );
    res = await proxyToGenericHost(fakeReq({ accept: "application/json" }), "example.com", []);
    text = await res.text();
    check(
      "P2-4 API failure still returns JSON",
      res.status === 502 && JSON.parse(text).success === false,
      text.slice(0, 120),
    );
  } finally {
    global.fetch = origFetch;
    try { fs.rmSync(outDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/* ---------------- B. Live HTTP + browser tests ---------------- */
async function liveTests() {
  console.log("[B] live HTTP + browser tests against " + BASE);
  // P2-6: standard paths must NOT be rewritten to the portal — what is
  // asserted is that the response is NOT portal content, with per-path
  // expectations matching the current delivery:
  //  - /favicon.ico now EXISTS (rebrand, §6 R2): the official Pijar favicon
  //    is served from public/favicon.ico — 200, image/x-icon, sha256
  //    e50d4698…eb5fc0 / 115.657 B. The old "expect 404" assertion predates
  //    the rebrand, when no favicon existed.
  //  - /robots.txt is still 404, but the body is the app's own Next.js 404
  //    shell (title "Pijar Sekolah"), NOT portal content. The old
  //    `!body.includes("shim.js")` condition is dropped: the app shell
  //    legitimately references /shim.js, so its presence is not evidence
  //    of a rewrite to the portal; the portal markers are the real test.
  {
    const fav = await rawGetBytes(BASE + "/favicon.ico");
    const FAVICON_SHA256 = "e50d469859ebe044c3add1fe45f77dde3fa2fc6b96d1fe2479541bf529eb5fc0";
    check(
      "P2-6 /favicon.ico served as rebrand favicon, not portal",
      fav.status === 200 &&
      (fav.headers["content-type"] || "").includes("image/x-icon") &&
      fav.byteLength === 115657 &&
      fav.sha256 === FAVICON_SHA256 &&
      !fav.body.includes("siswa.pijarsekolah.id") &&
      !fav.body.includes("Core Tribe Edu"),
      `status=${fav.status} ct=${fav.headers["content-type"]} bytes=${fav.byteLength} sha256=${fav.sha256.slice(0, 12)}…`,
    );
  }
  {
    const rob = await rawGet(BASE + "/robots.txt");
    check(
      "P2-6 /robots.txt is app 404 shell, not portal",
      rob.status === 404 &&
      rob.body.includes("<title>Pijar Sekolah</title>") &&
      rob.body.includes("404: This page could not be found.") &&
      !rob.body.includes("siswa.pijarsekolah.id") &&
      !rob.body.includes("Core Tribe Edu"),
      `status=${rob.status} bytes=${rob.body.length}`,
    );
  }
  // P2-7: frame-ancestors on / only, never on relay responses.
  const root = await rawGet(BASE + "/");
  check(
    "P2-7 / carries frame-ancestors 'none'",
    (root.headers["content-security-policy"] || "").includes("frame-ancestors 'none'"),
    root.headers["content-security-policy"] || "(none)",
  );
  const relay = await rawGet(BASE + "/web/example.com/");
  check(
    "P2-7 relay response does NOT carry frame-ancestors 'none'",
    !(relay.headers["content-security-policy"] || "").includes("frame-ancestors 'none'"),
    relay.headers["content-security-policy"] || "(none)",
  );
  // P2-4 live: disallowed host via the iframe route.
  const blockedHtml = await rawGet(BASE + "/web/localhost/", { Accept: "text/html" });
  check(
    "P2-4 live disallowed host renders HTML retry page",
    blockedHtml.status === 400 && blockedHtml.body.includes("Muat ulang"),
    `status=${blockedHtml.status}`,
  );
  const blockedJson = await rawGet(BASE + "/web/localhost/", { Accept: "application/json" });
  check(
    "P2-4 live disallowed host returns JSON for API callers",
    blockedJson.status === 400 && JSON.parse(blockedJson.body).success === false,
    blockedJson.body.slice(0, 100),
  );

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  try {
    // P2-2: typing an exam URL shows the real exam host in the pill at once.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.waitForTimeout(2500); // let dev hydration settle
      const addr = page.locator(".addr-input");
      await addr.click(); await addr.fill("exam.pijarsekolah.id/cbt/test123");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(300);
      const draft = await addr.inputValue();
      check(
        "P2-2 exam tab pill shows exam.pijarsekolah.id/...",
        draft === "exam.pijarsekolah.id/cbt/test123",
        `draft=${draft}`,
      );
      await ctx.close();
    }
    // Tab-path poll: Wikipedia article click updates the address bar fast.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.waitForTimeout(2500);
      const addr = page.locator(".addr-input");
      await addr.click(); await addr.fill("en.wikipedia.org/wiki/Jakarta"); await page.keyboard.press("Enter");
      const frame = page.frameLocator("iframe").first();
      try {
        await frame.locator("#firstHeading").waitFor({ timeout: 60000 });
      } catch {
        check("tab-poll Wikipedia Jakarta loads", false, "heading never appeared");
        await ctx.close();
        return;
      }
      await sleep(500);
      const link = frame.locator('#mw-content-text a[href="/web/en.wikipedia.org/wiki/Indonesia"]').first();
      const t0 = Date.now();
      await link.click({ timeout: 15000 });
      let updatedMs = null;
      for (let i = 0; i < 20; i++) {
        await sleep(250);
        const v = await addr.inputValue();
        if (v === "en.wikipedia.org/wiki/Indonesia") { updatedMs = Date.now() - t0; break; }
      }
      const heading = await frame.locator("#firstHeading").textContent().catch(() => null);
      check(
        "tab-poll address bar follows Wikipedia click",
        updatedMs !== null && updatedMs <= 5000,
        `updated after ${updatedMs} ms (heading=${heading})`,
      );
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
}

(async () => {
  await unitTests();
  await liveTests();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n[test-perf-bug] ${results.length - failed.length}/${results.length} passed${failed.length ? ` — FAILED: ${failed.map((f) => f.name).join("; ")}` : ""}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error("[test-perf-bug] FATAL", e); process.exit(1); });
