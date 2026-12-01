/**
 * Playwright gate for: fake-all-detect hardening (lib/bridge-shim.ts 1331 lines)
 * against the STRICT SITE v2 (https://asesmen-super-ketat.vercel.app/, 65,164
 * bytes, sha256 b00f6026... — re-fetched 1 Des 2026; SCAN-ASESMEN-KETAT.md is
 * stale, v1 is gone).
 *
 * Runs end-to-end through the staging relay on --base (default
 * http://localhost:3210). It does NOT start a server itself: if the staging
 * server is down it fails loudly (starting `npm start` in the real tree is
 * forbidden for this verification agent — the tree is owned by the perf agent
 * right now).
 *
 * No real credentials anywhere. The strict site is a public demo exam; the
 * Pijar login form is only typed into, never submitted.
 *
 * What v2 does (read from the live script, 1 Des 2026):
 *  - 1 s watchdog: DevTools via outer-inner > 170; resize/split-screen poll
 *    vs size at exam start (>25% AND >80 px, 2 consecutive ticks = strike);
 *    idle: 60 s warning toast, 150 s = strike.
 *  - keydown: Ctrl/Cmd + c,v,x,p,s,u,a,f,g,k,l,e,t,n,w,h,j,r; PrintScreen +
 *    Cmd+Shift+3/4/5/6/s; F12; Ctrl/Cmd+Shift+I,J,C; F5 / Ctrl+R.
 *  - selectstart, beforeprint + matchMedia("print"), offline/online,
 *    wheel+ctrl, gesturestart, multi-touch + 550 ms long-press, contextmenu,
 *    copy/cut/paste, dragstart, popstate (back = instant block),
 *    visibilitychange/blur/pagehide/fullscreenchange (exit = instant finish).
 *  - 1 strike = flash overlay + "Percobaan diblokir: N / 3"; 3rd = finish(block).
 *
 * Sections:
 *  A. strict v2: leave tab ~6 s + return (real browser tab switch)
 *  B. strict v2: real-keyboard barrage (Ctrl+C/V/U, F12, Ctrl+Shift+I, Ctrl+F,
 *     PrintScreen, Ctrl+P, Ctrl+T new tab) — 0 strikes, exam keeps running
 *  C. strict v2: real right-click on the question text — 0 strikes
 *  D. strict v2: drag-select question text + real Ctrl+C — clipboard holds
 *     the question text, 0 strikes (shortcut REALLY works, not just unlogged)
 *  E. strict v2: real history.back() (popstate) — exam NOT blocked
 *  F. resize-poll probe: fresh exam, 60 s idle, sample size + idle chip
 *     every 10 s — 0 resize strikes (a strike here is the known open hole)
 *  G. Pijar smoke: login renders, typing works, Ctrl+A/C/V round-trip in
 *     the username input
 *  H. desktop mode 360 px: scale 0.28125, 0 horizontal overflow
 *
 * NOT covered here (stated honestly, not skipped silently):
 *  - full 150 s idle to the strike itself: the 120 s probe (F) proves the
 *    shim's synthetic-pointermove ping fires and resets the site's idle
 *    timer (chip resets, 0 strikes through 120 s), but the 150 s strike
 *    boundary itself is not crossed in this suite. Worst phase, the first
 *    effective ping lands ~85 s after activity stops — before 150 s — so
 *    the strike should not fire; the 60 s warning toast IS phase-dependent
 *    and may appear (cosmetic, no strike attached).
 *  - F5 / Ctrl+R / Ctrl+W: the keypress is hidden but the browser action
 *    still happens (reload / close tab) — the exam restarts/closes by design,
 *    so "0 violations" cannot be observed after them.
 *  - touch long-press (550 ms) on a real touch device: laptop-only suite.
 *  - real Pijar account login / physical phone: not testable from here.
 *
 * Usage: node scripts/test-fake-all-detect.cjs [--base http://localhost:3210]
 */
const { execSync } = require("child_process");
const http = require("http");

const BASE = (process.argv.find((a) => a.startsWith("--base=")) || "--base=http://localhost:3210").slice(7);
const STRICT_URL = "https://asesmen-super-ketat.vercel.app/";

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

function serverUp() {
  return new Promise((resolve) => {
    http.get(BASE + "/", (res) => { res.resume(); resolve(res.statusCode === 200); }).on("error", () => resolve(false));
  });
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

/** The strict-site iframe enters real fullscreen when the exam starts; the
 *  parent must exit it before the address bar can be used again. The site
 *  cannot observe this exit (fullscreenElement is spoofed for it). */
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
    const vis = (id) => { const el = document.getElementById(id); return el ? !el.classList.contains("hidden") : null; };
    const viol = Array.from(document.querySelectorAll("#r-viol-list li")).map((li) => li.textContent.trim());
    return {
      gone: false,
      pill: t("strike-pill"),
      examVisible: vis("screen-exam"),
      resultVisible: vis("screen-result"),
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
 * (name "Tes"). Returns { frame, state } with the exam running, or
 * { frame: null, state: null } on failure. Also proves, on the start screen,
 * that laptop shortcuts REALLY work inside the site's own input (Ctrl+A/C/V
 * round-trip restores "Tes").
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
  if (!loaded) return { frame: null, state: null, detail: "strict site never loaded via address bar" };
  const frame = page.frameLocator("iframe:visible");
  try {
    await frame.locator("#input-nama").waitFor({ timeout: 60000 });
  } catch {
    return { frame: null, state: null, detail: "start screen #input-nama never appeared" };
  }
  // Shortcut round-trip inside the site's own name input (before Mulai).
  await frame.locator("#input-nama").fill("Tes");
  await frame.locator("#input-nama").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+c");
  await frame.locator("#input-nama").fill("");
  await page.keyboard.press("Control+v");
  const restored = await frame.locator("#input-nama").inputValue().catch(() => "");
  const roundTripOk = restored === "Tes";
  check(`[${tag}] laptop shortcut REALLY works in site input (Ctrl+A/C/V restores "Tes")`, roundTripOk, `value=${JSON.stringify(restored)}`);
  await frame.locator("#btn-mulai").click();
  const sf = strictFrame(page);
  // Wait for the exam screen + a ticking timer.
  let st = null;
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    st = await examState(sf);
    if (examRunning(st)) break;
  }
  if (!examRunning(st)) return { frame: sf, state: st, detail: `exam did not start (pill=${st && st.pill}, resultVisible=${st && st.resultVisible})` };
  // Let the iframe height settle (the resize-poll baseline hazard) and the
  // timer tick once, then snapshot the settled size.
  await sleep(3000);
  st = await examState(sf);
  return { frame: sf, state: st, detail: "" };
}

/** If the exam died mid-suite (e.g. a browser-level shortcut navigated away),
 *  start a fresh one so later sections still measure the shim, not the corpse. */
async function ensureExam(page, tag) {
  let sf = strictFrame(page);
  let st = await examState(sf);
  if (examRunning(st)) return { frame: sf, state: st, restarted: false };
  console.log(`  [${tag}] exam not running (pill=${st && st.pill}), restarting fresh...`);
  const r = await startExam(page, tag + "-restart");
  return { frame: r.frame, state: r.state, restarted: true, detail: r.detail };
}

(async () => {
  if (!(await serverUp())) {
    console.log(`[test] FAIL staging server not up at ${BASE} — start it first (this suite never starts a server itself).`);
    process.exit(1);
  }
  console.log("[test] server up at " + BASE);

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const consoleErrors = [];
  const pageErrors = [];
  let finalExamState = null;

  try {
    // ================= A. Leave the tab ~6 s + return =================
    console.log("\n[test] A. strict v2: leave tab ~6 s + return (real browser tab switch)");
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const page = await ctx.newPage();
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push("[strict] " + m.text().slice(0, 300)); });
    page.on("pageerror", (e) => pageErrors.push("[strict] " + String(e).slice(0, 300)));
    await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.locator("iframe").first().waitFor({ timeout: 30000 });

    let r = await startExam(page, "A");
    check("A1. strict site loads + exam starts (name Tes)", !!r.frame && examRunning(r.state), r.detail || `pill=${r.state && r.state.pill} timer=${r.state && r.state.timer}`);
    if (!r.frame || !examRunning(r.state)) throw new Error("exam did not start, cannot continue sections A-E");
    let sf = r.frame;
    const timerBefore = r.state.timer;
    const sizeBefore = { w: r.state.innerW, h: r.state.innerH };
    console.log(`  [A] baseline inner=${sizeBefore.w}x${sizeBefore.h} timer=${timerBefore} pill=${r.state.pill}`);
    check("A2. baseline: 0 strikes at exam start", pillCount(r.state) === 0, `pill=${r.state.pill}`);

    const tab2 = await ctx.newPage();
    await tab2.goto("about:blank");
    await tab2.bringToFront();
    await sleep(6000); // ~6 s away, exactly the live-test scenario
    await page.bringToFront();
    await sleep(2000);
    let st = await examState(strictFrame(page));
    finalExamState = st;
    check("A3. after 6 s away + return: exam still running (not finished/collected)", examRunning(st), `examVisible=${st.examVisible} resultVisible=${st.resultVisible} pill=${st.pill}`);
    check("A4. after 6 s away + return: 0 strikes", pillCount(st) === 0, `pill=${st.pill} viol=${JSON.stringify(st.violList)}`);
    check("A5. after return: timer kept running (not frozen at start value)", st.timer && st.timer !== timerBefore, `before=${timerBefore} after=${st.timer}`);
    check("A6. after return: tab chip reads visible again", st.tabChip && st.tabChip.includes("terlihat"), `tabChip=${st.tabChip}`);
    await tab2.close().catch(() => {});

    // ================= B. Real-keyboard barrage =================
    console.log("\n[test] B. strict v2: real-keyboard barrage (shortcuts must work AND stay unlogged)");
    let ens = await ensureExam(page, "B");
    sf = ens.frame;
    st = ens.state;
    if (!examRunning(st)) throw new Error("exam not running for section B: " + (ens.detail || ""));
    // Focus the iframe document by clicking the question text (not an option).
    await page.frameLocator("iframe:visible").locator("#q-text").click({ timeout: 10000 }).catch(() => {});
    await sleep(500);
    const keys = [
      ["Control+c", "Ctrl+C (copy)"],
      ["Control+v", "Ctrl+V (paste)"],
      ["Control+f", "Ctrl+F (find)"],
      ["F12", "F12 (DevTools)"],
      ["Control+Shift+i", "Ctrl+Shift+I (DevTools)"],
      ["PrintScreen", "PrintScreen (screenshot)"],
      ["Control+p", "Ctrl+P (print)"],
      ["Control+u", "Ctrl+U (view source)"],
    ];
    for (const [key, label] of keys) {
      await page.keyboard.press(key);
      await sleep(900); // watchdog ticks 1 s; a strike would show within this window
      st = await examState(strictFrame(page));
      finalExamState = st;
      const urlStillApp = page.url().startsWith(BASE);
      check(`B. ${label}: 0 strikes, exam still running`, pillCount(st) === 0 && examRunning(st) && urlStillApp,
        `pill=${st && st.pill} examVisible=${st && st.examVisible} resultVisible=${st && st.resultVisible} url=${page.url()}`);
      if (!urlStillApp) { console.log("  [B] outer page navigated away — remaining keys skipped, exam will be restarted for C."); break; }
      if (!examRunning(st)) { console.log("  [B] exam ended mid-barrage — remaining keys skipped, exam will be restarted for C."); break; }
    }
    // Ctrl+T: a real new browser tab (the site bans "tab baru untuk searching").
    ens = await ensureExam(page, "B-ctrlT");
    sf = ens.frame;
    st = ens.state;
    if (examRunning(st)) {
      await page.frameLocator("iframe:visible").locator("#q-text").click({ timeout: 10000 }).catch(() => {});
      await page.keyboard.press("Control+t");
      await sleep(3000);
      st = await examState(strictFrame(page));
      finalExamState = st;
      check("B. Ctrl+T (new tab): 0 strikes, exam still running while new tab is front", pillCount(st) === 0 && examRunning(st),
        `pill=${st && st.pill} examVisible=${st && st.examVisible} resultVisible=${st && st.resultVisible}`);
      const extra = ctx.pages().find((p) => p !== page);
      if (extra) await extra.close().catch(() => {});
      await page.bringToFront();
      await sleep(1500);
      st = await examState(strictFrame(page));
      finalExamState = st;
      check("B. after closing the new tab + return: still 0 strikes, exam running", pillCount(st) === 0 && examRunning(st),
        `pill=${st && st.pill}`);
    } else {
      check("B. Ctrl+T (new tab): exam available to test", false, ens.detail || "exam not running");
    }

    // ================= C. Real right-click =================
    console.log("\n[test] C. strict v2: real right-click on the question text");
    ens = await ensureExam(page, "C");
    sf = ens.frame;
    st = ens.state;
    if (examRunning(st)) {
      const box = await page.frameLocator("iframe:visible").locator("#q-text").boundingBox();
      if (box) {
        await page.mouse.click(box.x + box.width / 2, box.y + Math.min(20, box.height / 2), { button: "right" });
        await sleep(1500);
        st = await examState(strictFrame(page));
        finalExamState = st;
        check("C1. right-click on question text: 0 strikes", pillCount(st) === 0, `pill=${st.pill} viol=${JSON.stringify(st.violList)}`);
        check("C2. right-click: exam still running", examRunning(st), `examVisible=${st.examVisible} resultVisible=${st.resultVisible}`);
      } else {
        check("C1. right-click on question text: 0 strikes", false, "#q-text has no bounding box");
      }
    } else {
      check("C1. right-click on question text: 0 strikes", false, ens.detail || "exam not running");
    }

    // ================= D. Drag-select + real Ctrl+C (clipboard must fill) =================
    console.log("\n[test] D. strict v2: drag-select question text + real Ctrl+C");
    ens = await ensureExam(page, "D");
    sf = ens.frame;
    st = ens.state;
    if (examRunning(st)) {
      const qtext = await sf.evaluate(() => document.getElementById("q-text").textContent.trim()).catch(() => "");
      const box = await page.frameLocator("iframe:visible").locator("#q-text").boundingBox();
      let selected = "";
      if (box) {
        await page.mouse.move(box.x + 4, box.y + box.height / 2);
        await page.mouse.down();
        for (let i = 1; i <= 10; i++) {
          await page.mouse.move(box.x + 4 + (box.width - 8) * (i / 10), box.y + box.height / 2);
          await sleep(30);
        }
        await page.mouse.up();
        await sleep(500);
        selected = await sf.evaluate(() => window.getSelection().toString()).catch(() => "");
      }
      check("D1. drag-select actually selects the question text (user-select forced)", selected.length > 10 && qtext.includes(selected.slice(0, 20)),
        `selected=${JSON.stringify(selected.slice(0, 80))} qtext=${JSON.stringify(qtext.slice(0, 60))}`);
      // Clear the clipboard first so a stale value cannot fake a pass.
      await sf.evaluate(async () => { try { await navigator.clipboard.writeText(""); } catch {} }).catch(() => {});
      await page.keyboard.press("Control+c");
      await sleep(800);
      const clip = await sf.evaluate(async () => { try { return await navigator.clipboard.readText(); } catch (e) { return "CLIPBOARD-READ-FAILED: " + e.message; } }).catch(() => "EVAL-FAILED");
      check("D2. real Ctrl+C fills the clipboard with the question text", typeof clip === "string" && clip.length > 10 && qtext.includes(clip.slice(0, 20)),
        `clipboard=${JSON.stringify(String(clip).slice(0, 100))}`);
      st = await examState(strictFrame(page));
      finalExamState = st;
      check("D3. after drag-select + Ctrl+C: 0 strikes", pillCount(st) === 0, `pill=${st.pill} viol=${JSON.stringify(st.violList)}`);
      check("D4. after drag-select + Ctrl+C: exam still running", examRunning(st), `examVisible=${st.examVisible} resultVisible=${st.resultVisible}`);
    } else {
      check("D1. drag-select actually selects the question text (user-select forced)", false, ens.detail || "exam not running");
    }

    // ================= E. Real Back / popstate =================
    console.log("\n[test] E. strict v2: real history.back() (popstate = instant block if seen)");
    ens = await ensureExam(page, "E");
    sf = ens.frame;
    st = ens.state;
    if (examRunning(st)) {
      await sf.evaluate(() => { history.back(); }).catch(() => {});
      await sleep(1500);
      st = await examState(strictFrame(page));
      finalExamState = st;
      check("E1. history.back() (popstate): exam NOT blocked/finished", examRunning(st),
        `examVisible=${st.examVisible} resultVisible=${st.resultVisible} pill=${st.pill} blocked=${st.blockedBanner}`);
      check("E2. history.back() (popstate): 0 strikes", pillCount(st) === 0, `pill=${st.pill} viol=${JSON.stringify(st.violList)}`);
    } else {
      check("E1. history.back() (popstate): exam NOT blocked/finished", false, ens.detail || "exam not running");
    }
    await ctx.close();

    // ================= F. Resize-poll probe: 120 s =================
    // Two things in one probe (same fresh exam, no activity at all):
    //  (1) resize poll: inner size must not drift (the known open hole);
    //  (2) idle ping: the shim dispatches a synthetic pointermove on a
    //      45 s interval anchored at PAGE LOAD, only when idle > 40 s at a
    //      tick. Worst phase: the tick lands just under 40 s idle and is
    //      skipped, so the first effective ping comes ~85 s after activity
    //      stops — AFTER the site's 60 s warning toast (cosmetic, no
    //      strike) but BEFORE its 150 s strike. So the 60 s toast is
    //      phase-dependent and is recorded, not failed; the pass criteria
    //      are: the idle chip resets at least once (ping fired) and 0
    //      strikes through 120 s.
    console.log("\n[test] F. resize-poll + idle-ping probe: fresh exam, 120 s idle, sample every 10 s");
    const ctxF = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const pageF = await ctxF.newPage();
    pageF.on("console", (m) => { if (m.type() === "error") consoleErrors.push("[resize] " + m.text().slice(0, 300)); });
    pageF.on("pageerror", (e) => pageErrors.push("[resize] " + String(e).slice(0, 300)));
    await pageF.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    await pageF.locator("iframe").first().waitFor({ timeout: 30000 });
    const rf = await startExam(pageF, "F");
    check("F0. fresh exam starts for the resize/idle probe", !!rf.frame && examRunning(rf.state), rf.detail || `pill=${rf.state && rf.state.pill}`);
    if (rf.frame && examRunning(rf.state)) {
      const baseW = rf.state.innerW, baseH = rf.state.innerH;
      let minH = baseH, maxH = baseH, minW = baseW, maxW = baseW;
      let sawIdleWarn = false;
      let idleReset = false;
      let prevIdleSec = -1;
      let samples = [];
      for (let s = 1; s <= 12; s++) {
        await sleep(10000); // NO pointer/keyboard activity: the shim's own idle ping is the only activity
        const sst = await examState(strictFrame(pageF));
        if (sst.gone) { samples.push(`t+${s * 10}s: frame gone`); break; }
        minH = Math.min(minH, sst.innerH); maxH = Math.max(maxH, sst.innerH);
        minW = Math.min(minW, sst.innerW); maxW = Math.max(maxW, sst.innerW);
        if (sst.toast && /60 detik/i.test(sst.toast)) sawIdleWarn = true;
        const idleM = sst.idleChip && sst.idleChip.match(/(\d+)\s*dtk lalu/);
        const idleSec = idleM ? parseInt(idleM[1], 10) : -1;
        if (prevIdleSec >= 0 && idleSec >= 0 && idleSec < prevIdleSec - 5) idleReset = true;
        if (idleSec >= 0) prevIdleSec = idleSec;
        samples.push(`t+${s * 10}s: ${sst.innerW}x${sst.innerH} pill=${sst.pill} size=${sst.sizeChip} idle=${sst.idleChip}`);
        if (!examRunning(sst)) { samples.push("EXAM ENDED EARLY"); break; }
      }
      console.log("  [F] samples:\n    " + samples.join("\n    "));
      const fst = await examState(strictFrame(pageF));
      finalExamState = fst;
      check("F1. 120 s idle: 0 strikes (no resize/split-screen strike)", pillCount(fst) === 0, `pill=${fst.pill} viol=${JSON.stringify(fst.violList)}`);
      check("F2. 120 s idle: exam still running", examRunning(fst), `examVisible=${fst.examVisible} resultVisible=${fst.resultVisible}`);
      check("F3. 120 s idle: size chip stayed 'stabil' (no resize drift seen by the poll)", fst.sizeChip && fst.sizeChip.includes("stabil"), `sizeChip=${fst.sizeChip} inner range W ${minW}-${maxW} H ${minH}-${maxH} (baseline ${baseW}x${baseH})`);
      check("F4. 120 s idle: idle chip reset at least once (shim synthetic-pointermove ping fired)", idleReset, `last idleChip=${fst.idleChip}`);
      console.log(`  [F] NOTE: 60 s idle warning toast appeared: ${sawIdleWarn ? "YES (phase-dependent, cosmetic — the ping interval is anchored at page load, so the first effective ping can land at ~85 s, after the 60 s toast but before the 150 s strike)" : "no"}. ` +
        `Inner size range over 120 s: W ${minW}-${maxW} (baseline ${baseW}), H ${minH}-${maxH} (baseline ${baseH}); ` +
        `resize poll strikes at >25% AND >80 px — a drift inside that band is invisible to the site.`);
    }
    await ctxF.close();

    // ================= G. Pijar smoke =================
    console.log("\n[test] G. Pijar smoke: login renders, typing + copy/paste work");
    const ctxG = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const pageG = await ctxG.newPage();
    pageG.on("console", (m) => { if (m.type() === "error") consoleErrors.push("[pijar] " + m.text().slice(0, 300)); });
    pageG.on("pageerror", (e) => pageErrors.push("[pijar] " + String(e).slice(0, 300)));
    await pageG.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    const frameG = pageG.frameLocator("iframe:visible");
    try {
      await frameG.locator('form input[name="username"]').waitFor({ timeout: 60000 });
      check("G1. Pijar login form renders (username input present)", true);
    } catch {
      check("G1. Pijar login form renders (username input present)", false, "username input not found");
    }
    await frameG.locator('form input[name="username"]').fill("ujianti").catch(() => {});
    const typedG = await frameG.locator('form input[name="username"]').inputValue().catch(() => "");
    check("G2. typing in the Pijar username input works", typedG === "ujianti", `value=${typedG}`);
    await frameG.locator('form input[name="username"]').click().catch(() => {});
    await pageG.keyboard.press("Control+a");
    await pageG.keyboard.press("Control+c");
    await frameG.locator('form input[name="username"]').fill("");
    await pageG.keyboard.press("Control+v");
    const pastedG = await frameG.locator('form input[name="username"]').inputValue().catch(() => "");
    check("G3. copy/paste round-trip in the Pijar username input works (Ctrl+A/C/V)", pastedG === "ujianti", `value=${JSON.stringify(pastedG)}`);
    await ctxG.close();

    // ================= H. Desktop mode 360 px =================
    console.log("\n[test] H. desktop mode at 360 px (scale v2 model)");
    const ctxH = await browser.newContext({ viewport: { width: 360, height: 800 } });
    const pageH = await ctxH.newPage();
    pageH.on("console", (m) => { if (m.type() === "error") consoleErrors.push("[360] " + m.text().slice(0, 300)); });
    pageH.on("pageerror", (e) => pageErrors.push("[360] " + String(e).slice(0, 300)));
    await pageH.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    const frameH = pageH.frameLocator("iframe:visible");
    try {
      await frameH.locator("input").first().waitFor({ timeout: 60000 });
    } catch { /* handled by the checks below */ }
    await sleep(2000);
    // The desktop toggle lives inside the menu panel (rendered only when
    // the menu is open) — read it with the menu open, not on the bare page.
    await pageH.getByLabel("Menu").click().catch(() => {});
    await pageH.waitForSelector(".panel .menu-item", { timeout: 5000 }).catch(() => {});
    const mH = await pageH.evaluate(() => {
      const stage = document.querySelector(".scale-stage");
      const frameEl = document.querySelector(".content-frame");
      const iframe = Array.from(document.querySelectorAll(".content-frame iframe")).find((f) => f.style.display !== "none");
      const cs = frameEl ? getComputedStyle(frameEl) : null;
      const sr = stage ? stage.getBoundingClientRect() : null;
      const ir = iframe ? iframe.getBoundingClientRect() : null;
      let inner = null;
      try {
        if (iframe && iframe.contentDocument && iframe.contentDocument.documentElement) {
          inner = { innerWidth: iframe.contentWindow.innerWidth, scrollWidth: iframe.contentDocument.documentElement.scrollWidth };
        }
      } catch { inner = { error: "cross-origin" }; }
      return {
        docScrollWidth: document.documentElement.scrollWidth,
        togglePressed: (() => { const b = document.querySelector('[data-testid="desktop-mode-toggle"]'); return b ? b.getAttribute("aria-pressed") : null; })(),
        stageW: sr ? sr.width : null,
        iframeW: ir ? ir.width : null,
        transform: cs ? cs.transform : null,
        frameInlineWidth: frameEl ? frameEl.style.width : null,
        inner,
      };
    });
    console.log(`  [H] metrics: ${JSON.stringify(mH)}`);
    check("H1. desktop mode is ON at 360 px (toggle aria-pressed=true)", mH.togglePressed === "true", `aria-pressed=${mH.togglePressed}`);
    check("H2. 360 px desktop: 0 horizontal overflow (docScrollWidth <= 360)", mH.docScrollWidth <= 360, `docScrollWidth=${mH.docScrollWidth}`);
    check("H3. 360 px desktop: transform scale ≈ 360/1280", !!mH.transform && mH.transform.startsWith("matrix(0.281"), `transform=${mH.transform}`);
    check("H4. 360 px desktop: stage + iframe exactly viewport-wide", mH.stageW === 360 && mH.iframeW === 360, `stageW=${mH.stageW} iframeW=${mH.iframeW}`);
    check("H5. 360 px desktop: content inside iframe still lays out at 1280 px", !!(mH.inner && mH.inner.innerWidth === 1280), `innerW=${mH.inner && mH.inner.innerWidth}`);
    await ctxH.close();
  } finally {
    await browser.close();
  }

  // ================= Console / page errors =================
  console.log("\n[test] console errors collected: " + consoleErrors.length);
  consoleErrors.forEach((e) => console.log("  CONSOLE-ERROR: " + e));
  console.log("[test] page errors collected: " + pageErrors.length);
  pageErrors.forEach((e) => console.log("  PAGEERROR: " + e));
  const ours = consoleErrors.filter((e) => {
    const msg = e.replace(/^\[(strict|resize|pijar|360)\] /, "");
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
