/**
 * Playwright gate for: anti-detect hardening (exam delivery + routing +
 * shim hardening).
 *
 * Runs against a local production server (`npm start`, http://localhost:3000).
 * If the server is not up, the script starts it itself and stops it at the end.
 * No real credentials are used anywhere: the login form is only checked for
 * presence and typed into, never submitted; exam URLs use fake tokens, so the
 * exam SPA only ever boots its shell (proving delivery), never a real exam.
 *
 * Playwright is NOT a repo dependency (package.json untouched): it is loaded
 * from an existing playwright-core install on this VM (another workspace's
 * node_modules, or PLAYWRIGHT_CORE_PATH, or a scratch install in /tmp/pw).
 *
 * Probes run IN-REALM (frame.evaluate inside the iframe, page.evaluate on a
 * directly loaded page): probing from the outer page would register listeners
 * through the outer realm and measure the known realm-bypass weakness, not
 * the shim. The shim is the first script in the served HTML, so an in-realm
 * probe measures exactly what the Pijar bundle itself would see.
 *
 * Usage: node scripts/test-anti-detect.cjs [--base http://localhost:3000]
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

async function waitServer() {
  for (let i = 0; i < 40; i++) {
    if (await serverUp()) return true;
    await sleep(1500);
  }
  return false;
}

/** Raw GET against the local server, following redirects (Next.js 308s a
 *  trailing-slash relay root to the slash-less path). Returns { status, body }. */
function rawGet(path, hops = 0) {
  return new Promise((resolve, reject) => {
    http.get(BASE + path, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hops < 5) {
        res.resume();
        const loc = res.headers.location;
        const next = loc.startsWith("http") ? loc.slice(BASE.length) : loc;
        rawGet(next, hops + 1).then(resolve, reject);
        return;
      }
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf-8"), headers: res.headers }));
    }).on("error", reject);
  });
}

async function waitIframeUrl(page, substr, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const href = await page.evaluate(() => {
      const f = document.querySelector("iframe");
      try { return f ? f.contentWindow.location.href : ""; } catch { return "cross-origin"; }
    }).catch(() => "");
    if (href.includes(substr)) return href;
    if (href === "cross-origin") return href;
    await sleep(400);
  }
  return await page.evaluate(() => {
    const f = document.querySelector("iframe");
    try { return f ? f.contentWindow.location.href : ""; } catch { return "cross-origin"; }
  }).catch(() => "");
}

/** Synthetic-dispatch probe battery. MUST run in the target page's own realm
 *  (frame.evaluate / page.evaluate): it registers listeners and property
 *  handlers exactly as the Pijar bundle would, then dispatches the events
 *  and counts what fired. Every "blocked" counter must be 0; keydown must
 *  be 1 (deliberately unblocked) and element input focus must be 1. */
async function runProbe(frameOrPage, withInput) {
  return await frameOrPage.evaluate((withInputFlag) => {
    const w = window, d = document;
    const c = { winOnBlur: 0, winOnFocus: 0, winOnPagehide: 0, winOnBeforeUnload: 0,
      docFocus: 0, docBlur: 0, docFocusIn: 0, docFocusOut: 0,
      pagehideWin: 0, pagehideDoc: 0, beforeUnload: 0, unload: 0,
      docCut: 0, docCopy: 0, docPaste: 0, keydownDoc: 0, visChange: 0,
      winFocus: 0, winBlur: 0, inputFocus: 0, propNull: false };
    w.onblur = () => { c.winOnBlur++; };
    w.onfocus = () => { c.winOnFocus++; };
    w.onpagehide = () => { c.winOnPagehide++; };
    w.onbeforeunload = () => { c.winOnBeforeUnload++; };
    c.propNull = (w.onblur === null && w.onfocus === null && w.onpagehide === null && w.onbeforeunload === null);
    d.addEventListener("focus", () => { c.docFocus++; });
    d.addEventListener("blur", () => { c.docBlur++; });
    d.addEventListener("focusin", () => { c.docFocusIn++; });
    d.addEventListener("focusout", () => { c.docFocusOut++; });
    w.addEventListener("pagehide", () => { c.pagehideWin++; });
    d.addEventListener("pagehide", () => { c.pagehideDoc++; });
    w.addEventListener("beforeunload", () => { c.beforeUnload++; });
    w.addEventListener("unload", () => { c.unload++; });
    d.addEventListener("cut", () => { c.docCut++; });
    d.addEventListener("copy", () => { c.docCopy++; });
    d.addEventListener("paste", () => { c.docPaste++; });
    d.addEventListener("keydown", () => { c.keydownDoc++; });
    d.addEventListener("visibilitychange", () => { c.visChange++; });
    w.addEventListener("focus", () => { c.winFocus++; });
    w.addEventListener("blur", () => { c.winBlur++; });
    const input = withInputFlag ? d.querySelector('input[name="username"]') : null;
    if (input) input.addEventListener("focus", () => { c.inputFocus++; });
    w.dispatchEvent(new Event("blur"));
    w.dispatchEvent(new Event("focus"));
    d.dispatchEvent(new Event("focus"));
    d.dispatchEvent(new Event("blur"));
    d.dispatchEvent(new FocusEvent("focusin"));
    d.dispatchEvent(new FocusEvent("focusout"));
    w.dispatchEvent(new Event("pagehide"));
    d.dispatchEvent(new Event("pagehide"));
    w.dispatchEvent(new Event("beforeunload"));
    w.dispatchEvent(new Event("unload"));
    d.dispatchEvent(new Event("cut"));
    d.dispatchEvent(new Event("copy"));
    d.dispatchEvent(new Event("paste"));
    d.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    d.dispatchEvent(new Event("visibilitychange"));
    if (input) input.focus();
    return c;
  }, withInput);
}

function probeSummary(probe) {
  const blocked = probe.winOnBlur + probe.winOnFocus + probe.winOnPagehide + probe.winOnBeforeUnload
    + probe.docFocus + probe.docBlur + probe.docFocusIn + probe.docFocusOut
    + probe.pagehideWin + probe.pagehideDoc + probe.beforeUnload + probe.unload
    + probe.docCut + probe.docCopy + probe.docPaste + probe.visChange + probe.winFocus + probe.winBlur;
  return { blocked, probe };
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
    // ================= A. Exam delivery through the relay (raw HTTP) =================
    console.log("\n[test] A. exam shell delivery via /pijar-api/exam/");
    const shell = await rawGet("/pijar-api/exam/");
    check("exam shell via relay returns 200", shell.status === 200, `status=${shell.status}`);
    // R2/R3 (FASE 2, 1 Des 2026): shim is an external minified file, not inline.
    // The shell must carry <script src="/shim.js?v=<hash>">, and the served
    // /shim.js must contain the string tripwire markers (identifiers are mangled).
    const shimSrc = (shell.body.match(/<script src="(\/shim\.js\?v=[0-9a-f]+)"><\/script>/) || [])[1];
    let shimDetail = shimSrc || "no shim src tag";
    let shimOk = false;
    if (shimSrc) {
      const shimJs = await rawGet(shimSrc);
      const markers = ["visibilitychange", "fullscreenchange", "gesturestart", "wakeLock", "pointerLock", "popstate", "pijar-nav", "__pijar_desktop", "siswa.pijarsekolah.id", "beforeprint", "selectstart"];
      const missing = markers.filter((m) => !shimJs.body.includes(m));
      shimOk = shimJs.status === 200 && missing.length === 0;
      shimDetail = `${shimSrc} status=${shimJs.status} bytes=${shimJs.body.length} missing=${missing.join(",") || "none"}`;
    }
    check("exam shell carries the bridge shim (external /shim.js + markers)", shimOk, shimDetail);
    const shimAt = shell.body.indexOf("<script");
    const shimSnippet = shimAt === -1 ? "" : shell.body.slice(shimAt, shimAt + 80);
    check("shim is the FIRST <script> in the served HTML", /^<script src="\/shim\.js\?v=[0-9a-f]+"><\/script>/.test(shimSnippet), shimAt === -1 ? "no script tag" : shimSnippet);
    check("exam <base href> rewritten to relay", shell.body.includes('<base href="/pijar-api/exam/"'), (shell.body.match(/<base[^>]*>/i) || ["none"])[0]);
    const mainJs = (shell.body.match(/src="([^"]*main\.[^"]*\.js)"/) || [])[1];
    const mainCss = (shell.body.match(/href="([^"]*main\.[^"]*\.css)"/) || [])[1];
    check("exam bundle src rewritten to relay", !!mainJs && mainJs.startsWith("/pijar-api/exam/"), mainJs || "not found");
    check("exam css href rewritten to relay", !!mainCss && mainCss.startsWith("/pijar-api/exam/"), mainCss || "not found");
    if (mainJs) {
      const js = await rawGet(mainJs);
      check("exam bundle loads 200 via relay", js.status === 200, `status=${js.status} bytes=${js.body.length}`);
    }
    if (mainCss) {
      const css = await rawGet(mainCss);
      check("exam css loads 200 via relay", css.status === 200, `status=${css.status} bytes=${css.body.length}`);
      check("exam css font url() rewritten to relay", css.body.includes("url(/pijar-api/exam/"), "no rewritten font url found");
      const bareFont = css.body.match(/url\(\s*["']?\/(?!pijar-api\/)/);
      check("exam css has no bare root-relative url() left", !bareFont, bareFont ? bareFont[0] : "");
    }
    const fav = await rawGet("/pijar-api/exam/favicon.ico");
    check("exam favicon loads 200 via relay", fav.status === 200, `status=${fav.status}`);

    // Portal must be untouched by the root-relative rewrite (middleware maps
    // the proxy root to the portal, as before).
    const portal = await rawGet("/pijar/portal/smaspergcikinijakarta/login");
    check("portal login via relay still 200", portal.status === 200, `status=${portal.status}`);
    check("portal <base href> left as / (middleware handles it)", portal.body.includes("<base href=/>") || portal.body.includes('<base href="/">'), (portal.body.match(/<base[^>]*>/i) || ["none"])[0]);
    check("portal bundle src left root-relative", portal.body.includes('src=/main.1.23.3.js') || portal.body.includes('src="/main.1.23.3.js"'), "portal src rewritten unexpectedly");
    const portalJs = await rawGet("/main.1.23.3.js");
    check("portal bundle still loads 200 at proxy root", portalJs.status === 200, `status=${portalJs.status}`);

    // ================= B. Exam shell boots in a real browser =================
    console.log("\n[test] B. exam SPA boot + shim signals (direct relay load)");
    const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const pageB = await ctxB.newPage();
    pageB.on("console", (m) => { if (m.type() === "error") consoleErrors.push("[exam] " + m.text().slice(0, 300)); });
    pageB.on("pageerror", (e) => pageErrors.push("[exam] " + String(e).slice(0, 300)));
    const examReqs = [];
    pageB.on("request", (req) => { examReqs.push(req.url()); });
    await pageB.goto(BASE + "/pijar-api/exam/?__pijar_desktop=1", { waitUntil: "domcontentloaded", timeout: 60000 });
    try {
      await pageB.locator("#app").waitFor({ timeout: 30000 });
      await pageB.waitForFunction(() => document.querySelector("#app") && document.querySelector("#app").children.length > 0, { timeout: 30000 });
      check("exam SPA boots via relay (#app fills)", true);
    } catch {
      const appHtml = await pageB.evaluate(() => { const a = document.querySelector("#app"); return a ? a.innerHTML.slice(0, 200) : "no #app"; });
      check("exam SPA boots via relay (#app fills)", false, `#app=${appHtml}`);
    }
    const examBundleReq = examReqs.find((u) => /main\..*\.js/.test(u));
    check("exam bundle requested through relay, not proxy root", !!examBundleReq && examBundleReq.includes("/pijar-api/exam/"), examBundleReq || examReqs.join(" | ").slice(0, 300));
    const examCssReq = examReqs.find((u) => /main\..*\.css/.test(u));
    check("exam css requested through relay", !!examCssReq && examCssReq.includes("/pijar-api/exam/"), examCssReq || "none");
    // In-realm probe on the exam page: proves the shim is actually running
    // there (headless defaults alone would also read visible/1280, so the
    // values below are only meaningful together with the probe counters).
    const probeB = await runProbe(pageB, false);
    const sumB = probeSummary(probeB);
    check("exam page: all leak signals blocked in-realm (sum 0)", sumB.blocked === 0, JSON.stringify(probeB));
    check("exam page: window.on* property handlers read back null", probeB.propNull === true, `propNull=${probeB.propNull}`);
    check("exam page: document keydown deliberately NOT blocked", probeB.keydownDoc === 1, `keydownDoc=${probeB.keydownDoc}`);
    const visB = await pageB.evaluate(() => ({
      vs: document.visibilityState, hidden: document.hidden, focus: document.hasFocus(),
      availW: window.screen.availWidth, innerW: window.innerWidth,
      availH: window.screen.availHeight, innerH: window.innerHeight,
      outerW: window.outerWidth, outerH: window.outerHeight,
    }));
    check("exam page: visibilityState spoofed visible", visB.vs === "visible", JSON.stringify(visB));
    check("exam page: hidden spoofed false", visB.hidden === false);
    check("exam page: hasFocus() spoofed true", visB.focus === true);
    check("exam page: screen.availWidth spoofed to innerWidth", visB.availW === visB.innerW, `availW=${visB.availW} innerW=${visB.innerW}`);
    check("exam page: screen.availHeight spoofed to innerHeight", visB.availH === visB.innerH, `availH=${visB.availH} innerH=${visB.innerH}`);
    check("exam page: outerWidth/outerHeight spoofed to inner size", visB.outerW === visB.innerW && visB.outerH === visB.innerH, `outer=${visB.outerW}x${visB.outerH} inner=${visB.innerW}x${visB.innerH}`);
    // Root-relative fetch/XHR from the exam page must hit the relay, not the portal.
    await pageB.evaluate(async () => {
      try { await window.fetch("/cbt/__probe123"); } catch (e) { /* 404 upstream is fine */ }
      try {
        const xhr = new XMLHttpRequest();
        xhr.open("GET", "/cbt/__probe456");
        xhr.send();
      } catch (e) { /* ignore */ }
    });
    await sleep(2000);
    const probeFetchReq = examReqs.find((u) => u.includes("/cbt/__probe123"));
    check("root-relative fetch from exam page hits relay", !!probeFetchReq && probeFetchReq.includes("/pijar-api/exam/cbt/__probe123"), probeFetchReq || examReqs.filter((u) => u.includes("__probe")).join(" | ") || "no probe request seen");
    const probeXhrReq = examReqs.find((u) => u.includes("/cbt/__probe456"));
    check("root-relative XHR from exam page hits relay", !!probeXhrReq && probeXhrReq.includes("/pijar-api/exam/cbt/__probe456"), probeXhrReq || "no probe request seen");
    await ctxB.close();

    // ================= C. Portal iframe: probe battery + routing =================
    console.log("\n[test] C. portal iframe: hardened shim + exam routing");
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push("[portal] " + m.text().slice(0, 300)); });
    page.on("pageerror", (e) => pageErrors.push("[portal] " + String(e).slice(0, 300)));
    const docReqs = [];
    page.on("request", (req) => { if (req.resourceType() === "document") docReqs.push(req.url()); });
    await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    const frame = page.frameLocator("iframe").first();
    await frame.locator('form input[name="username"]').waitFor({ timeout: 60000 });
    // The shim rewrites the iframe URL to the virtual path, so find the
    // frame by the school slug, not by /pijar/portal/.
    const portalFrame = page.frames().find((f) => f.url().includes("smaspergcikinijakarta"));
    check("portal iframe found (virtual path)", !!portalFrame, page.frames().map((f) => f.url()).join(" | "));
    if (!portalFrame) throw new Error("portal iframe not found");

    // Probe battery inside the portal iframe (in-realm).
    const probe = await runProbe(portalFrame, true);
    const sumC = probeSummary(probe);
    check("all previously-leaking signals now blocked (sum 0)", sumC.blocked === 0, JSON.stringify(probe));
    check("window.on* property handlers read back null (assignment swallowed)", probe.propNull === true, `propNull=${probe.propNull}`);
    check("element input focus still works", probe.inputFocus === 1, `inputFocus=${probe.inputFocus}`);
    check("document keydown deliberately NOT blocked (SPA keyboard intact)", probe.keydownDoc === 1, `keydownDoc=${probe.keydownDoc}`);

    // Typing still works (no submit).
    await frame.locator('input[name="username"]').fill("ujianti");
    const typed = await frame.locator('input[name="username"]').inputValue();
    check("login username input accepts typing", typed === "ujianti", `value=${typed}`);

    // (ii) Click on a raw exam <a href> inside the iframe -> relay.
    docReqs.length = 0;
    await portalFrame.evaluate(() => {
      const a = document.createElement("a");
      a.id = "examlink";
      a.href = "https://exam.pijarsekolah.id/cbt/abc123?token=tok1&link=https://siswa.pijarsekolah.id";
      a.textContent = "Mulai Asesmen";
      document.body.appendChild(a);
    });
    await frame.locator("#examlink").click();
    const afterClick = await waitIframeUrl(page, "/pijar-api/exam/cbt/abc123");
    check("click on raw exam link navigates iframe to relay", afterClick.includes("/pijar-api/exam/cbt/abc123"), `url=${afterClick}`);
    check("click did NOT navigate to the raw exam origin", !afterClick.includes("exam.pijarsekolah.id"), `url=${afterClick}`);
    const clickDocReq = docReqs.find((u) => u.includes("/pijar-api/exam/cbt/abc123"));
    check("click issued a relay document request", !!clickDocReq, clickDocReq || docReqs.join(" | ").slice(0, 300));
    await sleep(3000);
    const appAfterClick = await page.evaluate(() => {
      const f = document.querySelector("iframe");
      try {
        const app = f.contentDocument.querySelector("#app");
        return app ? app.children.length : -1;
      } catch { return -99; } // cross-origin: routing failed
    });
    check("exam shell boots after routed click (#app fills)", appAfterClick > 0, `#app children=${appAfterClick}`);

    // (iii) window.open to exam with a real user gesture -> popup loads via relay.
    const examFrame = page.frames().find((f) => f.url().includes("/pijar-api/exam/"));
    check("iframe is on the exam relay after click", !!examFrame, page.frames().map((f) => f.url()).join(" | "));
    if (examFrame) {
      await examFrame.evaluate(() => {
        const b = document.createElement("button");
        b.id = "wopen";
        b.textContent = "open";
        // Fixed at the viewport corner so Playwright's click needs no
        // scrolling (the exam page's own layout may not scroll).
        b.style.cssText = "position:fixed;top:0;left:0;z-index:99999;width:120px;height:40px;";
        b.addEventListener("click", () => { window.open("https://exam.pijarsekolah.id/cbt/def456?token=tok2", "_blank"); });
        document.body.appendChild(b);
      });
      const popupPromise = ctx.waitForEvent("page", { timeout: 15000 }).catch(() => null);
      await frame.locator("#wopen").click();
      const popup = await popupPromise;
      if (popup) {
        await popup.waitForLoadState("domcontentloaded", { timeout: 30000 }).catch(() => {});
        check("window.open(exam) popup loads via relay", popup.url().includes("/pijar-api/exam/cbt/def456"), `popup url=${popup.url()}`);
        await popup.close().catch(() => {});
      } else {
        check("window.open(exam) popup loads via relay", false, "no popup opened (browser blocked it despite gesture)");
      }
      // window.open _self mapping (deterministic even if popups are blocked).
      await examFrame.evaluate(() => {
        window.open("https://exam.pijarsekolah.id/cbt/ghi789?token=tok3", "_self");
      });
      const afterOpenSelf = await waitIframeUrl(page, "/pijar-api/exam/cbt/ghi789");
      check("window.open(exam, _self) navigates iframe to relay", afterOpenSelf.includes("/pijar-api/exam/cbt/ghi789"), `url=${afterOpenSelf}`);

      // location.assign / location.href setter -> relay (via Navigation API).
      const examFrame2 = page.frames().find((f) => f.url().includes("/pijar-api/exam/"));
      check("iframe frame still reachable for location.assign test", !!examFrame2, page.frames().map((f) => f.url()).join(" | "));
      if (examFrame2) {
        await examFrame2.evaluate(() => {
          window.location.assign("https://exam.pijarsekolah.id/cbt/jkl012?token=tok4");
        });
      }
      const afterAssign = await waitIframeUrl(page, "/pijar-api/exam/cbt/jkl012");
      check("location.assign(exam) navigates iframe to relay", afterAssign.includes("/pijar-api/exam/cbt/jkl012"), `url=${afterAssign}`);
      const examFrame3 = page.frames().find((f) => f.url().includes("/pijar-api/exam/"));
      check("iframe frame still reachable for location.href test", !!examFrame3, page.frames().map((f) => f.url()).join(" | "));
      if (examFrame3) {
        await examFrame3.evaluate(() => {
          window.location.href = "https://exam.pijarsekolah.id/cbt/mno345?token=tok5";
        });
      }
      const afterHref = await waitIframeUrl(page, "/pijar-api/exam/cbt/mno345");
      check("location.href = exam navigates iframe to relay", afterHref.includes("/pijar-api/exam/cbt/mno345"), `url=${afterHref}`);
    }

    // Address bar: typing an exam host opens a relay tab (and the pill shows the real host).
    const addr = page.locator(".addr-input");
    await addr.click();
    await addr.fill("exam.pijarsekolah.id/cbt/addr1?token=tok6");
    await page.keyboard.press("Enter");
    const afterAddr = await waitIframeUrl(page, "/pijar-api/exam/cbt/addr1");
    check("address bar exam host opens relay tab", afterAddr.includes("/pijar-api/exam/cbt/addr1"), `url=${afterAddr}`);
    const pill = await addr.inputValue();
    check("address pill shows real exam host for relay tab", pill.startsWith("exam.pijarsekolah.id/cbt/addr1"), `pill=${pill}`);
    // Tab reload keeps the relay (iframeSrc must not prepend /pijar/portal).
    await page.getByRole("button", { name: "Muat ulang" }).click();
    const afterReload = await waitIframeUrl(page, "/pijar-api/exam/cbt/addr1");
    check("reload on exam tab keeps relay path", afterReload.includes("/pijar-api/exam/cbt/addr1"), `url=${afterReload}`);
    await ctx.close();
  } finally {
    await browser.close();
    if (serverProc) { try { process.kill(-serverProc.pid); } catch { serverProc.kill(); } }
  }

  // ================= Console / page errors =================
  console.log("\n[test] console errors collected: " + consoleErrors.length);
  consoleErrors.forEach((e) => console.log("  CONSOLE-ERROR: " + e));
  console.log("[test] page errors collected: " + pageErrors.length);
  pageErrors.forEach((e) => console.log("  PAGEERROR: " + e));
  // Strip the "[exam] "/"[portal] " tag this script prepends before matching:
  // the tag alone must not make an unrelated error "ours".
  const ours = consoleErrors.filter((e) => {
    const msg = e.replace(/^\[(exam|portal)\] /, "");
    return /visibility|userAgent|__pijar|chrome-hidden|chrome-fab|bridge|shim|relay|RangeError|Maximum call stack/i.test(msg);
  });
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
