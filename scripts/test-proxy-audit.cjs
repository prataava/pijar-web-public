/**
 * Playwright + HTTP gate for the lib/proxy.ts audit fixes (AUDIT-TOTAL.md)
 * and the perf fixes R1/R4/R6 (PERF-BASELINE.md).
 *
 * Runs against a local production server (`npm start`). If the server is
 * not up, the script starts it itself and stops it at the end. Pass
 * --base=http://localhost:3102 for a staging copy.
 *
 * No real credentials are used anywhere: the Pijar login form is only
 * checked for presence, never filled or submitted. The "Pijar session
 * cookie" in the leak test is a synthetic value (TESTSECRET-...) set by
 * the test itself, never a real token.
 *
 * Two parts:
 *  A. Unit tests against lib/proxy.ts transpiled to /tmp (stubbed fetch):
 *     P0-1 request/response cookie isolation, P1-2 redirect validation,
 *     P1-3 rewrite composition, P1-9 response cap, P1-13 meta CSP strip,
 *     R1 short-cache headers, R4 /s.js short-circuit.
 *  B. Live HTTP + browser tests against the staging server: P1-1 IP
 *     bypass forms -> 400, R6 no 308 on /web/<host>/, R4/R1 headers live,
 *     P0-1 no cookie leak to a generic echo host, Pijar login + exam
 *     shell smoke, Pijar redirect still served.
 *
 * Playwright is NOT a repo dependency: loaded like scripts/test-any-link.cjs.
 *
 * Usage: node scripts/test-proxy-audit.cjs [--base http://localhost:3000]
 */
const { spawn, execSync } = require("child_process");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const BASE = (process.argv.find((a) => a.startsWith("--base=")) || "--base=http://localhost:3000").slice(7);
const REPO = __dirname + "/..";

function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_CORE_PATH,
    "/home/hatch/workspace/mainbareng/node_modules/playwright-core",
    "/home/hatch/workspace/prata-bot-ultimate/node_modules/playwright-core",
    "/tmp/pw/node_modules/playwright-core",
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      return require(c);
    } catch { /* try next */ }
  }
  console.log("[test] playwright-core not found, installing scratch copy in /tmp/pw ...");
  execSync("npm install --prefix /tmp/pw playwright-core@1.65.1 --no-audit --no-fund", { stdio: "inherit" });
  return require("/tmp/pw/node_modules/playwright-core");
}
const { chromium } = loadPlaywright();

const results = [];
let skipped = 0;
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail || "" });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}
function skip(name, detail) {
  skipped++;
  console.log(`  SKIP  ${name}${detail ? " — " + detail : ""}`);
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function serverUp() {
  return new Promise((resolve) => {
    http.get(BASE + "/", (res) => { res.resume(); resolve(res.statusCode === 200); })
      .on("error", () => resolve(false));
  });
}
async function waitServer() {
  for (let i = 0; i < 40; i++) {
    if (await serverUp()) return true;
    await sleep(1500);
  }
  return false;
}

/** Raw GET with one retry (upstream echo hosts are flaky via the sandbox egress proxy). */
async function rawGetRetry(pathname, headers = {}, tries = 2) {
  let lastErr = null;
  for (let i = 0; i < tries; i++) {
    try {
      return await rawGet(pathname, headers);
    } catch (e) {
      lastErr = e;
      await sleep(2000);
    }
  }
  throw lastErr;
}
function rawGet(pathname, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(pathname, BASE);
    const req = http.get(url, { headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks),
      }));
    });
    req.on("error", reject);
    req.setTimeout(60000, () => req.destroy(new Error("timeout")));
  });
}

/* ---------------- Part A: unit tests on transpiled lib/proxy.ts -------- */

async function partA() {
  console.log("\n[Part A] unit tests (stubbed fetch) ...");
  // Transpile into the repo tree (removed afterwards) so `require("undici")`
  // resolves through the repo's node_modules.
  const outDir = path.join(REPO, ".proxy-unit-tmp");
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
  // Resolve undici from the repo's node_modules.
  const proxy = require(path.join(outDir, "proxy.js"));
  const { isAllowedGenericHost, proxyToUpstream, proxyToGenericHost } = proxy;

  // --- P1-1: IP bypass forms (unit, via exported guard) ---
  const bypass = [
    "0177.0.0.1", "127.1", "2130706433", "0x7f000001", "0x7f.0.0.1",
    "08.0.0.1", "1.2.3.4.5", "3232235521", "3232235777", "0", "4294967295",
    "localhost", "localhost.localdomain", "ip6-localhost",
    "169.254.169.254", "10.0.0.1", "192.168.1.1", "172.16.0.5",
    "172.31.255.255", "0.0.0.0", "100.64.0.1", "192.0.2.1",
  ];
  const bad = bypass.filter((h) => isAllowedGenericHost(h, null));
  check("P1-1 bypass forms rejected", bad.length === 0, bad.join(",") || `${bypass.length} forms`);
  const pub = ["example.com", "8.8.8.8", "1.1.1.1", "93.184.216.34", "en.wikipedia.org", "123.45.67.89"];
  const blockedPub = pub.filter((h) => !isAllowedGenericHost(h, null));
  check("P1-1 public hosts still allowed", blockedPub.length === 0, blockedPub.join(",") || `${pub.length} hosts`);

  // --- Stubbed fetch harness ---
  const origFetch = global.fetch;
  const origHttpsProxy = process.env.HTTPS_PROXY;
  const origHttpsProxyLc = process.env.https_proxy;
  const origHttpProxy = process.env.HTTP_PROXY;
  const origHttpProxyLc = process.env.http_proxy;
  delete process.env.HTTPS_PROXY;
  delete process.env.https_proxy;
  delete process.env.HTTP_PROXY;
  delete process.env.http_proxy;
  let seenRequest = null;
  let stubHandler = null;
  global.fetch = async (url, init) => {
    seenRequest = { url: String(url), headers: new Headers(init?.headers || {}) };
    return stubHandler(url, init);
  };
  const fakeReq = (headers = {}, search = "") => ({
    method: "GET",
    headers: new Headers(headers),
    nextUrl: new URL(`http://localhost:3102/x${search}`),
    arrayBuffer: async () => new ArrayBuffer(0),
  });
  const htmlResp = (body, extraHeaders = {}) => new Response(body, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", ...extraHeaders },
  });

  try {
    // --- P0-1: generic relay strips Cookie/Authorization ---
    stubHandler = () => new Response("ok", { status: 200, headers: { "content-type": "text/plain" } });
    await proxyToGenericHost(
      fakeReq({ cookie: "ps_rf=TESTSECRET-psrf; ps_exprf=TESTSECRET-exprf", authorization: "Bearer TESTSECRET-auth", "x-test": "1" }),
      "example.com", [],
    );
    const fwdCookie = seenRequest.headers.get("cookie");
    const fwdAuth = seenRequest.headers.get("authorization");
    check("P0-1 generic request strips Cookie", !fwdCookie, fwdCookie || "absent");
    check("P0-1 generic request strips Authorization", !fwdAuth, fwdAuth || "absent");
    check("P0-1 generic request keeps other headers", seenRequest.headers.get("x-test") === "1");

    // --- P0-1: generic Set-Cookie confined to /web/<host> ---
    stubHandler = () => new Response("ok", {
      status: 200,
      headers: {
        "content-type": "text/html",
        "set-cookie": "ps_rf=EVIL; Path=/; Domain=example.com",
      },
    });
    const genRes = await proxyToGenericHost(fakeReq(), "example.com", []);
    const setCookie = genRes.headers.get("set-cookie") || "";
    check("P0-1 generic Set-Cookie scoped to /web/<host>",
      /Path=\/web\/example\.com/i.test(setCookie) && !/Domain=/i.test(setCookie), setCookie);

    // --- P0-1: Pijar relay KEEPS cookies (session must survive) ---
    stubHandler = () => new Response("ok", { status: 200, headers: { "content-type": "text/plain" } });
    await proxyToUpstream(
      fakeReq({ cookie: "ps_rf=TESTSECRET-psrf" }),
      "https://siswa.pijarsekolah.id", ["smaspergcikinijakarta", "login"],
    );
    check("P0-1 Pijar relay still forwards Cookie",
      seenRequest.headers.get("cookie") === "ps_rf=TESTSECRET-psrf",
      seenRequest.headers.get("cookie") || "absent");

    // --- P1-2: Pijar redirects, same-host vs foreign ---
    stubHandler = () => new Response(null, {
      status: 302, headers: { location: "https://siswa.pijarsekolah.id/smaspergcikinijakarta/login" },
    });
    let r = await proxyToUpstream(fakeReq(), "https://siswa.pijarsekolah.id", [""]);
    check("P1-2 same-host redirect handed back with rewritten Location",
      r.status === 302 && r.headers.get("location") === "/smaspergcikinijakarta/login",
      `${r.status} loc=${r.headers.get("location")}`);
    stubHandler = () => new Response(null, {
      status: 302, headers: { location: "https://exam.pijarsekolah.id/cbt/x" },
    });
    r = await proxyToUpstream(fakeReq(), "https://siswa.pijarsekolah.id", [""]);
    check("P1-2 cross-subdomain Pijar redirect rewritten to relay",
      r.status === 302 && r.headers.get("location") === "/pijar-api/exam/cbt/x",
      `${r.status} loc=${r.headers.get("location")}`);
    stubHandler = () => new Response(null, {
      status: 302, headers: { location: "https://evil.example.com/steal" },
    });
    r = await proxyToUpstream(fakeReq(), "https://siswa.pijarsekolah.id", [""]);
    check("P1-2 foreign public redirect rewritten to generic relay",
      r.status === 302 && r.headers.get("location") === "/web/evil.example.com/steal",
      `${r.status} loc=${r.headers.get("location")}`);
    stubHandler = () => new Response(null, {
      status: 302, headers: { location: "http://localhost:9/steal" },
    });
    r = await proxyToUpstream(fakeReq(), "https://siswa.pijarsekolah.id", [""]);
    check("P1-2 dangerous redirect target refused (502)",
      r.status === 502 && (r.headers.get("location") || "") === "",
      `status=${r.status}`);
    stubHandler = () => new Response(null, {
      status: 302, headers: { location: "/relative/path" },
    });
    r = await proxyToUpstream(fakeReq(), "https://exam.pijarsekolah.id", ["cbt"]);
    check("P1-2 relative redirect stays in relay",
      r.status === 302 && (r.headers.get("location") || "").startsWith("/pijar-api/exam/"),
      `${r.status} loc=${r.headers.get("location")}`);

    // --- P1-3: rewrite composition on an exam page ---
    stubHandler = () => htmlResp(
      '<html><head><base href="/"></head><body>' +
      '<a href="https://siswa.pijarsekolah.id/smaspergcikinijakarta/login">portal</a>' +
      '<script src="/main.2.13.0.abc.js"></script>' +
      '<a href="https://exam.pijarsekolah.id/cbt/x">exam</a>' +
      "</body></html>",
    );
    r = await proxyToUpstream(fakeReq(), "https://exam.pijarsekolah.id", ["cbt", "test123"]);
    const examText = await r.text();
    check("P1-3 absolute siswa URL becomes portal path, not /pijar-api/exam/...",
      examText.includes('href="/smaspergcikinijakarta/login"') &&
      !examText.includes("/pijar-api/exam/smaspergcikinijakarta"),
      examText.slice(0, 200));
    check("P1-3 root-relative exam asset still prefixed with relay",
      examText.includes('src="/pijar-api/exam/main.2.13.0.abc.js"'));
    check("P1-3 absolute exam URL becomes relay path",
      examText.includes('href="/pijar-api/exam/cbt/x"'));

    // --- P1-13: meta CSP stripped, shim still injected ---
    stubHandler = () => htmlResp(
      '<html><head><meta http-equiv="Content-Security-Policy" content="script-src \'self\'">' +
      "<meta content=\"x\" http-equiv='content-security-policy-report-only'>" +
      "</head><body>hi</body></html>",
    );
    r = await proxyToUpstream(fakeReq(), "https://siswa.pijarsekolah.id", ["x"]);
    const cspText = await r.text();
    check("P1-13 meta CSP stripped from Pijar HTML",
      !/http-equiv\s*=\s*["']?content-security-policy/i.test(cspText),
      cspText.slice(0, 160));
    // R2/R3 (FASE 2, 1 Des 2026): shim is external + minified — the injected
    // tag is <script src="/shim.js?v=<hash>">, markers live in /shim.js, not HTML.
    check("P1-13 shim still injected after meta CSP strip",
      /<script src="\/shim\.js\?v=[0-9a-f]+"><\/script>/.test(cspText),
      cspText.slice(0, 160));
    stubHandler = () => htmlResp(
      '<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'">' +
      "</head><body>hi</body></html>",
    );
    r = await proxyToGenericHost(fakeReq(), "example.com", []);
    const genCsp = await r.text();
    check("P1-13 meta CSP stripped from generic HTML",
      !/http-equiv\s*=\s*["']?content-security-policy/i.test(genCsp));

    // --- P1-9: response cap on the Pijar relay ---
    stubHandler = () => new Response("x", {
      status: 200,
      headers: { "content-type": "text/html", "content-length": String(11 * 1024 * 1024) },
    });
    r = await proxyToUpstream(fakeReq(), "https://siswa.pijarsekolah.id", ["big"]);
    check("P1-9 Content-Length > 10 MB refused (413)", r.status === 413, `status=${r.status}`);
    stubHandler = () => new Response("x".repeat(11 * 1024 * 1024), {
      status: 200, headers: { "content-type": "text/html" },
    });
    r = await proxyToUpstream(fakeReq(), "https://siswa.pijarsekolah.id", ["big2"]);
    check("P1-9 uncapped body stream refused (413)", r.status === 413, `status=${r.status}`);

    // --- R1: short-cache headers for unversioned Pijar assets ---
    stubHandler = () => new Response("body { }", {
      status: 200,
      headers: { "content-type": "text/css", etag: '"abc-123"', "last-modified": "Mon, 30 Nov 2026 15:48:00 GMT" },
    });
    r = await proxyToUpstream(fakeReq(), "https://siswa.pijarsekolah.id", ["main.css"]);
    check("R1 main.css gets max-age=3600 + SWR (not immutable)",
      r.headers.get("cache-control") === "public, max-age=3600, stale-while-revalidate=86400",
      r.headers.get("cache-control") || "none");
    check("R1 ETag still forwarded for revalidation",
      r.headers.get("etag") === '"abc-123"', r.headers.get("etag") || "none");
    r = await proxyToUpstream(fakeReq(), "https://siswa.pijarsekolah.id", ["ubuntu-latin-400.woff2"]);
    check("R1 woff2 gets short cache",
      (r.headers.get("cache-control") || "").includes("max-age=3600"),
      r.headers.get("cache-control") || "none");
    stubHandler = () => new Response("console.log(1)", {
      status: 200, headers: { "content-type": "text/javascript" },
    });
    r = await proxyToUpstream(fakeReq(), "https://siswa.pijarsekolah.id", ["main.1.23.3.js"]);
    check("R1 versioned bundle keeps immutable",
      r.headers.get("cache-control") === "public, max-age=31536000, immutable",
      r.headers.get("cache-control") || "none");
    // Generic relay must NOT get the short cache (foreign files change anytime).
    stubHandler = () => new Response("body { }", {
      status: 200, headers: { "content-type": "text/css" },
    });
    r = await proxyToGenericHost(fakeReq(), "example.com", ["main.css"]);
    check("R1 generic main.css does NOT get short cache",
      (r.headers.get("cache-control") || "none") !== "public, max-age=3600, stale-while-revalidate=86400",
      r.headers.get("cache-control") || "none");

    // --- R4: /s.js short-circuit (no upstream fetch at all) ---
    let fetched = false;
    stubHandler = () => { fetched = true; return new Response("x"); };
    r = await proxyToUpstream(fakeReq(), "https://siswa.pijarsekolah.id", ["s.js"]);
    check("R4 /s.js answered 404 without upstream fetch",
      r.status === 404 && !fetched, `status=${r.status} fetched=${fetched}`);
    const sjsBody = await r.text();
    check("R4 /s.js body is empty (no shimmed 34 KB error page)", sjsBody.length === 0, `${sjsBody.length} bytes`);
  } finally {
    global.fetch = origFetch;
    if (origHttpsProxy !== undefined) process.env.HTTPS_PROXY = origHttpsProxy;
    if (origHttpsProxyLc !== undefined) process.env.https_proxy = origHttpsProxyLc;
    if (origHttpProxy !== undefined) process.env.HTTP_PROXY = origHttpProxy;
    if (origHttpProxyLc !== undefined) process.env.http_proxy = origHttpProxyLc;
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

/* ---------------- Part B: live HTTP + browser tests --------------------- */

async function partB() {
  console.log("\n[Part B] live tests against " + BASE + " ...");

  // --- P1-1 live: bypass forms -> 400 (no trailing slash: Next 308s it first) ---
  const bypass = ["0177.0.0.1", "127.1", "2130706433", "0x7f000001", "0x7f.0.0.1", "3232235521", "localhost.localdomain"];
  for (const h of bypass) {
    const r = await rawGet(`/web/${h}`);
    check(`P1-1 live /web/${h} -> 400`, r.status === 400, `status=${r.status}`);
  }
  const ex = await rawGet("/web/example.com");
  check("P1-1 live public host still served", ex.status === 200, `status=${ex.status}`);

  // --- R6: no 308 on trailing-slash generic URLs ---
  const slash = await rawGet("/web/example.com/?__pijar_desktop=1");
  check("R6 /web/example.com/ served directly (no 308)",
    slash.status === 200, `status=${slash.status} loc=${slash.headers.location || ""}`);
  const noslash = await rawGet("/web/example.com?__pijar_desktop=1");
  check("R6 /web/example.com still served", noslash.status === 200, `status=${noslash.status}`);

  // --- R4 live ---
  const sjs = await rawGet("/pijar/portal/s.js");
  check("R4 live /s.js -> 404 empty", sjs.status === 404 && sjs.body.length === 0,
    `status=${sjs.status} bytes=${sjs.body.length}`);

  // --- R1 live ---
  const css = await rawGet("/pijar/portal/main.css");
  check("R1 live main.css short cache",
    css.headers["cache-control"] === "public, max-age=3600, stale-while-revalidate=86400",
    css.headers["cache-control"] || "none");
  check("R1 live main.css keeps last-modified",
    !!css.headers["last-modified"], css.headers["last-modified"] || "none");
  const font = await rawGet("/pijar/portal/ubuntu-latin-400.woff2");
  check("R1 live font short cache",
    (font.headers["cache-control"] || "").includes("max-age=3600"),
    `status=${font.status} cc=${font.headers["cache-control"] || "none"}`);
  const bundle = await rawGet("/pijar/portal/main.1.23.3.js");
  check("R1 live versioned bundle still immutable",
    bundle.headers["cache-control"] === "public, max-age=31536000, immutable",
    `status=${bundle.status} cc=${bundle.headers["cache-control"] || "none"}`);

  // --- P0-1 live: generic Set-Cookie scoping (httpbin sets a cookie) ---
  try {
    const setC = await rawGetRetry("/web/httpbin.org/cookies/set?probe=1");
    const sc = setC.headers["set-cookie"];
    const scText = Array.isArray(sc) ? sc.join("; ") : (sc || "");
    check("P0-1 live generic Set-Cookie scoped to /web/httpbin.org",
      setC.status < 400 && /Path=\/web\/httpbin\.org/i.test(scText),
      `status=${setC.status} set-cookie=${scText.slice(0, 160) || "none"}`);
  } catch (e) {
    skip("P0-1 live generic Set-Cookie scoped to /web/httpbin.org",
      `httpbin unreachable (${String(e).split("\n")[0]}); unit check above covers the logic`);
  }

  // --- P1-3 live: exam bundle resolves through the relay ---
  const examBundle = await rawGet("/pijar-api/exam/main.2.13.0.9894093c2645168efed8.js");
  check("P1-3 live exam bundle via relay -> 200",
    examBundle.status === 200 && examBundle.body.length > 100000,
    `status=${examBundle.status} bytes=${examBundle.body.length}`);
  const examShell = await rawGet("/pijar-api/exam/cbt/test123");
  const examHtml = examShell.body.toString("utf-8");
  check("P1-3 live exam shell has no mis-prefixed siswa path",
    !examHtml.includes("/pijar-api/exam/smaspergcikinijakarta") &&
    !examHtml.includes("/pijar-api/exam/main.1.23.3"),
    `status=${examShell.status}`);

  // --- Browser: login smoke + P0-1 cookie leak via echo host ---
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.addCookies([
      { name: "ps_rf", value: "TESTSECRET-psrf-12345", domain: "localhost", path: "/" },
      { name: "ps_exprf", value: "TESTSECRET-exprf-12345", domain: "localhost", path: "/" },
    ]);
    const page = await ctx.newPage();
    await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    const frame = page.frameLocator("iframe:visible");
    try {
      await frame.locator('form input[name="username"]').waitFor({ timeout: 60000 });
      check("login smoke: Pijar login form renders via proxy", true);
    } catch {
      check("login smoke: Pijar login form renders via proxy", false, "username input not found");
    }
    // Direct relay fetch with the test cookies set: httpbin echoes the
    // headers the upstream actually received. The browser sends the
    // app-origin cookies (Path=/) on /web/... requests, so this is the
    // exact leak path from the audit. A raw-HTTP check with the same
    // Cookie header runs as well, so one slow upstream cannot crash
    // the suite.
    try {
      const rawEcho = await rawGetRetry("/web/httpbin.org/headers", {
        cookie: "ps_rf=TESTSECRET-psrf-12345; ps_exprf=TESTSECRET-exprf-12345",
        authorization: "Bearer TESTSECRET-auth-12345",
      });
      if (rawEcho.status !== 200) {
        // Upstream unreachable (relay returns 502): nothing was echoed,
        // so no leak can be concluded either way — skip, don't fail.
        skip("P0-1 live no Pijar cookie reaches generic upstream (raw)",
          `echo host returned ${rawEcho.status} (upstream unreachable)`);
      } else {
        const rawEchoText = rawEcho.body.toString("utf-8");
        check("P0-1 live no Pijar cookie reaches generic upstream (raw)",
          !rawEchoText.includes("TESTSECRET-psrf") && !rawEchoText.includes("TESTSECRET-exprf") &&
          !rawEchoText.includes("TESTSECRET-auth") && !rawEchoText.includes("ps_rf"),
          `status=${rawEcho.status} ${rawEchoText.slice(0, 200)}`);
      }
    } catch (e) {
      skip("P0-1 live no Pijar cookie reaches generic upstream (raw)",
        `httpbin unreachable (${String(e).split("\n")[0]}); unit check above covers the logic`);
    }
    try {
      const echo = await page.goto(BASE + "/web/httpbin.org/headers", { waitUntil: "commit", timeout: 90000 });
      if (!echo || echo.status() !== 200) {
        skip("P0-1 live no Pijar cookie reaches generic upstream (browser)",
          `echo host returned ${echo ? echo.status() : "no response"} (upstream unreachable)`);
      } else {
        const echoText = (await page.evaluate(() => document.body.innerText)).slice(0, 4000);
        check("P0-1 live no Pijar cookie reaches generic upstream (browser)",
          !echoText.includes("TESTSECRET-psrf") && !echoText.includes("TESTSECRET-exprf") &&
          !echoText.includes("ps_rf"),
          echoText.slice(0, 200));
      }
    } catch (e) {
      skip("P0-1 live no Pijar cookie reaches generic upstream (browser)",
        `browser echo timed out (${String(e).split("\n")[0]}); raw check above is authoritative`);
    }
    await ctx.close();
  } finally {
    await browser.close();
  }
}

/* ---------------- main ---------------- */
(async () => {
  let serverProc = null;
  if (!(await serverUp())) {
    console.log("[test] starting `npm start` ...");
    serverProc = spawn("npm", ["start"], { cwd: REPO, stdio: "ignore", detached: true });
    if (!(await waitServer())) {
      console.log("FAIL server did not come up");
      process.exit(1);
    }
  }
  console.log("[test] server up at " + BASE);
  try {
    await partA();
    await partB();
  } finally {
    if (serverProc) {
      try { process.kill(-serverProc.pid); } catch { /* ignore */ }
    }
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n[test] ${results.length - failed.length}/${results.length} checks passed, ${failed.length} failed.${skipped ? ` ${skipped} skipped.` : ""}`);
  if (failed.length) {
    console.log("FAILED:");
    for (const f of failed) console.log(`  - ${f.name} — ${f.detail}`);
    process.exit(1);
  }
  console.log("[test] ALL GREEN");
})();
