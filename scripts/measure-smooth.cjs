/**
 * Smoothness measurement harness for the Pijar public web proxy.
 *
 * Measures, against a running production server (`npm start`):
 *  A. Full login-page load until the username input appears (real Pijar
 *     upstream through the proxy; no credentials are ever filled/submitted).
 *  B. Bundle fetch: main.*.js size, transfer time, cache headers (via curl
 *     semantics — raw HTTP, two runs: cold + warm/second fetch).
 *  C. Generic-site navigation: example.com -> click its only link; does the
 *     iframe fully reload (JS marker survival) and how long does it take?
 *     Same for wikipedia.org -> click an article link.
 *  D. Router-handled click: a mock SPA page (bubble-phase router handler
 *     that preventDefaults + pushStates, like React Router) with the real
 *     bridge shim injected — does the shim force a full navigation anyway?
 *
 * Usage: node scripts/measure-smooth.cjs [--base http://localhost:3100]
 *        [--out /tmp/smooth-baseline.json]
 * The server is started automatically if not already up.
 */
const { spawn, execSync } = require("child_process");
const fs = require("fs");
const http = require("http");
const path = require("path");

const BASE = (process.argv.find((a) => a.startsWith("--base=")) || "--base=http://localhost:3100").slice(7);
const OUT = (process.argv.find((a) => a.startsWith("--out=")) || "--out=").slice(6) || null;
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
  console.log("[measure] playwright-core not found, installing scratch copy in /tmp/pw ...");
  execSync("npm install --prefix /tmp/pw playwright-core@1.65.1 --no-audit --no-fund", { stdio: "inherit" });
  return require("/tmp/pw/node_modules/playwright-core");
}
const { chromium } = loadPlaywright();

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function serverUp() {
  return new Promise((resolve) => {
    http.get(BASE + "/", (res) => { res.resume(); resolve(res.statusCode === 200); }).on("error", () => resolve(false));
  });
}
async function waitServer() {
  for (let i = 0; i < 40; i++) { if (await serverUp()) return true; await sleep(1500); }
  return false;
}

/** Extract the injected BRIDGE_SHIM source from lib/bridge-shim.ts.
 * The file stores it as a TS template literal, so the raw text between the
 * backticks must be EVALUATED as a template literal (its `\\.` escapes
 * become `\.` in the real injected script). Slicing the raw text and
 * injecting it verbatim would double-escape every regex and silently
 * disable the Pijar-host checks — that exact mistake invalidated an
 * earlier draft of scenario D. The literal contains no ${...} holes. */
function loadShimSource() {
  const src = fs.readFileSync(path.join(REPO, "lib", "bridge-shim.ts"), "utf8");
  const start = src.indexOf("`(function(){");
  const end = src.lastIndexOf("})();`");
  if (start === -1 || end === -1) throw new Error("could not extract BRIDGE_SHIM");
  const literal = src.slice(start, end + 6); // include the closing backtick
  if (literal.includes("${")) throw new Error("BRIDGE_SHIM literal has interpolations; extraction unsafe");
  return eval(literal); // eslint-disable-line no-eval
}

function rawGet(urlStr, acceptEncoding) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const t0 = Date.now();
    http.get({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, headers: { "Accept-Encoding": acceptEncoding || "identity" } }, (res) => {
      let bytes = 0;
      res.on("data", (c) => { bytes += c.length; });
      res.on("end", () => resolve({ status: res.statusCode, ms: Date.now() - t0, bytes, headers: res.headers }));
      res.on("error", reject);
    }).on("error", reject);
  });
}

(async () => {
  let serverProc = null;
  if (!(await serverUp())) {
    console.log("[measure] starting `npm start` on " + BASE);
    const port = new URL(BASE).port || "3100";
    serverProc = spawn("npm", ["start", "--", "-p", port], { cwd: REPO, stdio: "ignore", detached: true });
    if (!(await waitServer())) { console.log("FAIL server did not come up"); process.exit(1); }
  }
  console.log("[measure] server up at " + BASE);
  const out = { base: BASE, at: new Date().toISOString(), scenarios: {} };

  // ---------- B. Bundle fetch via raw HTTP ----------
  try {
    const login = await rawGet(BASE + "/pijar/portal/smaspergcikinijakarta/login?__pijar_desktop=1");
    const html = await new Promise((resolve, reject) => {
      http.get(BASE + "/pijar/portal/smaspergcikinijakarta/login?__pijar_desktop=1", (res) => {
        let s = ""; res.on("data", (c) => { s += c; }); res.on("end", () => resolve(s)); res.on("error", reject);
      }).on("error", reject);
    });
    const m = html.match(/\/main\.[\w.-]*\.js/) || html.match(/main\.[^"']*\.js/);
    const bundlePath = m ? (m[0].startsWith("/") ? m[0] : "/" + m[0]) : "/main.1.23.3.js";
    const cold = await rawGet(BASE + bundlePath);
    const warm = await rawGet(BASE + bundlePath);
    const gz = await rawGet(BASE + bundlePath, "gzip");
    out.scenarios.bundle = {
      path: bundlePath,
      loginHtmlMs: login.ms, loginHtmlBytes: login.bytes, loginHtmlStatus: login.status,
      coldMs: cold.ms, coldBytes: cold.bytes, coldStatus: cold.status,
      warmMs: warm.ms, warmBytes: warm.bytes, warmStatus: warm.status,
      gzipMs: gz.ms, gzipBytes: gz.bytes, gzipStatus: gz.status,
      gzipEncoding: gz.headers["content-encoding"] || null,
      cacheControl: warm.headers["cache-control"] || null,
      etag: warm.headers.etag || null,
      lastModified: warm.headers["last-modified"] || null,
      contentEncoding: warm.headers["content-encoding"] || null,
      contentType: warm.headers["content-type"] || null,
    };
    console.log("[B] bundle", JSON.stringify(out.scenarios.bundle, null, 1));
  } catch (e) {
    out.scenarios.bundle = { error: String(e) };
    console.log("[B] ERROR", String(e));
  }

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  try {
    // ---------- A. Login load ----------
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      const t0 = Date.now();
      await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
      const frame = page.frameLocator("iframe").first();
      let inputMs = null;
      try {
        await frame.locator('form input[name="username"]').waitFor({ timeout: 60000 });
        inputMs = Date.now() - t0;
      } catch { inputMs = null; }
      // second load (warm): reload outer page, measure again
      const t1 = Date.now();
      await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
      let inputMs2 = null;
      try {
        await frame.locator('form input[name="username"]').waitFor({ timeout: 60000 });
        inputMs2 = Date.now() - t1;
      } catch { inputMs2 = null; }
      out.scenarios.loginLoad = { coldMs: inputMs, warmReloadMs: inputMs2 };
      console.log("[A] login load", JSON.stringify(out.scenarios.loginLoad));
      await ctx.close();
    }

    // ---------- C. Generic navigation: example.com (load only — the live
    // example.com page currently has NO links at all) + wikipedia click ----------
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
      const addr = page.locator(".addr-input");
      const tE = Date.now();
      await addr.click(); await addr.fill("example.com"); await page.keyboard.press("Enter");
      const frame = page.frameLocator("iframe").first();
      let exampleMs = null;
      try {
        await frame.locator("text=This domain is for use").first().waitFor({ timeout: 60000 });
        exampleMs = Date.now() - tE;
      } catch { exampleMs = null; }
      out.scenarios.genericExample = { loadMs: exampleMs, note: "live example.com has no links; click test uses Wikipedia instead" };
      console.log("[C] example.com load", JSON.stringify(out.scenarios.genericExample));
      await ctx.close();
    }

    // ---------- C2. Generic navigation: wikipedia.org ----------
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
      const addr = page.locator(".addr-input");
      await addr.click(); await addr.fill("en.wikipedia.org/wiki/Jakarta"); await page.keyboard.press("Enter");
      const frame = page.frameLocator("iframe").first();
      let loadedMs = null;
      const tL = Date.now();
      try {
        await frame.locator("#firstHeading").waitFor({ timeout: 60000 });
        loadedMs = Date.now() - tL;
      } catch { loadedMs = null; }
      await sleep(500);
      await page.evaluate(() => { document.querySelector("iframe").contentWindow.__navMarker = "marker-" + Date.now(); });
      const t0 = Date.now();
      // Article links arrive as ABSOLUTE https://en.wikipedia.org/wiki/... in
      // source, so the proxy rewrites them to /web/en.wikipedia.org/wiki/...
      const link = frame.locator('#mw-content-text a[href="/web/en.wikipedia.org/wiki/Indonesia"]').first();
      let href = null;
      try { href = await link.getAttribute("href"); } catch { /* ignore */ }
      let navMs = null, markerSurvived = null, heading = null;
      try {
        await link.click({ timeout: 15000 });
        for (let i = 0; i < 60; i++) {
          await sleep(500);
          const h = await page.evaluate(() => {
            const f = document.querySelector("iframe");
            return { heading: f.contentDocument.querySelector("#firstHeading")?.textContent || null, marker: f.contentWindow.__navMarker, href: f.contentWindow.location.href };
          });
          if (h.heading === "Indonesia") { navMs = Date.now() - t0; markerSurvived = typeof h.marker === "string"; heading = h.heading; break; }
          if (i === 59) { heading = h.heading; markerSurvived = typeof h.marker === "string"; }
        }
      } catch (e) { navMs = null; }
      out.scenarios.genericWikipedia = { loadMs: loadedMs, clickedHref: href, clickToSettledMs: navMs, finalHeading: heading, fullReload: markerSurvived === false, markerSurvived };
      console.log("[C2] wikipedia article click", JSON.stringify(out.scenarios.genericWikipedia));
      await ctx.close();
    }

    // ---------- D. Router-handled click vs shim ----------
    // Served on the staging origin via page.route so the page has a real
    // origin (about:blank breaks pushState). The mock router attaches its
    // click handler to the #app container (bubble phase) — exactly like
    // React Router, which listens at the React root, i.e. BELOW document.
    // Two links: a relative in-app link (what the Pijar SPA renders) and an
    // absolute Pijar link. A correct shim must let the router handle both
    // without a full navigation; a plain link with no router must still be
    // intercepted into the relay.
    {
      const shim = loadShimSource();
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      const mockHtml = `<!doctype html><html><head><script>${shim}</script></head><body>
        <div id="app"><a id="rel" href="/smaspergcikinijakarta/nilai">Nilai</a>
        <a id="abs" href="https://siswa.pijarsekolah.id/smaspergcikinijakarta/tugas">Tugas (absolute)</a>
        <a id="plain" href="https://example.com/plain">Plain</a></div>
        <script>
          window.__routerHandled = 0;
          document.getElementById("app").addEventListener("click", function(e){
            var t = e.target && e.target.closest ? e.target.closest("a[href]") : null;
            if(!t || t.id === "plain") return;
            e.preventDefault();
            window.__routerHandled++;
            history.pushState({}, "", t.getAttribute("href"));
            document.getElementById("app").dataset.route = t.getAttribute("href");
          }, false);
        </script>
      </body></html>`;
      await page.route("**/mock-spa", (route) => route.fulfill({ contentType: "text/html", body: mockHtml }));
      await page.goto(BASE + "/mock-spa", { waitUntil: "domcontentloaded", timeout: 30000 });
      await sleep(300);
      await page.evaluate(() => { window.__marker = "alive"; });
      // Click the router-handled RELATIVE link.
      await page.click("#rel");
      await sleep(800);
      const dRel = await page.evaluate(() => ({
        routerHandled: window.__routerHandled,
        route: document.getElementById("app").dataset.route || null,
        url: location.pathname,
        marker: window.__marker || null,
      }));
      // Click the router-handled ABSOLUTE Pijar link.
      await page.click("#abs");
      await sleep(800);
      const dAbs = await page.evaluate(() => ({
        routerHandled: window.__routerHandled,
        route: document.getElementById("app").dataset.route || null,
        url: location.pathname,
        marker: window.__marker || null,
      }));
      out.scenarios.routerClick = { relative: dRel, absolutePijar: dAbs };
      console.log("[D] router-handled clicks", JSON.stringify(out.scenarios.routerClick));
      await ctx.close();
    }
  } finally {
    await browser.close();
    if (serverProc) { try { process.kill(-serverProc.pid); } catch { serverProc.kill(); } }
  }

  console.log("\n[measure] SUMMARY\n" + JSON.stringify(out, null, 2));
  if (OUT) { fs.writeFileSync(OUT, JSON.stringify(out, null, 2)); console.log("[measure] wrote " + OUT); }
})().catch((e) => { console.error("[measure] FATAL", e); process.exit(1); });
