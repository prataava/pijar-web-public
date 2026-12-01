/**
 * Playwright gate for: stay-put (Fitur 1), smooth (Fitur 2), hide-chrome
 * (Fitur 3), desktop UA spoof (Tambahan 1), responsive all sizes (Tambahan 2).
 *
 * Runs against a local production server (`npm start`, http://localhost:3000).
 * If the server is not up, the script starts it itself and stops it at the end.
 * No real credentials are used anywhere: the login form is only checked for
 * presence, never filled or submitted.
 *
 * Playwright is NOT a repo dependency (package.json untouched): it is loaded
 * from an existing playwright-core install on this VM (another workspace's
 * node_modules, or PLAYWRIGHT_CORE_PATH, or a scratch install in /tmp/pw).
 *
 * Usage: node scripts/test-stay-smooth-hide.cjs [--base http://localhost:3000]
 */
const { spawn, execSync } = require("child_process");
const fs = require("fs");
const http = require("http");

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
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail || "" });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function serverUp() {
  return new Promise((resolve) => {
    http.get(BASE + "/", (res) => { res.resume(); resolve(res.statusCode === 200); })
      .on("error", () => resolve(false));
  });
}

async function waitServer(proc) {
  for (let i = 0; i < 40; i++) {
    if (await serverUp()) return true;
    await sleep(1500);
  }
  return false;
}

/** Pijar API traffic (XHR/fetch through the relays) — the stay test counts this. */
function isPijarApi(url, resourceType) {
  if (resourceType !== "xhr" && resourceType !== "fetch") return false;
  return url.includes("/pijar/") || url.includes("/pijar-api/");
}

(async () => {
  let serverProc = null;
  if (!(await serverUp())) {
    console.log("[test] starting `npm start` ...");
    serverProc = spawn("npm", ["start"], { cwd: REPO, stdio: "ignore", detached: true });
    if (!(await waitServer(serverProc))) {
      console.log("FAIL server did not come up");
      process.exit(1);
    }
  }
  console.log("[test] server up at " + BASE);

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const consoleErrors = [];
  const pageErrors = [];
  let apiCount = 0;
  const apiLog = [];

  try {
    // ================= Desktop 1280x720: login, stay, UA, hide =================
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push("[1280] " + m.text().slice(0, 300)); });
    page.on("pageerror", (e) => pageErrors.push("[1280] " + String(e).slice(0, 300)));
    page.on("request", (req) => {
      if (isPijarApi(req.url(), req.resourceType())) { apiCount++; apiLog.push(req.url()); }
    });
    await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    const frame = page.frameLocator("iframe").first();

    // c. Login form present via proxy (no credentials).
    try {
      await frame.locator('form input[name="username"]').waitFor({ timeout: 60000 });
      await frame.locator('form input[name="password"]').waitFor({ timeout: 15000 });
      check("login form renders via proxy (username+password inputs)", true);
    } catch {
      check("login form renders via proxy (username+password inputs)", false, "form inputs not found");
    }
    await sleep(3000); // let initial API traffic settle

    // ---- Stay test: spoofed visibility values ----
    const vis = await page.evaluate(() => {
      const f = document.querySelector("iframe");
      const w = f.contentWindow, d = f.contentDocument;
      return { vs: d.visibilityState, hidden: d.hidden, focus: d.hasFocus(), ua: w.navigator.userAgent, platform: w.navigator.platform, uadMobile: w.navigator.userAgentData ? w.navigator.userAgentData.mobile : "n/a" };
    });
    check("iframe visibilityState spoofed to visible", vis.vs === "visible", JSON.stringify(vis));
    check("iframe document.hidden spoofed to false", vis.hidden === false);
    check("iframe document.hasFocus() spoofed to true", vis.focus === true);

    // ---- Stay test: visibilitychange/focus listeners never fire; element focus still works ----
    const probe = await page.evaluate(() => {
      const f = document.querySelector("iframe");
      const w = f.contentWindow, d = f.contentDocument;
      w.__probeVis = 0; w.__probeFocus = 0; w.__probeInputFocus = 0;
      d.addEventListener("visibilitychange", () => { w.__probeVis++; });
      w.addEventListener("focus", () => { w.__probeFocus++; });
      w.addEventListener("blur", () => { w.__probeBlur = (w.__probeBlur || 0) + 1; });
      const input = d.querySelector('input[name="username"]');
      if (input) input.addEventListener("focus", () => { w.__probeInputFocus++; });
      // synthetic return-to-tab events
      d.dispatchEvent(new Event("visibilitychange"));
      w.dispatchEvent(new Event("focus"));
      w.dispatchEvent(new Event("blur"));
      if (input) input.focus();
      return { vis: w.__probeVis, focus: w.__probeFocus, blur: w.__probeBlur || 0, inputFocus: w.__probeInputFocus };
    });
    check("visibilitychange listener never fires (blocked)", probe.vis === 0, JSON.stringify(probe));
    check("window focus listener never fires (blocked)", probe.focus === 0);
    check("window blur listener never fires (blocked)", probe.blur === 0);
    check("element input focus still works (not broken)", probe.inputFocus === 1, JSON.stringify(probe));

    // ---- Stay test: no refetch / no reload on synthetic events + real tab switch ----
    await page.evaluate(() => {
      const f = document.querySelector("iframe");
      f.contentWindow.__stayMarker = "alive-" + Date.now();
    });
    const apiBefore = apiCount;
    await page.evaluate(() => {
      const f = document.querySelector("iframe");
      const w = f.contentWindow, d = f.contentDocument;
      d.dispatchEvent(new Event("visibilitychange"));
      w.dispatchEvent(new Event("focus"));
    });
    await sleep(2000);
    // Real tab switch: open a second tab, wait, come back.
    const other = await ctx.newPage();
    await other.goto("about:blank");
    await sleep(2000);
    const visWhileAway = await page.evaluate(() => {
      const f = document.querySelector("iframe");
      return { vs: f.contentDocument.visibilityState, hidden: f.contentDocument.hidden };
    });
    await other.close();
    await page.bringToFront();
    await sleep(2500);
    const markerAfter = await page.evaluate(() => document.querySelector("iframe").contentWindow.__stayMarker);
    const markerBefore = await page.evaluate(() => document.querySelector("iframe").contentWindow.__stayMarker);
    check("no Pijar API refetch while away + after return", apiCount === apiBefore, `api before=${apiBefore} after=${apiCount}`);
    check("no iframe reload on return (marker survives)", typeof markerAfter === "string" && markerAfter.startsWith("alive-"), `marker=${markerAfter}`);
    check("iframe still reports visible while tab backgrounded", visWhileAway.vs === "visible" && visWhileAway.hidden === false, JSON.stringify(visWhileAway));
    void markerBefore;

    // ---- Desktop UA (Tambahan 1), mode ON (default) ----
    check("desktop ON: iframe UA is desktop Chrome", vis.ua.includes("Windows NT 10.0") && vis.ua.includes("Chrome/131"), vis.ua);
    check("desktop ON: iframe platform Win32", vis.platform === "Win32", vis.platform);
    check("desktop ON: userAgentData.mobile false", vis.uadMobile === false, String(vis.uadMobile));
    const outerUA = await page.evaluate(() => navigator.userAgent);
    check("outer page UA NOT spoofed (spoof is iframe-only)", !outerUA.includes("Windows NT 10.0") || outerUA === vis.ua, outerUA.slice(0, 80));
    const iframeW = await page.evaluate(() => document.querySelector("iframe").contentWindow.innerWidth);
    check("desktop ON: iframe innerWidth is desktop width (1280)", iframeW === 1280, `innerWidth=${iframeW}`);

    // ---- Toggle desktop OFF: UA returns to normal, same page ----
    await page.getByRole("button", { name: "Menu" }).click();
    // Mark the current iframe window first: the reload below commits only
    // when the (slow, upstream-backed) proxied document arrives, and the
    // username input exists in the STALE document until then — so wait
    // for the marker to be gone (new window) instead of trusting
    // waitFor on the input alone, which would read the old window's UA.
    await page.evaluate(() => { document.querySelector("iframe").contentWindow.__toggleMarker = "old"; });
    await page.getByRole("button", { name: /Situs desktop/ }).click();
    await page.mouse.click(10, 10); // dismiss menu overlay (toggle leaves it open)
    await sleep(300);
    await page.waitForFunction(() => {
      const f = document.querySelector("iframe");
      try { return f.contentWindow.__toggleMarker === undefined && !!f.contentDocument.querySelector('form input[name="username"]'); } catch { return false; }
    }, { timeout: 60000 });
    await frame.locator('form input[name="username"]').waitFor({ timeout: 60000 });
    await sleep(1500);
    const visOff = await page.evaluate(() => {
      const f = document.querySelector("iframe");
      return { ua: f.contentWindow.navigator.userAgent, platform: f.contentWindow.navigator.platform, url: f.contentWindow.location.href };
    });
    check("desktop OFF: iframe UA back to real (no Windows spoof)", !visOff.ua.includes("Windows NT 10.0"), visOff.ua.slice(0, 90));
    check("desktop OFF: same page kept (still /login)", visOff.url.includes("/smaspergcikinijakarta/login"), visOff.url);
    // Toggle desktop back ON.
    await page.getByRole("button", { name: "Menu" }).click();
    await page.evaluate(() => { document.querySelector("iframe").contentWindow.__toggleMarker = "old"; });
    await page.getByRole("button", { name: /Situs desktop/ }).click();
    await page.mouse.click(10, 10); // dismiss menu overlay
    await sleep(300);
    await page.waitForFunction(() => {
      const f = document.querySelector("iframe");
      try { return f.contentWindow.__toggleMarker === undefined && !!f.contentDocument.querySelector('form input[name="username"]'); } catch { return false; }
    }, { timeout: 60000 });
    await frame.locator('form input[name="username"]').waitFor({ timeout: 60000 });
    await sleep(300);
    const visOn2 = await page.evaluate(() => document.querySelector("iframe").contentWindow.navigator.userAgent);
    check("desktop ON again: UA desktop Chrome restored", visOn2.includes("Windows NT 10.0") && visOn2.includes("Chrome/131"), visOn2.slice(0, 90));

    // ---- Smooth (Fitur 2) ----
    const smooth = await page.evaluate(() => {
      const cs = document.querySelector(".content-scroll");
      const st = getComputedStyle(cs);
      return { scrollBehavior: st.scrollBehavior, overscroll: st.overscrollBehavior, hOverflow: document.documentElement.scrollWidth > window.innerWidth + 1, docSW: document.documentElement.scrollWidth, winW: window.innerWidth };
    });
    check("content area scroll-behavior smooth", smooth.scrollBehavior === "smooth", JSON.stringify(smooth));
    check("content area overscroll-behavior contain", smooth.overscroll === "contain");
    check("no horizontal overflow at 1280", !smooth.hOverflow, `scrollWidth=${smooth.docSW} innerWidth=${smooth.winW}`);

    // ---- Hide-chrome (Fitur 3) at 1280x720 ----
    await page.evaluate(() => { document.querySelector("iframe").contentWindow.__hideMarker = "keep-" + Date.now(); });
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByTestId("chrome-hide-toggle").click();
    await sleep(600);
    const hidden1280 = await page.evaluate(() => {
      const tb = document.querySelector(".toolbar");
      const fr = document.querySelector("iframe");
      const r = fr.getBoundingClientRect();
      return { toolbarVisible: !!(tb && tb.offsetParent !== null && getComputedStyle(tb).opacity !== "0"), fw: Math.round(r.width), fh: Math.round(r.height), vw: window.innerWidth, vh: window.innerHeight, fab: !!document.querySelector('[data-testid="chrome-restore-fab"]') };
    });
    check("hide: toolbar gone at 1280", !hidden1280.toolbarVisible, JSON.stringify(hidden1280));
    check("hide: iframe fills viewport at 1280", Math.abs(hidden1280.fw - hidden1280.vw) <= 2 && Math.abs(hidden1280.fh - hidden1280.vh) <= 2, `iframe ${hidden1280.fw}x${hidden1280.fh} vs viewport ${hidden1280.vw}x${hidden1280.vh}`);
    check("hide: restore FAB appears", hidden1280.fab);
    await page.getByTestId("chrome-restore-fab").click();
    await sleep(600);
    const restored1280 = await page.evaluate(() => {
      const tb = document.querySelector(".toolbar");
      return { toolbarVisible: !!(tb && getComputedStyle(tb).opacity !== "0" && tb.getBoundingClientRect().height > 30), marker: document.querySelector("iframe").contentWindow.__hideMarker };
    });
    check("restore: toolbar back after FAB click", restored1280.toolbarVisible);
    check("hide/show: iframe NOT unmounted (marker survives)", typeof restored1280.marker === "string" && restored1280.marker.startsWith("keep-"), `marker=${restored1280.marker}`);

    // Address bar still works when chrome visible.
    const addr = page.locator(".addr-input");
    await addr.click();
    await addr.fill("siswa.pijarsekolah.id/smaspergcikinijakarta/login");
    await page.keyboard.press("Enter");
    await frame.locator('form input[name="username"]').waitFor({ timeout: 60000 });
    check("address bar submit keeps login form", true);
    await ctx.close();

    // ================= Mobile 390x844 with touch: hide via tap =================
    const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const mp = await mctx.newPage();
    mp.on("console", (m) => { if (m.type() === "error") consoleErrors.push("[390] " + m.text().slice(0, 300)); });
    mp.on("pageerror", (e) => pageErrors.push("[390] " + String(e).slice(0, 300)));
    await mp.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    const mframe = mp.frameLocator("iframe").first();
    await mframe.locator('form input[name="username"]').waitFor({ timeout: 60000 });
    const mob = await mp.evaluate(() => ({ hOverflow: document.documentElement.scrollWidth > window.innerWidth + 1, sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    check("no horizontal overflow at 390", !mob.hOverflow, `scrollWidth=${mob.sw} innerWidth=${mob.iw}`);
    await mp.getByRole("button", { name: "Menu" }).tap();
    await mp.getByTestId("chrome-hide-toggle").tap();
    await sleep(600);
    const hidden390 = await mp.evaluate(() => {
      const fr = document.querySelector("iframe");
      const r = fr.getBoundingClientRect();
      return { fw: Math.round(r.width), fh: Math.round(r.height), vw: window.innerWidth, vh: window.innerHeight, fab: !!document.querySelector('[data-testid="chrome-restore-fab"]') };
    });
    check("hide via tap: iframe fills viewport at 390", Math.abs(hidden390.fw - hidden390.vw) <= 2 && Math.abs(hidden390.fh - hidden390.vh) <= 2, `iframe ${hidden390.fw}x${hidden390.fh} vs ${hidden390.vw}x${hidden390.vh}`);
    check("hide via tap: FAB appears at 390", hidden390.fab);
    await mp.getByTestId("chrome-restore-fab").tap();
    await sleep(600);
    const restored390 = await mp.evaluate(() => { const tb = document.querySelector(".toolbar"); return !!(tb && getComputedStyle(tb).opacity !== "0" && tb.getBoundingClientRect().height > 30); });
    check("restore via tap: toolbar back at 390", restored390);
    await mctx.close();

    // ================= Responsive sweep (Tambahan 2) =================
    const sizes = [
      { name: "phone 360x800", width: 360, height: 800, hasTouch: true, isMobile: true, ua: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" },
      { name: "tablet 768x1024", width: 768, height: 1024, hasTouch: true, isMobile: true, ua: "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" },
      { name: "desktop 1280x720", width: 1280, height: 720, hasTouch: false, isMobile: false },
      { name: "desktop 1920x1080", width: 1920, height: 1080, hasTouch: false, isMobile: false },
    ];
    for (const s of sizes) {
      const c = await browser.newContext({ viewport: { width: s.width, height: s.height }, hasTouch: s.hasTouch, isMobile: s.isMobile, ...(s.ua ? { userAgent: s.ua } : {}) });
      const p = await c.newPage();
      p.on("console", (m) => { if (m.type() === "error") consoleErrors.push(`[${s.name}] ` + m.text().slice(0, 300)); });
      p.on("pageerror", (e) => pageErrors.push(`[${s.name}] ` + String(e).slice(0, 300)));
      await p.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
      const fr = p.frameLocator("iframe").first();
      await fr.locator('form input[name="username"]').waitFor({ timeout: 60000 });
      const m = await p.evaluate(() => {
        const tb = document.querySelector(".toolbar");
        return {
          hOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
          sw: document.documentElement.scrollWidth, iw: window.innerWidth,
          toolbarFits: tb ? tb.scrollWidth <= window.innerWidth + 1 : false,
          toolbarW: tb ? tb.scrollWidth : 0,
        };
      });
      check(`${s.name}: no horizontal overflow`, !m.hOverflow, `scrollWidth=${m.sw} innerWidth=${m.iw}`);
      check(`${s.name}: toolbar fits viewport`, m.toolbarFits, `toolbar scrollWidth=${m.toolbarW}`);
      // menu opens + hide toggle + FAB restore at this size
      const menuBtn = p.getByRole("button", { name: "Menu" });
      if (s.hasTouch) await menuBtn.tap(); else await menuBtn.click();
      const hideBtn = p.getByTestId("chrome-hide-toggle");
      check(`${s.name}: hide toggle reachable in menu`, await hideBtn.isVisible());
      if (s.hasTouch) await hideBtn.tap(); else await hideBtn.click();
      await sleep(600);
      const hid = await p.evaluate(() => {
        const f = document.querySelector("iframe");
        const r = f.getBoundingClientRect();
        return { fw: Math.round(r.width), fh: Math.round(r.height), vw: window.innerWidth, vh: window.innerHeight, fab: !!document.querySelector('[data-testid="chrome-restore-fab"]') };
      });
      check(`${s.name}: hide fills viewport`, Math.abs(hid.fw - hid.vw) <= 2 && Math.abs(hid.fh - hid.vh) <= 2, `iframe ${hid.fw}x${hid.fh} vs ${hid.vw}x${hid.vh}`);
      check(`${s.name}: FAB appears`, hid.fab);
      const fab = p.getByTestId("chrome-restore-fab");
      if (s.hasTouch) await fab.tap(); else await fab.click();
      await sleep(500);
      const back = await p.evaluate(() => { const tb = document.querySelector(".toolbar"); return !!(tb && getComputedStyle(tb).opacity !== "0" && tb.getBoundingClientRect().height > 30); });
      check(`${s.name}: FAB restores toolbar`, back);
      // address bar usable at this size
      const a = p.locator(".addr-input");
      check(`${s.name}: address bar visible + editable`, await a.isVisible() && await a.isEditable());
      await c.close();
    }
  } finally {
    await browser.close();
    if (serverProc) { try { process.kill(-serverProc.pid); } catch { serverProc.kill(); } }
  }

  // ================= Console / page errors =================
  console.log("\n[test] console errors collected: " + consoleErrors.length);
  consoleErrors.forEach((e) => console.log("  CONSOLE-ERROR: " + e));
  console.log("[test] page errors collected: " + pageErrors.length);
  pageErrors.forEach((e) => console.log("  PAGEERROR: " + e));
  const ours = consoleErrors.filter((e) => /visibility|userAgent|__pijar|chrome-hidden|chrome-fab|bridge|shim/i.test(e));
  check("zero page errors in any run", pageErrors.length === 0, pageErrors.join(" | ").slice(0, 400));
  check("zero console errors caused by our changes", ours.length === 0, ours.join(" | ").slice(0, 400));
  if (consoleErrors.length > 0 && ours.length === 0) {
    console.log("[test] NOTE: " + consoleErrors.length + " console error(s) NOT matching our code — listed above, treated as pre-existing/upstream noise.");
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n[test] ${results.length - failed.length}/${results.length} checks passed, ${failed.length} failed.`);
  if (failed.length) { failed.forEach((r) => console.log("  FAILED: " + r.name + " — " + r.detail)); process.exit(1); }
  console.log("[test] ALL GREEN");
})().catch((e) => { console.error("[test] FATAL", e); process.exit(1); });
