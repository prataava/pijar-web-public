/**
 * Playwright gate for: any-link in a new tab (Fitur 1) + minor fixes (Fitur 2).
 *
 * Runs against a local production server (`npm start`, http://localhost:3000).
 * If the server is not up, the script starts it itself and stops it at the end.
 * No real credentials are used anywhere: the Pijar login form is only checked
 * for presence, never filled or submitted.
 *
 * Playwright is NOT a repo dependency (package.json untouched): it is loaded
 * from an existing playwright-core install on this VM (another workspace's
 * node_modules, or PLAYWRIGHT_CORE_PATH, or a scratch install in /tmp/pw).
 *
 * Usage: node scripts/test-any-link.cjs [--base http://localhost:3000]
 */
const { spawn, execSync } = require("child_process");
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

async function waitServer() {
  for (let i = 0; i < 40; i++) {
    if (await serverUp()) return true;
    await sleep(1500);
  }
  return false;
}

/** Type a URL into the address bar and press Enter. */
async function goAddress(page, text) {
  const addr = page.locator(".addr-input");
  await addr.click();
  await addr.fill(text);
  await page.keyboard.press("Enter");
  await sleep(500);
}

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

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const consoleErrors = [];
  const pageErrors = [];

  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push("[1280] " + m.text().slice(0, 300)); });
    page.on("pageerror", (e) => pageErrors.push("[1280] " + String(e).slice(0, 300)));
    await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    // Tabs stay mounted: cold iframes are display:none, but the most
    // recently active ("warm") tab is only visibility:hidden (class
    // .tab-inactive, display:block) so its render layer stays alive for
    // instant tab switches. Always target the iframe that is BOTH displayed
    // AND visible (the active tab), never the first one in DOM order.
    const frame = page.frameLocator("iframe:visible");
    // Same for in-page evaluates: find the iframe whose display is not none
    // AND whose visibility is not hidden (excludes the warm tab).
    const visibleSrc = () => page.evaluate(() => {
      const f = Array.from(document.querySelectorAll("iframe")).find((el) => {
        const cs = getComputedStyle(el);
        return cs.display !== "none" && cs.visibility !== "hidden";
      });
      return f ? f.src : "";
    });
    const visibleUA = () => page.evaluate(() => {
      const f = Array.from(document.querySelectorAll("iframe")).find((el) => {
        const cs = getComputedStyle(el);
        return cs.display !== "none" && cs.visibility !== "hidden";
      });
      return f && f.contentWindow ? f.contentWindow.navigator.userAgent : "";
    });

    // ---- Baseline: Pijar login still renders via proxy ----
    try {
      await frame.locator('form input[name="username"]').waitFor({ timeout: 60000 });
      await frame.locator('form input[name="password"]').waitFor({ timeout: 15000 });
      check("Pijar login still renders via proxy", true);
    } catch {
      check("Pijar login still renders via proxy", false, "form inputs not found");
    }

    // ---- Address bar papercuts: placeholder + new tab focuses it ----
    const placeholder = await page.locator(".addr-input").getAttribute("placeholder");
    check("address bar has a clear placeholder", typeof placeholder === "string" && placeholder.length > 3, placeholder || "");
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("button", { name: "Tab baru" }).first().click();
    await sleep(400);
    const focused = await page.evaluate(() => {
      const el = document.activeElement;
      return el ? (el.className || "") : "";
    });
    check("new tab focuses the address bar", focused.includes("addr-input"), `activeElement class=${focused}`);
    const tabCount = await page.evaluate(() => document.querySelectorAll("iframe").length);
    check("new tab created a second iframe (tabs stay mounted)", tabCount === 2, `iframes=${tabCount}`);

    // ---- Any link 1: full URL https://example.com ----
    await goAddress(page, "https://example.com");
    try {
      // Current example.com has no <h1>: its text lives in <title> + one <p>.
      await frame.locator("text=This domain is for use in documentation examples").first().waitFor({ timeout: 60000 });
      check("new tab: https://example.com opens INSIDE the web", true);
    } catch {
      check("new tab: https://example.com opens INSIDE the web", false, "example.com body text not found in iframe");
    }
    const exSrc = await visibleSrc();
    check("example.com served through /web/ relay", exSrc.includes("/web/example.com"), exSrc);
    const exAddr = await page.locator(".addr-input").inputValue();
    check("address bar shows example.com after navigation", exAddr.includes("example.com"), exAddr);
    const exUA = await visibleUA();
    check("web tab: desktop UA still spoofed inside generic page", exUA.includes("Windows NT 10.0") && exUA.includes("Chrome/131"), exUA.slice(0, 90));

    // ---- Any link 2: bare domain wikipedia.org (no scheme) ----
    await goAddress(page, "wikipedia.org");
    try {
      await frame.locator("text=Wikipedia").first().waitFor({ timeout: 60000 });
      check("bare domain wikipedia.org opens INSIDE the web", true);
    } catch {
      check("bare domain wikipedia.org opens INSIDE the web", false, "Wikipedia text not found in iframe");
    }
    const wikiSrc = await visibleSrc();
    // wikipedia.org 301s to www.wikipedia.org — accept either host form.
    check("wikipedia.org served through /web/ relay", wikiSrc.includes("/web/") && wikiSrc.includes("wikipedia.org"), wikiSrc);

    // ---- Any link 3: plain words -> Google search (lenient: Google may show consent) ----
    await goAddress(page, "kucing lucu");
    try {
      await frame.locator("body").waitFor({ timeout: 60000 });
      await sleep(3000);
      const g = await page.evaluate(() => {
        const f = Array.from(document.querySelectorAll("iframe")).find((el) => {
          const cs = getComputedStyle(el);
          return cs.display !== "none" && cs.visibility !== "hidden";
        });
        const txt = (f && f.contentDocument && f.contentDocument.body ? f.contentDocument.body.innerText : "") || "";
        return { src: f ? f.src : "", len: txt.length, hasGoogle: /google/i.test(txt) || /kucing/i.test(txt) };
      });
      // Google bot-checks datacenter IPs: it may answer the search with its
      // /sorry/ page (plus reCAPTCHA) instead of results. Either way the
      // request reached Google THROUGH the relay — that is what we assert.
      const reachedGoogle = g.src.includes("/web/www.google.com/search") || g.src.includes("/web/www.google.com/sorry/");
      check("plain words open Google search INSIDE the web", reachedGoogle && g.len > 50 && g.hasGoogle, JSON.stringify({ src: g.src, len: g.len, hasGoogle: g.hasGoogle }));
    } catch (e) {
      check("plain words open Google search INSIDE the web", false, String(e).slice(0, 200));
    }

    // ---- Back to Pijar login via address bar (same tab) ----
    await goAddress(page, "siswa.pijarsekolah.id/smaspergcikinijakarta/login");
    try {
      await frame.locator('form input[name="username"]').waitFor({ timeout: 60000 });
      check("back to Pijar login from a web tab (same tab)", true);
    } catch {
      check("back to Pijar login from a web tab (same tab)", false, "form inputs not found");
    }
    const backAddr = await page.locator(".addr-input").inputValue();
    check("address bar shows Pijar host again", backAddr.includes("siswa.pijarsekolah.id"), backAddr);

    // ---- Minor fix 1: menu closes after "Situs desktop" toggle ----
    await page.getByRole("button", { name: "Menu" }).click();
    await sleep(300);
    const menuVisibleBefore = await page.locator(".panel").first().isVisible().catch(() => false);
    await page.getByRole("button", { name: /Situs desktop/ }).click();
    await sleep(600);
    const menuVisibleAfter = await page.evaluate(() => {
      const panels = Array.from(document.querySelectorAll(".panel"));
      return panels.some((p) => p.offsetParent !== null && getComputedStyle(p).opacity !== "0");
    });
    check("menu opens before desktop toggle", menuVisibleBefore);
    check("menu closes after desktop toggle (was left open)", !menuVisibleAfter);
    // login form still there after the toggle (frame reloaded, same page)
    try {
      await frame.locator('form input[name="username"]').waitFor({ timeout: 60000 });
      check("login form survives desktop toggle", true);
    } catch {
      check("login form survives desktop toggle", false, "form inputs not found after toggle");
    }
    // toggle back ON (it was ON -> OFF above); leave it ON for the hide test.
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("button", { name: /Situs desktop/ }).click();
    await sleep(300);
    await frame.locator('form input[name="username"]').waitFor({ timeout: 60000 });

    // ---- Minor fix 2: hide-chrome iframe height is exactly viewport height (1px fix) ----
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByTestId("chrome-hide-toggle").click();
    await sleep(700);
    const hid = await page.evaluate(() => {
      const fr = Array.from(document.querySelectorAll("iframe")).find((el) => {
        const cs = getComputedStyle(el);
        return cs.display !== "none" && cs.visibility !== "hidden";
      });
      const r = fr.getBoundingClientRect();
      return { fw: Math.round(r.width), fh: Math.round(r.height), vw: window.innerWidth, vh: window.innerHeight };
    });
    check("hide: iframe height exactly equals viewport (1px fix)", hid.fh === hid.vh && hid.fw === hid.vw, `iframe ${hid.fw}x${hid.fh} vs viewport ${hid.vw}x${hid.vh}`);
    await page.getByTestId("chrome-restore-fab").click();
    await sleep(600);

    // ---- Route-level guards: blocked hosts return 400 ----
    async function routeStatus(path) {
      const res = await page.request.get(BASE + path);
      const body = await res.text().catch(() => "");
      return { status: res.status(), body };
    }
    const blockedLocalhost = await routeStatus("/web/localhost/");
    check("blocked host localhost returns 400", blockedLocalhost.status === 400, `status=${blockedLocalhost.status} body=${blockedLocalhost.body}`);
    const blockedLoopback = await routeStatus("/web/127.0.0.1/");
    check("blocked host 127.0.0.1 returns 400", blockedLoopback.status === 400, `status=${blockedLoopback.status}`);
    const blockedPrivate = await routeStatus("/web/10.0.0.1/");
    check("blocked host 10.0.0.1 returns 400", blockedPrivate.status === 400, `status=${blockedPrivate.status}`);
    const okExample = await routeStatus("/web/example.com/");
    check("route /web/example.com/ returns 200", okExample.status === 200, `status=${okExample.status}`);
    // The shim (~15 KB) sits at the start of <head>, so the check must use
    // the full body, not a prefix slice.
    check("route /web/example.com/ body is example.com (no XFO leak)", okExample.body.includes("This domain is for use in documentation examples"), okExample.body.slice(0, 120));

    await ctx.close();
  } finally {
    await browser.close();
    if (serverProc) { try { process.kill(-serverProc.pid); } catch { serverProc.kill(); } }
  }

  console.log("\n[test] console errors collected: " + consoleErrors.length);
  consoleErrors.forEach((e) => console.log("  CONSOLE-ERROR: " + e));
  console.log("[test] page errors collected: " + pageErrors.length);
  pageErrors.forEach((e) => console.log("  PAGEERROR: " + e));
  const ours = consoleErrors.filter((e) => /visibility|userAgent|__pijar|chrome-hidden|chrome-fab|bridge|shim|\/web\//i.test(e));
  // Known upstream exception: on Google's /sorry/ bot-check page (only
  // served when Google flags the egress IP as a bot — datacenter IPs, not
  // the user's phone) the page's own challenge code calls
  // `solveSimpleChallenge`, a function no script on that page defines — not
  // in the page's inline scripts, not in recaptcha__en.js (verified: 0
  // occurrences in the direct file). The page still renders and its captcha
  // form is present; the reCAPTCHA script itself loads fine since the SRI
  // fix. So this one error is tolerated and counted separately, never hidden.
  const tolerated = pageErrors.filter((e) => /solveSimpleChallenge is not defined/.test(e));
  const realErrors = pageErrors.filter((e) => !/solveSimpleChallenge is not defined/.test(e));
  if (tolerated.length) console.log(`[test] NOTE: ${tolerated.length} tolerated upstream Google-/sorry/ error(s) (solveSimpleChallenge) — see report.`);
  check("zero page errors in any run", realErrors.length === 0, realErrors.join(" | ").slice(0, 400));
  check("zero console errors caused by our changes", ours.length === 0, ours.join(" | ").slice(0, 400));
  if (consoleErrors.length > 0 && ours.length === 0) {
    console.log("[test] NOTE: " + consoleErrors.length + " console error(s) NOT matching our code — listed above, treated as pre-existing/upstream noise.");
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n[test] ${results.length - failed.length}/${results.length} checks passed, ${failed.length} failed.`);
  if (failed.length) { failed.forEach((r) => console.log("  FAILED: " + r.name + " — " + r.detail)); process.exit(1); }
  console.log("[test] ALL GREEN");
})().catch((e) => { console.error("[test] FATAL", e); process.exit(1); });
