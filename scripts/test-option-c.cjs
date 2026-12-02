/**
 * Playwright gate for: option (c) — hold the REAL requestFullscreen on EXAM
 * pages only (lib/bridge-shim.ts).
 *
 * The hole it closes (live test 1 Des 2026, desktop mode 360 px): the strict
 * site calls document.documentElement.requestFullscreen() at exam start, so
 * the browser really enters fullscreen; leaving the tab exits fullscreen,
 * innerHeight jumps 2670 -> 800, and the site's 1 s resize poll (>25% AND
 * >80 px change, 2 consecutive ticks = strike) records 3/3 strikes and
 * blocks the exam at t+17.3 s. With option (c) the shim holds the native
 * call on exam pages only — the browser never really enters fullscreen on
 * an exam page, innerHeight never jumps, the poll sees a stable size —
 * while the exam page still believes it is fullscreen via the spoofed
 * fullscreenElement. Generic (non-exam) sites keep real fullscreen.
 *
 * v3 (1 Des 2026, SCAN-ASESMEN-KETAT-V4.md §5): the strict site's
 * startExam() is now a fullscreen-first GATE with a fallback button
 * (#btn-mulai-tanpa-fs) — the hold still makes the gate pass, and A1
 * now asserts the exam started via the gate (not the fallback).
 * The isolation / PIN / report path (G1–G8) is covered in
 * test-fake-all-detect.cjs §I, not here.
 *
 * Runs end-to-end through the staging relay on --base (default
 * http://localhost:3210, same as test-fake-all-detect.cjs). If no server
 * answers there, it starts one itself (`npm start -- -p <port>`, same as
 * test-desktop-scale.cjs) and stops it at the end, so the suite runs
 * standalone: node scripts/test-option-c.cjs
 *
 * No real credentials anywhere. The strict site is a public demo exam; the
 * Pijar login form is only checked for presence, never filled or submitted;
 * the Pijar exam shell is only loaded, never logged into.
 *
 * Sections:
 *  A. desktop 360 px: strict site, start exam, leave tab ~8 s, return,
 *     soak to >=25 s after exam start — 0 strikes, NOT blocked (the old
 *     failure blocked at t+17.3 s, so a 25 s window would have caught it);
 *     A1 also asserts the v3 fs gate (not the fallback) was the start path
 *  B. generic site keeps REAL fullscreen: example.com via the relay, an
 *     injected button calls requestFullscreen — the OUTER page's
 *     document.fullscreenElement must become the iframe (the one signal
 *     the in-iframe spoof cannot fake), and the inner viewport must grow
 *     to screen height; exiting restores null
 *  C. regression 1280 px: strict site, leave tab ~6 s + return — 0 strikes
 *  D. Pijar login still renders: login URL answers 200 + form present
 *  E. Pijar exam shell via /pijar-api/exam: document 200 + at least one
 *     exam JS bundle 200, loaded in-browser through the relay
 *
 * Prerequisite the suite asserts explicitly (B0): the parent iframe must
 * carry allowFullScreen (or allow="fullscreen"). Without it the browser
 * rejects ANY requestFullscreen from inside an iframe — real fullscreen
 * on generic pages is impossible and B2/B3 cannot pass. That attribute
 * lives in app/page.tsx, outside this suite's scope; if B0 fails, the
 * option-(c) tree is incomplete, not the test.
 * Rationale update (v3): for EXAM pages the hold means the native call
 * is never made, so allowFullScreen no longer decides anything there —
 * B0 stays a prerequisite only for §B's generic pages, where
 * fullscreen is real.
 *
 * NOT covered here (stated honestly, not skipped silently):
 *  - full 150 s idle to the resize/idle strike boundary: the 25 s soak in
 *    A proves the fullscreen-transition jump is gone (the poll's 2-tick
 *    strike needs a >25% AND >80 px change, which no longer happens);
 *    the idle behaviour is already covered by section F of
 *    test-fake-all-detect.cjs.
 *  - touch long-press / real touch device: laptop-only suite.
 *  - real Pijar account login / physical phone: not testable from here.
 *  - the v3 isolation / PIN / report checks (G2–G8) live in
 *    test-fake-all-detect.cjs §I; this suite asserts the G1-equivalent
 *    gate proof in A1 only.
 *
 * Usage: node scripts/test-option-c.cjs [--base http://localhost:3210]
 */
const { spawn, execSync } = require("child_process");
const http = require("http");

const BASE = (process.argv.find((a) => a.startsWith("--base=")) || "--base=http://localhost:3210").slice(7);
const STRICT_URL = "https://asesmen-super-ketat.vercel.app/";
const GENERIC_URL = "https://example.com/";
const EXAM_HOST_URL = "https://exam.pijarsekolah.id/";
const REPO = __dirname + "/..";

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

function httpGetStatus(url) {
  return new Promise((resolve) => {
    http.get(url, (res) => { res.resume(); resolve(res.statusCode); }).on("error", () => resolve(0));
  });
}

async function waitFor(fn, timeoutMs, label) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeoutMs) {
    try {
      last = await fn();
      if (last) return last;
    } catch { /* retry */ }
    await sleep(250);
  }
  throw new Error(`timeout waiting for: ${label} (last=${JSON.stringify(last)})`);
}

/** Type a URL into the address bar and press Enter. */
async function goAddress(page, text) {
  const addr = page.locator(".addr-input");
  await addr.click();
  await addr.fill(text);
  await page.keyboard.press("Enter");
  await sleep(500);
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
  return "";
}

/** STALE since option (c): the strict-site iframe NO LONGER enters real
 *  fullscreen when the exam starts — on exam pages the shim holds the
 *  native requestFullscreen (resolved promise, spoofed fullscreenElement)
 *  so the browser never really enters fullscreen and there is nothing to
 *  exit. Kept as a no-op safety net for the pre-(c) tree / generic pages;
 *  the site cannot observe the exit either way (fullscreenElement is
 *  spoofed for it). */
async function exitParentFullscreen(page) {
  await page.evaluate(() => {
    try { if (document.fullscreenElement) return document.exitFullscreen().catch(() => {}); } catch {}
  }).catch(() => {});
  await sleep(400);
}

function strictFrame(page) {
  return page.frames().find((f) => f.url().includes("asesmen-super-ketat"));
}

/** Read the exam's own state from inside its realm. */
async function examState(frame) {
  if (!frame) return { gone: true };
  return await frame.evaluate(() => {
    const t = (id) => { const el = document.getElementById(id); return el ? el.textContent.trim() : null; };
    // Visibility that also sees through hidden ANCESTORS: #err-fs and
    // #btn-mulai-tanpa-fs live inside #screen-start, which is hidden once
    // the exam runs — a class check on the element alone would wrongly
    // report them visible. (For the top-level screens this agrees with
    // the old class-only check: the site hides them with .hidden.)
    const vis = (id) => {
      const el = document.getElementById(id);
      if (!el) return null;
      if (el.classList.contains("hidden")) return false;
      let n = el;
      while (n) {
        const cs = getComputedStyle(n);
        if (cs.display === "none" || cs.visibility === "hidden") return false;
        n = n.parentElement;
      }
      return true;
    };
    const viol = Array.from(document.querySelectorAll("#r-viol-list li")).map((li) => li.textContent.trim());
    return {
      gone: false,
      pill: t("strike-pill"),
      examVisible: vis("screen-exam"),
      resultVisible: vis("screen-result"),
      lockedVisible: vis("screen-locked"),
      fsErrVisible: vis("err-fs"),
      fsFallbackVisible: vis("btn-mulai-tanpa-fs"),
      qcount: t("q-count"),
      timer: t("timer-text"),
      sizeChip: t("dc-size"),
      idleChip: t("dc-idle"),
      fsChip: t("dc-fs"),
      tabChip: t("dc-tab"),
      focusChip: t("dc-focus"),
      devtoolsChip: t("dc-devtools"),
      blockedBanner: vis("r-blocked"),
      violList: viol,
      innerW: window.innerWidth,
      innerH: window.innerHeight,
      toast: t("toast"),
      flashVisible: (() => { const f = document.getElementById("block-flash"); return f ? getComputedStyle(f).visibility !== "hidden" && f.classList.contains("show") : false; })(),
    };
  }).catch(() => ({ gone: true }));
}

function pillCount(state) {
  if (!state || state.gone || !state.pill) return -1;
  const m = state.pill.match(/(\d+)\s*\/\s*3/);
  return m ? parseInt(m[1], 10) : -1;
}

function examRunning(state) {
  return !!state && !state.gone && state.examVisible === true && state.resultVisible === false;
}

/**
 * Navigate to the strict site via the address bar and start a fresh exam
 * (name "Tes"). Returns { frame, state, startedAt, fsSkipped } with the
 * exam running, or { frame: null, state: null, startedAt: 0,
 * fsSkipped: false } on failure. startedAt is the timestamp (ms) when the
 * exam was first observed running, so soak windows can be measured from
 * exam start, not from page load. fsSkipped=true means the exam only
 * started via the v3 fallback button (#btn-mulai-tanpa-fs), not via the
 * fs gate.
 */
async function startExam(page, tag) {
  await exitParentFullscreen(page);
  let loaded = false;
  for (let attempt = 1; attempt <= 5 && !loaded; attempt++) {
    await goAddress(page, STRICT_URL);
    // First relay fetch to this origin can take ~25 s (egress proxy CONNECT
    // + Vercel edge); later loads reuse the warm pool and are fast.
    const href = await waitIframeUrl(page, "asesmen-super-ketat", 45000);
    if (href) { loaded = true; break; }
    console.log(`  [${tag}] address-bar attempt ${attempt} did not land, retrying...`);
  }
  if (!loaded) return { frame: null, state: null, startedAt: 0, fsSkipped: false, detail: "strict site never loaded via address bar" };
  const frame = page.frameLocator("iframe:visible");
  try {
    await frame.locator("#input-nama").waitFor({ timeout: 60000 });
  } catch {
    return { frame: null, state: null, startedAt: 0, fsSkipped: false, detail: "start screen #input-nama never appeared" };
  }
  await frame.locator("#input-nama").fill("Tes");
  await frame.locator("#btn-mulai").click();
  const sf = strictFrame(page);
  // Wait for the exam screen + a ticking timer. v3 gate (N4): if the
  // fullscreen gate fails, the site shows #err-fs + #btn-mulai-tanpa-fs
  // instead of starting. Take the fallback when it appears (it is logged
  // in the site's supervisor trail) and keep waiting — but record it, so
  // checks can tell "started via gate" from "started via fallback".
  let st = null;
  let startedAt = 0;
  let fsSkipped = false;
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    st = await examState(sf);
    if (examRunning(st)) { startedAt = Date.now(); break; }
    if (!fsSkipped && st.fsFallbackVisible === true) {
      await frame.locator("#btn-mulai-tanpa-fs").click().catch(() => {});
      fsSkipped = true;
      console.log(`  [${tag}] fs gate failed — started via fallback button (#btn-mulai-tanpa-fs), fsSkipped=true`);
    }
  }
  if (!examRunning(st)) return { frame: sf, state: st, startedAt: 0, fsSkipped, detail: `exam did not start (pill=${st && st.pill}, resultVisible=${st && st.resultVisible}, fsSkipped=${fsSkipped}, fsErrVisible=${st && st.fsErrVisible}, fsFallbackVisible=${st && st.fsFallbackVisible})` };
  // Let the iframe height settle (the resize-poll baseline hazard) and the
  // timer tick once, then snapshot the settled size.
  await sleep(3000);
  st = await examState(sf);
  return { frame: sf, state: st, startedAt, fsSkipped, detail: "" };
}

(async () => {
  let server = null;
  const port = new URL(BASE).port || "3210";
  if ((await httpGetStatus(BASE + "/")) !== 200) {
    console.log(`[test] no server at ${BASE} — starting staging server on :${port} ...`);
    server = spawn("npm", ["start", "--", "-p", port], { cwd: REPO, stdio: "ignore" });
    try {
      await waitFor(async () => (await httpGetStatus(BASE + "/")) === 200, 90000, "staging server up");
    } catch (e) {
      console.log(`[test] FAIL staging server did not come up at ${BASE} — is the tree built? (run \`npm run build\` first, or start it yourself).`);
      if (server) server.kill();
      process.exit(1);
    }
  }
  console.log("[test] server up at " + BASE);

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const consoleErrors = [];
  const pageErrors = [];

  try {
    // ================= A. Desktop 360 px: the option-(c) gate =================
    // Old failure (pre-(c), live test 1 Des 2026): 3/3 resize strikes and
    // the exam blocked at t+17.3 s after leaving the tab, because real
    // fullscreen exited on tab switch and innerHeight jumped 2670 -> 800.
    // This section replays that exact scenario and soaks past the old
    // block time (>=25 s after exam start) — the poll ticks every 1 s, so
    // ~25 ticks would have caught the jump.
    console.log("\n[test] A. desktop 360 px: strict exam, leave tab ~8 s, soak to >=25 s (option-c gate)");
    const ctxA = await browser.newContext({
      viewport: { width: 360, height: 800 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const pageA = await ctxA.newPage();
    pageA.on("console", (m) => { if (m.type() === "error") consoleErrors.push("[360] " + m.text().slice(0, 300)); });
    pageA.on("pageerror", (e) => pageErrors.push("[360] " + String(e).slice(0, 300)));
    await pageA.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    await pageA.locator("iframe").first().waitFor({ timeout: 30000 });
    await sleep(2000);
    // The desktop toggle lives inside the menu panel (rendered only when
    // the menu is open) — read it with the menu open, not on the bare page
    // (same pattern as suite 6 §H). Without this the toggle is null and A0
    // fails on a probe artifact, not a product defect (REPORT-6).
    await pageA.getByLabel("Menu").click().catch(() => {});
    await pageA.waitForSelector(".panel .menu-item", { timeout: 5000 }).catch(() => {});
    const mA = await pageA.evaluate(() => {
      const frameEl = document.querySelector(".content-frame");
      const cs = frameEl ? getComputedStyle(frameEl) : null;
      return {
        docScrollWidth: document.documentElement.scrollWidth,
        togglePressed: (() => { const b = document.querySelector('[data-testid="desktop-mode-toggle"]'); return b ? b.getAttribute("aria-pressed") : null; })(),
        transform: cs ? cs.transform : null,
      };
    });
    console.log(`  [A] desktop metrics before exam: ${JSON.stringify(mA)}`);
    check("A0. desktop mode is ON at 360 px (scale ≈ 0.28125, 0 overflow) — the hole scenario is active",
      mA.togglePressed === "true" && !!mA.transform && mA.transform.startsWith("matrix(0.281") && mA.docScrollWidth <= 360,
      `aria-pressed=${mA.togglePressed} transform=${mA.transform} docScrollWidth=${mA.docScrollWidth}`);
    // Close the menu again right after reading the toggle: the open panel
    // renders <div class="overlay"> (app/page.tsx:1053) which intercepts
    // pointer events on the address bar, so startExam -> goAddress would
    // time out 30 s (run 7 FATAL). Clicking Menu does NOT work — the
    // full-screen overlay (inset:0, z-index:40) covers the Menu button
    // too, so that click times out and the menu stays open (run 8 FATAL,
    // probe-verified: elementFromPoint at the Menu button = overlay).
    // Clicking the overlay's CENTER also fails: the panel (child of the
    // overlay, stopPropagation) covers the center. Click the overlay's
    // top strip instead — the overlay is flex with padding-top 72px, so
    // y<72 is bare overlay — which fires setMenuOpen(false) (page.tsx:
    // 1053). Then wait for the panel to be gone. Restores the page to
    // its pre-A0 state — no assertion or threshold changes.
    await pageA.locator(".overlay").click({ position: { x: 180, y: 30 }, timeout: 5000 }).catch(() => {});
    await pageA.waitForSelector(".panel", { state: "detached", timeout: 5000 }).catch(() => {});

    let r = await startExam(pageA, "A");
    // v3 gate proof (G1-equivalent): the exam must have started via the fs
    // gate, not the fallback button — #err-fs + #btn-mulai-tanpa-fs hidden
    // and startExam() reporting fsSkipped=false.
    check("A1. strict site loads + exam starts at 360 px desktop (via the v3 fs gate, not the fallback: fsSkipped=false, #err-fs + #btn-mulai-tanpa-fs hidden)", !!r.frame && examRunning(r.state) && r.fsSkipped === false && r.state.fsErrVisible === false && r.state.fsFallbackVisible === false, r.detail || `fsSkipped=${r.fsSkipped} fsErrVisible=${r.state && r.state.fsErrVisible} fsFallbackVisible=${r.state && r.state.fsFallbackVisible} pill=${r.state && r.state.pill} timer=${r.state && r.state.timer}`);
    if (!r.frame || !examRunning(r.state)) throw new Error("exam did not start at 360 px, cannot continue section A");
    const baseW = r.state.innerW, baseH = r.state.innerH;
    console.log(`  [A] baseline inner=${baseW}x${baseH} timer=${r.state.timer} pill=${r.state.pill} fsChip=${r.state.fsChip}`);
    check("A2. baseline: 0 strikes at exam start", pillCount(r.state) === 0, `pill=${r.state.pill}`);
    // The exam page must still BELIEVE it is fullscreen (spoof), even
    // though the browser never really entered it — that is the other half
    // of option (c). Asserted on the spoof itself (document.fullscreenElement
    // reads non-null inside the exam realm), not on the chip's wording.
    const fsBelief = await strictFrame(pageA).evaluate(() => document.fullscreenElement !== null).catch(() => false);
    check("A3. exam page still believes it is fullscreen (spoofed fullscreenElement non-null)",
      fsBelief === true, `fullscreenElement non-null=${fsBelief} fsChip=${r.state.fsChip}`);

    const tab2 = await ctxA.newPage();
    await tab2.goto("about:blank");
    await tab2.bringToFront();
    await sleep(8000); // ~8 s away, longer than the live-test scenario (~6 s)
    await pageA.bringToFront();
    await tab2.close().catch(() => {});
    // Soak to >=25 s after exam start, sampling every 2 s (the resize poll
    // ticks every 1 s; a jump would strike within 2 ticks).
    let minH = baseH, maxH = baseH, minW = baseW, maxW = baseW;
    const samples = [];
    while (Date.now() - r.startedAt < 25000) {
      await sleep(2000);
      const sst = await examState(strictFrame(pageA));
      if (sst.gone) { samples.push("frame gone"); break; }
      minH = Math.min(minH, sst.innerH); maxH = Math.max(maxH, sst.innerH);
      minW = Math.min(minW, sst.innerW); maxW = Math.max(maxW, sst.innerW);
      samples.push(`t+${Math.round((Date.now() - r.startedAt) / 1000)}s: ${sst.innerW}x${sst.innerH} pill=${sst.pill} size=${sst.sizeChip}`);
      if (!examRunning(sst)) { samples.push("EXAM ENDED EARLY"); break; }
    }
    console.log("  [A] soak samples:\n    " + samples.join("\n    "));
    const stA = await examState(strictFrame(pageA));
    const elapsedA = Math.round((Date.now() - r.startedAt) / 1000);
    check(`A4. after 8 s away + return, ${elapsedA} s after start: exam still running (NOT blocked/collected)`,
      examRunning(stA), `examVisible=${stA.examVisible} resultVisible=${stA.resultVisible} pill=${stA.pill} blocked=${stA.blockedBanner}`);
    check(`A5. after 8 s away + return, ${elapsedA} s after start: 0 strikes (was 3/3 -> blocked at t+17.3 s pre-(c))`,
      pillCount(stA) === 0, `pill=${stA.pill} viol=${JSON.stringify(stA.violList)}`);
    check("A6. soak: size chip stayed 'stabil' (resize poll saw no jump)",
      stA.sizeChip && stA.sizeChip.includes("stabil"), `sizeChip=${stA.sizeChip} inner range W ${minW}-${maxW} H ${minH}-${maxH} (baseline ${baseW}x${baseH})`);
    const driftW = Math.max(Math.abs(maxW - baseW), Math.abs(minW - baseW));
    const driftH = Math.max(Math.abs(maxH - baseH), Math.abs(minH - baseH));
    check("A7. soak: inner size drift inside the poll's own tolerance (<80 px AND <25% — a strike needs both)",
      driftW < 80 && driftW < baseW * 0.25 && driftH < 80 && driftH < baseH * 0.25,
      `drift W=${driftW}px H=${driftH}px (baseline ${baseW}x${baseH})`);
    await ctxA.close();

    // ================= B. Generic site keeps REAL fullscreen =================
    console.log("\n[test] B. generic site keeps REAL fullscreen (example.com via relay)");
    const ctxB = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const pageB = await ctxB.newPage();
    pageB.on("console", (m) => { if (m.type() === "error") consoleErrors.push("[generic] " + m.text().slice(0, 300)); });
    pageB.on("pageerror", (e) => pageErrors.push("[generic] " + String(e).slice(0, 300)));
    await pageB.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    await pageB.locator("iframe").first().waitFor({ timeout: 30000 });
    // B0 — prerequisite, not a detail: without it no iframe page can ever
    // really go fullscreen. (v3 rationale: exam pages never call native
    // requestFullscreen — the hold intercepts it — so B0 only decides
    // §B's generic pages, where fullscreen is real.)
    const fsAttr = await pageB.evaluate(() => {
      const f = document.querySelector(".content-frame iframe");
      if (!f) return { found: false };
      return {
        found: true,
        allowFullscreenAttr: f.hasAttribute("allowfullscreen"),
        allowAttr: f.getAttribute("allow"),
      };
    });
    check("B0. parent iframe carries allowFullScreen / allow=fullscreen (else native requestFullscreen always rejects)",
      fsAttr.found && (fsAttr.allowFullscreenAttr === true || (typeof fsAttr.allowAttr === "string" && fsAttr.allowAttr.includes("fullscreen"))),
      JSON.stringify(fsAttr));
    await goAddress(pageB, GENERIC_URL);
    const hrefB = await waitIframeUrl(pageB, "example.com", 45000);
    check("B1. generic page loads via the relay (example.com)", !!hrefB, `iframe=${hrefB}`);
    let genericOk = !!hrefB;
    if (genericOk) {
      const gframe = pageB.frames().find((f) => f.url().includes("example.com"));
      if (!gframe) {
        check("B2. real fullscreen: outer document.fullscreenElement becomes the iframe", false, "example.com frame not found");
        genericOk = false;
      } else {
        // Inject a probe button that calls the REAL requestFullscreen on
        // itself, then click it with a real mouse click (user gesture).
        await gframe.evaluate(() => {
          const b = document.createElement("button");
          b.id = "fs-probe";
          b.textContent = "Go fullscreen";
          b.style.cssText = "position:fixed;top:10px;left:10px;z-index:99999;width:200px;height:60px;font-size:20px;";
          b.addEventListener("click", () => { b.requestFullscreen().catch(() => {}); });
          document.body.appendChild(b);
        }).catch(() => {});
        const innerBefore = await gframe.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight })).catch(() => null);
        await pageB.frameLocator("iframe:visible").locator("#fs-probe").click({ timeout: 10000 }).catch(() => {});
        await sleep(2000);
        // The in-iframe fullscreenElement is spoofed by the shim, so it
        // cannot prove anything — the OUTER page reads the truth: the
        // browser only sets outer fullscreenElement to the iframe when
        // the iframe REALLY entered fullscreen.
        const outerFs = await pageB.evaluate(() => {
          const el = document.fullscreenElement;
          return { isIframe: !!el && el.tagName === "IFRAME", tag: el ? el.tagName : null };
        });
        check("B2. real fullscreen: outer document.fullscreenElement becomes the iframe (unspoofable signal)",
          outerFs.isIframe === true, `outer fullscreenElement tag=${outerFs.tag}`);
        const innerAfter = await gframe.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight })).catch(() => null);
        const outerSize = await pageB.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
        check("B3. real fullscreen: inner viewport grows to screen height (iframe fills the screen)",
          !!(innerAfter && innerAfter.h === outerSize.h),
          `inner before=${innerBefore && `${innerBefore.w}x${innerBefore.h}`} after=${innerAfter && `${innerAfter.w}x${innerAfter.h}`} outer=${outerSize.w}x${outerSize.h}`);
        // Exit again so later sections start from a clean state.
        await pageB.evaluate(() => { try { if (document.fullscreenElement) return document.exitFullscreen().catch(() => {}); } catch {} }).catch(() => {});
        await sleep(1000);
        const outerAfterExit = await pageB.evaluate(() => document.fullscreenElement);
        check("B4. exitFullscreen restores outer fullscreenElement to null (page usable again)",
          outerAfterExit === null, `outer fullscreenElement=${outerAfterExit ? outerAfterExit.tagName : "null"}`);
      }
    }
    await ctxB.close();

    // ================= C. Regression 1280 px =================
    console.log("\n[test] C. regression 1280 px: strict exam, leave tab ~6 s + return");
    const ctxC = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const pageC = await ctxC.newPage();
    pageC.on("console", (m) => { if (m.type() === "error") consoleErrors.push("[1280] " + m.text().slice(0, 300)); });
    pageC.on("pageerror", (e) => pageErrors.push("[1280] " + String(e).slice(0, 300)));
    await pageC.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    await pageC.locator("iframe").first().waitFor({ timeout: 30000 });
    const rc = await startExam(pageC, "C");
    check("C1. strict site loads + exam starts at 1280 px", !!rc.frame && examRunning(rc.state), rc.detail || `pill=${rc.state && rc.state.pill} timer=${rc.state && rc.state.timer}`);
    if (rc.frame && examRunning(rc.state)) {
      const tabC2 = await ctxC.newPage();
      await tabC2.goto("about:blank");
      await tabC2.bringToFront();
      await sleep(6000); // ~6 s away, exactly the section-A scenario of test-fake-all-detect
      await pageC.bringToFront();
      await sleep(2000);
      const stC = await examState(strictFrame(pageC));
      check("C2. after 6 s away + return: exam still running (not finished/collected)",
        examRunning(stC), `examVisible=${stC.examVisible} resultVisible=${stC.resultVisible} pill=${stC.pill}`);
      check("C3. after 6 s away + return: 0 strikes",
        pillCount(stC) === 0, `pill=${stC.pill} viol=${JSON.stringify(stC.violList)}`);
      await tabC2.close().catch(() => {});
    }
    await ctxC.close();

    // ================= D. Pijar login still renders =================
    console.log("\n[test] D. Pijar login still renders");
    const ctxD = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const pageD = await ctxD.newPage();
    pageD.on("console", (m) => { if (m.type() === "error") consoleErrors.push("[pijar] " + m.text().slice(0, 300)); });
    pageD.on("pageerror", (e) => pageErrors.push("[pijar] " + String(e).slice(0, 300)));
    await pageD.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    await pageD.locator("iframe").first().waitFor({ timeout: 30000 });
    const loginSrc = await pageD.evaluate(() => {
      const f = document.querySelector(".content-frame iframe");
      return f ? f.getAttribute("src") : "";
    });
    const loginUrl = loginSrc && loginSrc.startsWith("http") ? loginSrc : BASE + loginSrc;
    const loginStatus = loginSrc ? await httpGetStatus(loginUrl) : 0;
    check("D1. Pijar login page answers 200", loginStatus === 200, `GET ${loginUrl} -> ${loginStatus}`);
    const frameD = pageD.frameLocator("iframe:visible");
    let formOk = false;
    try {
      await frameD.locator('form input[name="username"]').waitFor({ timeout: 60000 });
      formOk = true;
    } catch { formOk = false; }
    check("D2. Pijar login form renders (username input present)", formOk, formOk ? "" : "username input not found");
    await ctxD.close();

    // ================= E. Pijar exam shell via /pijar-api/exam =================
    // In-browser through the relay: the document + its JS bundles must
    // answer 200. The shell is only loaded, never logged into.
    console.log("\n[test] E. Pijar exam shell via /pijar-api/exam (loaded in-browser, no login)");
    const ctxE = await browser.newContext({
      viewport: { width: 1280, height: 720 },
    });
    const pageE = await ctxE.newPage();
    pageE.on("console", (m) => { if (m.type() === "error") consoleErrors.push("[exam] " + m.text().slice(0, 300)); });
    pageE.on("pageerror", (e) => pageErrors.push("[exam] " + String(e).slice(0, 300)));
    const examResponses = [];
    pageE.on("response", (res) => {
      try {
        const u = res.url();
        if (u.includes("/pijar-api/exam")) examResponses.push({ url: u.slice(0, 160), status: res.status(), type: res.request().resourceType() });
      } catch { /* ignore */ }
    });
    await pageE.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    await pageE.locator("iframe").first().waitFor({ timeout: 30000 });
    await goAddress(pageE, EXAM_HOST_URL);
    const hrefE = await waitIframeUrl(pageE, "pijar-api/exam", 45000);
    const eT0 = Date.now();
    // Capture the exam frame handle RIGHT NOW, before the 10 s bundle
    // wait below — do NOT look it up by URL afterwards. For an anonymous
    // session (no token) the upstream exam SPA boots into its logout
    // route (chunk 591) and then does
    // `window.location.href = fromUrl || schoolUrl` with both undefined,
    // so the frame navigates itself to /undefined within ~3-6 s
    // (diagnosis ~/workspace/pijar-gate-sectionC-diagnosis.md §3.5; probe
    // ~/workspace/pijar-gate4-logs/e3-probe.log) and its URL no longer
    // contains "pijar-api/exam" — the old post-sleep URL lookup then
    // found no frame even though the shell had loaded fine. A Playwright
    // Frame object stays valid across same-iframe navigations, so
    // grabbing it via the <iframe> element (URL-independent) and polling
    // its document from this moment asserts the shell that actually
    // loaded, not the frame's URL 10 s later. This also covers the shim
    // stripping the relay prefix at boot (diagnosis §2.3), which can make
    // the "pijar-api/exam" substring transient even before /undefined.
    let eframe = null;
    try {
      const elHandle = await pageE.evaluateHandle(() => document.querySelector("iframe"));
      const el = elHandle.asElement();
      // NOTE: in playwright-core 1.65 ElementHandle.contentFrame() is
      // ASYNC (returns Promise<Frame|null>) — it MUST be awaited, and the
      // handle must only be disposed after that await: disposing first
      // rejects the in-flight call ("Target page, context or browser has
      // been closed") as an unhandled rejection and crashes the suite.
      eframe = el ? await el.contentFrame() : null;
      await elHandle.dispose().catch(() => {});
    } catch { eframe = null; }
    if (!eframe) eframe = pageE.frames().find((f) => f.url().includes("pijar-api/exam")) || null;
    const frameUrlAtCapture = eframe ? eframe.url() : "";
    // Poll the captured frame's document for a few seconds starting NOW
    // (not after the bundle wait): the shell HTML carries its <script>
    // tags from commit, so a loaded shell satisfies this quickly.
    const readShell = async (frame) => frame
      ? await frame.evaluate(() => ({
          htmlLen: document.documentElement.outerHTML.length,
          scripts: document.querySelectorAll("script").length,
          hasRoot: !!document.getElementById("__next") || !!document.getElementById("root") || document.body.children.length > 0,
        })).catch(() => null)
      : null;
    let shellInfo = null;
    const shellT0 = Date.now();
    while (Date.now() - shellT0 < 8000) {
      shellInfo = await readShell(eframe);
      if (shellInfo && shellInfo.htmlLen > 1000 && shellInfo.scripts > 0) break;
      await sleep(500);
    }
    // Give the SPA shell the same 10 s (from waitIframeUrl) as before to
    // fetch its bundles before E1/E2 read the response log — unchanged.
    const elapsedE = Date.now() - eT0;
    if (elapsedE < 10000) await sleep(10000 - elapsedE);
    const docRes = examResponses.filter((r) => r.type === "document");
    const jsRes = examResponses.filter((r) => r.type === "script");
    console.log(`  [E] iframe=${hrefE} exam responses: doc=${JSON.stringify(docRes)} scripts=${jsRes.length} (first: ${JSON.stringify(jsRes.slice(0, 3))}) shell=${shellInfo ? `htmlLen=${shellInfo.htmlLen} scripts=${shellInfo.scripts}` : "none"} frameUrlAtCapture=${frameUrlAtCapture} frameUrlNow=${eframe ? eframe.url() : ""}`);
    check("E1. exam shell document via /pijar-api/exam answers 200",
      docRes.length > 0 && docRes.some((r) => r.status === 200),
      docRes.length ? `doc statuses=${docRes.map((r) => r.status).join(",")}` : "no /pijar-api/exam document response observed");
    check("E2. at least one exam JS bundle via /pijar-api/exam answers 200",
      jsRes.some((r) => r.status === 200),
      jsRes.length ? `script statuses=${[...new Set(jsRes.map((r) => r.status))].join(",")} count=${jsRes.length}` : "no /pijar-api/exam script response observed");
    check("E3. exam shell HTML loaded in-frame (scripts present, non-empty document)",
      !!(shellInfo && shellInfo.htmlLen > 1000 && shellInfo.scripts > 0),
      shellInfo ? `htmlLen=${shellInfo.htmlLen} scripts=${shellInfo.scripts} hasRoot=${shellInfo.hasRoot} frameUrlAtCapture=${frameUrlAtCapture} frameUrlNow=${eframe ? eframe.url() : ""}` : "exam frame not found");
    await ctxE.close();
  } finally {
    await browser.close();
    if (server) server.kill();
  }

  // ================= Console / page errors =================
  console.log("\n[test] console errors collected: " + consoleErrors.length);
  consoleErrors.forEach((e) => console.log("  CONSOLE-ERROR: " + e));
  console.log("[test] page errors collected: " + pageErrors.length);
  pageErrors.forEach((e) => console.log("  PAGEERROR: " + e));
  const ours = consoleErrors.filter((e) => {
    const msg = e.replace(/^\[(360|generic|1280|pijar|exam)\] /, "");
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
