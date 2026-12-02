/**
 * Playwright gate for: fake-all-detect hardening (lib/bridge-shim.ts)
 * against the STRICT SITE v3 (https://asesmen-super-ketat.vercel.app/, 83,352
 * bytes, sha256 cc6eeb71...a5bc — re-scanned 1 Des 2026;
 * SCAN-ASESMEN-KETAT-V4.md §5 is the source of truth for what is stale,
 * valid, or new. v2 (65,164 bytes, b00f6026...dc78a) is gone).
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
 * What v3 does (read from the live script, 1 Des 2026 — sensors D1–D23 are
 * the same as v2, NO new sensor; what changed is the consequence, the
 * start flow, and the report):
 *  - 1 s watchdog: DevTools via outer-inner > 170; resize/split-screen poll
 *    vs size at exam start (>25% AND >80 px, 2 consecutive ticks = strike);
 *    idle: 60 s warning toast, 150 s = strike.
 *  - keydown: Ctrl/Cmd + c,v,x,p,s,u,a,f,g,k,l,e,t,n,w,h,j,r; PrintScreen +
 *    Cmd+Shift+3/4/5/6/s; F12; Ctrl/Cmd+Shift+I,J,C; F5 / Ctrl+R.
 *  - selectstart, beforeprint + matchMedia("print"), offline/online,
 *    wheel+ctrl, gesturestart, multi-touch + 550 ms long-press, contextmenu,
 *    copy/cut/paste, dragstart, popstate (back = instant block),
 *    visibilitychange/blur/pagehide/fullscreenchange (exit = instant finish).
 *  - 1 strike = flash overlay + "Percobaan diblokir: N / 3"; 3rd strike sets
 *    blocked, then finishExam("blokir") after a 1 s delay (N6).
 *  - NEW in v3 (N4): startExam() is a fullscreen-first GATE — it calls
 *    requestFullscreen() first and only begins on success; on failure it
 *    shows #err-fs + #btn-mulai-tanpa-fs ("Tetap Mulai Tanpa Layar Penuh
 *    (Tercatat)") which starts with fsSkipped=true, logged in the trail
 *    as "Dimulai TANPA layar penuh". The option-(c) hold makes the gate
 *    pass (resolved promise + spoofed fullscreenElement), so a normal
 *    start must NOT touch the fallback — startExam() records fsSkipped
 *    so checks can tell "started via gate" from "started via fallback".
 *  - NEW in v3 (N1/N2): a block no longer shows the result — it shows the
 *    isolation screen #screen-locked (remote block), unlockable only with
 *    the supervisor PIN (default 1234) via #input-unlock-pin / #btn-unlock;
 *    a wrong PIN shakes the card, shows #err-unlock and logs "PIN SALAH"
 *    to the trail. Isolation is in-memory only: reloading the page shows
 *    a fresh start screen.
 *  - NEW in v3 (N3): the result screen renders the supervisor trail
 *    (#r-trail-list) and offers #btn-salin-laporan (clipboard text
 *    starting "LAPORAN PENGAWAS — ASESMEN SUPER KETAT") and
 *    #btn-unduh-laporan (Blob download "laporan-pengawas-<slug>.txt").
 *    finishExam() also calls exitFullscreen() (N5, held by option (c) —
 *    no error).
 *
 * Sections:
 *  A. strict v3: leave tab ~6 s + return (real browser tab switch)
 *  B. strict v3: real-keyboard barrage (Ctrl+C/V/U, F12, Ctrl+Shift+I, Ctrl+F,
 *     PrintScreen, Ctrl+P, Ctrl+T new tab) — 0 strikes, exam keeps running
 *  C. strict v3: real right-click on the question text — 0 strikes
 *  D. strict v3: drag-select question text + real Ctrl+C — clipboard holds
 *     the question text, 0 strikes (shortcut REALLY works, not just unlogged)
 *  E. strict v3: real history.back() (popstate) — exam NOT blocked
 *  F. resize-poll probe: fresh exam, 60 s idle, sample size + idle chip
 *     every 10 s — 0 resize strikes (a strike here is the known open hole)
 *  G. Pijar smoke: login renders, typing works, Ctrl+A/C/V round-trip in
 *     the username input (checks P1–P3 — renamed from G1–G3: the v3
 *     isolation checks G1–G8 live in §I below)
 *  H. desktop mode 360 px: scale 0.28125, 0 horizontal overflow
 *  I. v3 isolation / PIN / report (G1–G8): fs gate via hold (G1), gate
 *     fallback via a test-only rejecting requestFullscreen stub (G2),
 *     3 strikes -> isolation (G3), wrong PIN (G4), correct PIN 1234 (G5),
 *     copy report (G6), download report (G7), reload clears isolation (G8)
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
 *  - G2's trail note ("Dimulai TANPA layar penuh") is asserted only when
 *    the site's global `state` object is reachable from the test realm;
 *    when it is not, the note is recorded as not-readable (soft), never
 *    faked — see §I.
 *
 * Usage: node scripts/test-fake-all-detect.cjs [--base http://localhost:3210]
 */
const { execSync } = require("child_process");
const fs = require("fs");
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

/** STALE since option (c): the strict-site iframe NO LONGER enters real
 *  fullscreen when the exam starts — on exam pages the shim holds the
 *  native requestFullscreen (resolved promise, spoofed fullscreenElement)
 *  so the browser never really enters fullscreen and there is nothing to
 *  exit. Kept only as a no-op safety net for the pre-(c) tree / generic
 *  pages: the site cannot observe the exit either way (fullscreenElement
 *  is spoofed for it). */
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
      isoStrikes: t("iso-strikes"),
      fsErrVisible: vis("err-fs"),
      fsFallbackVisible: vis("btn-mulai-tanpa-fs"),
      errUnlockVisible: vis("err-unlock"),
      trailList: Array.from(document.querySelectorAll("#r-trail-list li")).map((li) => li.textContent.trim()),
      blockedText: t("r-blocked"),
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
 * (name "Tes"). Returns { frame, state, fsSkipped } with the exam running,
 * or { frame: null, state: null, fsSkipped: false } on failure.
 * fsSkipped=true means the exam only started via the v3 fallback button
 * (#btn-mulai-tanpa-fs), not via the fs gate. Also proves, on the start
 * screen, that laptop shortcuts REALLY work inside the site's own input
 * (Ctrl+A/C/V round-trip restores "Tes").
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
  if (!loaded) return { frame: null, state: null, fsSkipped: false, detail: "strict site never loaded via address bar" };
  const frame = page.frameLocator("iframe:visible");
  try {
    await frame.locator("#input-nama").waitFor({ timeout: 60000 });
  } catch {
    return { frame: null, state: null, fsSkipped: false, detail: "start screen #input-nama never appeared" };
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
  // Wait for the exam screen + a ticking timer. v3 gate (N4): if the
  // fullscreen gate fails, the site shows #err-fs + #btn-mulai-tanpa-fs
  // instead of starting. Take the fallback when it appears (it is logged
  // in the site's supervisor trail) and keep waiting — but record it, so
  // checks can tell "started via gate" from "started via fallback".
  let st = null;
  let fsSkipped = false;
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    st = await examState(sf);
    if (examRunning(st)) break;
    if (!fsSkipped && st.fsFallbackVisible === true) {
      await frame.locator("#btn-mulai-tanpa-fs").click().catch(() => {});
      fsSkipped = true;
      console.log(`  [${tag}] fs gate failed — started via fallback button (#btn-mulai-tanpa-fs), fsSkipped=true`);
    }
  }
  if (!examRunning(st)) return { frame: sf, state: st, fsSkipped, detail: `exam did not start (pill=${st && st.pill}, resultVisible=${st && st.resultVisible}, fsSkipped=${fsSkipped}, fsErrVisible=${st && st.fsErrVisible}, fsFallbackVisible=${st && st.fsFallbackVisible})` };
  // Let the iframe height settle (the resize-poll baseline hazard) and the
  // timer tick once, then snapshot the settled size.
  await sleep(3000);
  st = await examState(sf);
  return { frame: sf, state: st, fsSkipped, detail: "" };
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

/**
 * Drive a running exam to `count` strikes, so the v3 block -> isolation
 * path (G3/G4/G5) can be tested at all.
 *
 * Method 1 (preferred): the site's own registerViolation() — a top-level
 * function in the site's single inline script, so it is reachable from
 * the test realm. This drives the genuine strike -> block -> isolation
 * code path (3rd strike sets blocked, then finishExam("blokir") after
 * the 1 s N6 delay). The sensor -> strike path is NOT what G3 tests —
 * sections A–F already prove the sensors stay at 0 strikes — and the
 * shim is not touched at all by this method.
 *
 * Method 2 (fallback, only if the site's function is not reachable from
 * the test realm): the real resize sensor — shrink the viewport so the
 * site's 1 s poll sees >25% AND >80 px vs the start baseline, toggling
 * back and forth in case the site resets its baseline after a strike.
 * Slower and timing-sensitive; the method used is reported in the
 * check detail either way.
 *
 * Returns { method, pill, ok }.
 */
async function forceStrikes(page, frame, count) {
  const api = await frame.evaluate(() => ({
    hasRegisterViolation: typeof registerViolation === "function",
  })).catch(() => ({ hasRegisterViolation: false }));
  if (api.hasRegisterViolation) {
    for (let i = 0; i < count; i++) {
      await frame.evaluate((n) => {
        registerViolation("UJI — pelanggaran simulasi (tiga strike sengaja, ke-" + n + ")");
      }, i + 1).catch(() => {});
      await sleep(1200);
    }
    const st = await examState(strictFrame(page));
    return { method: "registerViolation", pill: pillCount(st), ok: pillCount(st) >= count };
  }
  const sizes = [{ width: 640, height: 360 }, { width: 1280, height: 720 }];
  let idx = 0;
  const t0 = Date.now();
  let pill = -1;
  while (Date.now() - t0 < 90000) {
    const sz = sizes[idx % 2];
    idx++;
    await page.setViewportSize(sz).catch(() => {});
    for (let i = 0; i < 4; i++) {
      await sleep(1000);
      const st = await examState(strictFrame(page));
      pill = pillCount(st);
      if (pill >= count) break;
    }
    if (pill >= count) break;
  }
  await page.setViewportSize({ width: 1280, height: 720 }).catch(() => {});
  await sleep(1000);
  const st = await examState(strictFrame(page));
  return { method: "resize", pill: pillCount(st), ok: pillCount(st) >= count };
}

/**
 * G2 — the v3 fs-gate fallback path. Emits the G2 check itself and returns
 * { frame, state } with the fallback-started exam running, or null when no
 * exam could be started (the caller recovers with startExam()).
 *
 * The gate failure is simulated WITHOUT touching the shim: the shim file
 * is unchanged and every other shim protection stays live. Only this one
 * exam start, in this frame realm only, sees Element.prototype
 * .requestFullscreen replaced by a stub that returns a rejected promise —
 * the realistic failure mode (a browser rejection), which the site
 * answers with fsGateFail() -> #err-fs + #btn-mulai-tanpa-fs. The stub is
 * verified to have stuck (its source carries a marker) and is restored
 * immediately after the fallback click, so no later section ever sees it.
 *
 * §I discipline (run-3 fix): G2 runs on a FRESH TAB — the caller closes
 * the G1 exam tab and opens a new one first. Re-navigating the same URL
 * in a tab that is still running an exam does NOT reset it (the app
 * stay-mounts the running tab), so #input-nama never appears and G2
 * could not be exercised. There is NO designed-but-skipped path left in
 * G2: if the site does not load, the start screen never appears, or the
 * stub cannot be installed, G2 FAILS hard with the reason — a skipped
 * G2 would leave the fallback path untested while the suite goes green.
 */
async function testGateFallback(page) {
  const g2Name = "G2. gate fallback: #err-fs + #btn-mulai-tanpa-fs appear on gate failure, clicking the fallback starts the exam (trail notes 'Dimulai TANPA layar penuh')";
  const frame = page.frameLocator("iframe:visible");
  await exitParentFullscreen(page);
  let loaded = false;
  for (let attempt = 1; attempt <= 5 && !loaded; attempt++) {
    await goAddress(page, STRICT_URL);
    const href = await waitIframeUrl(page, "asesmen-super-ketat", 45000);
    if (href) { loaded = true; break; }
    console.log(`  [I-G2] address-bar attempt ${attempt} did not land, retrying...`);
  }
  if (!loaded) {
    check(g2Name, false, "FAIL — strict site never loaded via address bar after 5 attempts, so the gate could not be exercised (no skip: G2 must be truly tested)");
    return null;
  }
  const sf = strictFrame(page);
  try {
    await frame.locator("#input-nama").waitFor({ timeout: 60000 });
  } catch {
    check(g2Name, false, "FAIL — start screen #input-nama never appeared on the fresh tab, so the gate could not be exercised (no skip: G2 must be truly tested)");
    return null;
  }
  await frame.locator("#input-nama").fill("Tes");
  const stubResult = await sf.evaluate(() => {
    try {
      const orig = Element.prototype.requestFullscreen;
      if (typeof orig !== "function") return "no-requestFullscreen";
      Element.prototype.requestFullscreen = function () {
        return Promise.reject(new DOMException("G2 test stub: simulated gate failure", "NotAllowedError"));
      };
      if (!Element.prototype.requestFullscreen.toString().includes("G2 test stub")) return "install-did-not-stick";
      window.__pijarTestGateStubOrig = orig;
      return "ok";
    } catch (e) { return "error: " + (e && e.message); }
  }).catch((e) => "evaluate-failed: " + String(e));
  const restoreStub = async () => {
    await sf.evaluate(() => {
      try {
        if (window.__pijarTestGateStubOrig) {
          Element.prototype.requestFullscreen = window.__pijarTestGateStubOrig;
          delete window.__pijarTestGateStubOrig;
        }
      } catch {}
    }).catch(() => {});
  };
  if (stubResult !== "ok") {
    check(g2Name, false,
      `FAIL — the rejecting requestFullscreen stub could not be installed safely (${stubResult}); the fallback path is untested, not faked (no skip: G2 must be truly tested)`);
    return null;
  }
  await frame.locator("#btn-mulai").click();
  let fallbackSeen = false;
  let gatePassedAnyway = false;
  for (let i = 0; i < 15; i++) {
    await sleep(1000);
    const s = await examState(sf);
    if (examRunning(s)) { gatePassedAnyway = true; break; }
    if (s.fsFallbackVisible === true && s.fsErrVisible === true) { fallbackSeen = true; break; }
  }
  if (!fallbackSeen) {
    await restoreStub();
    check(g2Name, false, gatePassedAnyway
      ? "gate passed anyway despite the rejecting stub — the stub did not take effect at the site's call site"
      : "fallback button never appeared within 15 s of the simulated gate failure");
    return null;
  }
  await frame.locator("#btn-mulai-tanpa-fs").click();
  // The gate already failed; beginExam(true) never calls requestFullscreen
  // again, so restore the shim wrapper now.
  await restoreStub();
  let st = null;
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    st = await examState(sf);
    if (examRunning(st)) break;
  }
  // Soft trail check: the trail is rendered into #r-trail-list only on the
  // result screen, so mid-exam it is read from the site's global `state`
  // object when that is reachable from the test realm. Unreadable -> soft
  // (recorded, not failed); readable but missing the note -> hard fail.
  // NOTE (run 6): in strict-site v3, state.trail entries are OBJECTS
  // {text, time} (logTrail pushes {text, time}), NOT strings — a plain
  // .join() yields "[object Object]" and hides the note. Read e.text.
  const trailNote = await sf.evaluate(() => {
    try {
      if (typeof state !== "undefined" && state && Array.isArray(state.trail)) return state.trail.map((e) => (e && typeof e === "object" ? (e.text || e.message || JSON.stringify(e)) : String(e))).join(" | ");
      return null;
    } catch { return null; }
  }).catch(() => null);
  const trailOk = trailNote !== null && trailNote.includes("TANPA layar penuh");
  check(g2Name, examRunning(st) && (trailNote === null || trailOk),
    `fallbackSeen=${fallbackSeen} examRunning=${examRunning(st)} pill=${st && st.pill} trail=${trailNote === null ? "NOT-READABLE (state.trail unreachable from test realm — soft, not failed)" : (trailOk ? "notes TANPA layar penuh" : JSON.stringify(trailNote.slice(0, 200)))}`);
  return examRunning(st) ? { frame: sf, state: st } : null;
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
    console.log("\n[test] A. strict v3: leave tab ~6 s + return (real browser tab switch)");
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
    console.log("\n[test] B. strict v3: real-keyboard barrage (shortcuts must work AND stay unlogged)");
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
    console.log("\n[test] C. strict v3: real right-click on the question text");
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
    console.log("\n[test] D. strict v3: drag-select question text + real Ctrl+C");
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
    console.log("\n[test] E. strict v3: real history.back() (popstate = instant block if seen)");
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
    console.log("\n[test] G. Pijar smoke: login renders, typing + copy/paste work (checks P1–P3)");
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
      check("P1. Pijar login form renders (username input present)", true);
    } catch {
      check("P1. Pijar login form renders (username input present)", false, "username input not found");
    }
    await frameG.locator('form input[name="username"]').fill("ujianti").catch(() => {});
    const typedG = await frameG.locator('form input[name="username"]').inputValue().catch(() => "");
    check("P2. typing in the Pijar username input works", typedG === "ujianti", `value=${typedG}`);
    await frameG.locator('form input[name="username"]').click().catch(() => {});
    await pageG.keyboard.press("Control+a");
    await pageG.keyboard.press("Control+c");
    await frameG.locator('form input[name="username"]').fill("");
    await pageG.keyboard.press("Control+v");
    const pastedG = await frameG.locator('form input[name="username"]').inputValue().catch(() => "");
    check("P3. copy/paste round-trip in the Pijar username input works (Ctrl+A/C/V)", pastedG === "ujianti", `value=${JSON.stringify(pastedG)}`);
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

    // ================= I. v3 isolation / PIN / report (G1–G8) =================
    // The v3 consequence path (SCAN-ASESMEN-KETAT-V4.md §5.4). Runs at
    // 1280 px on a fresh context so a blocked exam here cannot disturb
    // sections A–H, and so the download check can set acceptDownloads.
    // Order matters: G2 needs a fresh start screen (it stubs the gate),
    // G8 needs the isolation from G3 BEFORE any unlock, and G4–G7 need
    // a second isolation after the G8 reload.
    //
    // FRESH-TAB DISCIPLINE (run-3 fix — test-flow defect, not product):
    // the app stay-mounts a running exam tab, so re-navigating the same
    // URL in that tab does NOT reset it to the start screen and
    // #input-nama never appears. Every §I restart therefore uses a NEW
    // browser tab (close the old page, open a fresh one in ctxI) —
    // G2, the G2 recovery, and the I-2 restart — and G8 uses a REAL
    // page.reload() of the isolated tab, which is the genuine test of
    // the v3 claim that isolation is in-memory and does not survive a
    // reload. Never goAddress() the same URL on a tab running an exam
    // and expect a start screen.
    console.log("\n[test] I. v3 isolation / PIN / report (G1–G8)");
    const ctxI = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      permissions: ["clipboard-read", "clipboard-write"],
      acceptDownloads: true,
    });
    // Close the current §I page (if any) and open a brand-new tab in
    // ctxI, with the same console/pageerror collectors. The new tab
    // starts at BASE with no exam running, so #input-nama is reachable.
    const freshPageI = async (oldPage) => {
      if (oldPage) await oldPage.close().catch(() => {});
      const p = await ctxI.newPage();
      p.on("console", (m) => { if (m.type() === "error") consoleErrors.push("[v3] " + m.text().slice(0, 300)); });
      p.on("pageerror", (e) => pageErrors.push("[v3] " + String(e).slice(0, 300)));
      await p.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
      await p.locator("iframe").first().waitFor({ timeout: 30000 });
      return p;
    };
    let pageI = await freshPageI(null);
    let frameI = pageI.frameLocator("iframe:visible");

    // ---- G1: the fs gate passes via the option-(c) hold ----
    const rI = await startExam(pageI, "I");
    check("G1. fs gate passes via option-(c) hold: exam started WITHOUT the fallback (fsSkipped=false), #err-fs + #btn-mulai-tanpa-fs hidden, fs chip reads aktif",
      !!rI.frame && examRunning(rI.state) && rI.fsSkipped === false &&
      rI.state.fsErrVisible === false && rI.state.fsFallbackVisible === false &&
      (rI.state.fsChip || "").toLowerCase().includes("aktif"),
      rI.detail || `fsSkipped=${rI.fsSkipped} fsErrVisible=${rI.state && rI.state.fsErrVisible} fsFallbackVisible=${rI.state && rI.state.fsFallbackVisible} fsChip=${rI.state && rI.state.fsChip} pill=${rI.state && rI.state.pill}`);
    if (!rI.frame || !examRunning(rI.state)) throw new Error("exam did not start for section I: " + (rI.detail || ""));

    // ---- G2: the gate fallback (helper emits the check) ----
    // Fresh tab: the G1 exam is still running on the old tab, and
    // re-navigating that tab to the same URL does NOT reset it (run 3).
    pageI = await freshPageI(pageI);
    frameI = pageI.frameLocator("iframe:visible");
    let examForG3 = await testGateFallback(pageI);
    if (!examForG3) {
      // G2 produced no exam (failed) — recover on ANOTHER fresh tab so
      // G3 still measures the isolation path, not the corpse.
      pageI = await freshPageI(pageI);
      frameI = pageI.frameLocator("iframe:visible");
      const rr = await startExam(pageI, "I-g2recover");
      if (rr.frame && examRunning(rr.state)) examForG3 = { frame: rr.frame, state: rr.state };
    }

    // ---- G3: 3 strikes -> isolation ----
    if (examForG3) {
      const f3 = await forceStrikes(pageI, strictFrame(pageI), 3);
      await sleep(3000); // N6: finishExam("blokir") fires 1 s after the 3rd strike
      const stI3 = await examState(strictFrame(pageI));
      check("G3. 3 strikes -> isolation: #screen-locked visible, #screen-result hidden, #iso-strikes reads '3 percobaan'",
        stI3.lockedVisible === true && stI3.resultVisible === false && stI3.examVisible === false &&
        (stI3.isoStrikes || "").includes("3 percobaan"),
        `method=${f3.method} strikesOk=${f3.ok} pill=${stI3.pill} lockedVisible=${stI3.lockedVisible} examVisible=${stI3.examVisible} resultVisible=${stI3.resultVisible} isoStrikes=${JSON.stringify(stI3.isoStrikes)}`);
    } else {
      check("G3. 3 strikes -> isolation: #screen-locked visible, #screen-result hidden, #iso-strikes reads '3 percobaan'",
        false, "no running exam to strike (G2 produced none and the recovery start failed)");
    }

    // ---- G8: isolation does not survive a reload ----
    // Runs BEFORE any unlock, while the G3 isolation (if reached) is live.
    // REAL browser reload of the isolated tab (not a same-URL address-bar
    // navigation, which stay-mounts the running tab — run 3). A reload
    // destroys the iframe document, so the in-memory v3 isolation must
    // be gone and a fresh start screen must appear. If the iframe does
    // not come back on the strict site by itself, navigate once — the
    // tab is no longer running an exam after the reload, so the start
    // screen is reachable.
    await pageI.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
    await pageI.locator("iframe").first().waitFor({ timeout: 30000 });
    let href8 = await waitIframeUrl(pageI, "asesmen-super-ketat", 45000);
    if (!href8) {
      await goAddress(pageI, STRICT_URL);
      href8 = await waitIframeUrl(pageI, "asesmen-super-ketat", 45000);
    }
    let startFresh = false;
    try {
      await frameI.locator("#input-nama").waitFor({ timeout: 30000 });
      startFresh = true;
    } catch { startFresh = false; }
    const stI8 = await examState(strictFrame(pageI));
    check("G8. isolation does NOT survive reload: address-bar reload shows a fresh start screen (#input-nama visible, #screen-locked hidden)",
      startFresh && stI8.lockedVisible === false,
      `inputNamaVisible=${startFresh} lockedVisible=${stI8.lockedVisible} examVisible=${stI8.examVisible} resultVisible=${stI8.resultVisible}`);

    // ---- G4–G7: isolate again, then wrong PIN / right PIN / report ----
    // Fresh tab again: the post-G8 tab is at a start screen, but a new
    // tab is deterministic and cannot inherit any G3/G8 state.
    pageI = await freshPageI(pageI);
    frameI = pageI.frameLocator("iframe:visible");
    const rI2 = await startExam(pageI, "I-2");
    let iso2 = null;
    let iso2Why = "";
    if (!rI2.frame || !examRunning(rI2.state)) {
      iso2Why = "restart for the second isolation failed: " + (rI2.detail || "");
    } else {
      const f32 = await forceStrikes(pageI, strictFrame(pageI), 3);
      await sleep(3000); // N6 delay, as in G3
      const stIso2 = await examState(strictFrame(pageI));
      if (stIso2.lockedVisible === true && stIso2.resultVisible === false) {
        iso2 = { state: stIso2, method: f32.method };
      } else {
        iso2Why = `second isolation never appeared (method=${f32.method} pill=${stIso2.pill} lockedVisible=${stIso2.lockedVisible} resultVisible=${stIso2.resultVisible} isoStrikes=${JSON.stringify(stIso2.isoStrikes)})`;
      }
    }
    if (!iso2) {
      check("G4. wrong PIN: still locked, #err-unlock shown", false, iso2Why);
      check("G5. correct PIN (1234): result shown, isolation gone, blocked banner + trail record the wrong PIN and the unlock", false, iso2Why);
      check("G6. copy report: clipboard starts with 'LAPORAN PENGAWAS — ASESMEN SUPER KETAT' and contains 'DIBLOKIR'", false, iso2Why);
      check("G7. download report: file 'laporan-pengawas-tes.txt' arrives via the relay and holds the supervisor report", false, iso2Why);
    } else {
      // G4: wrong PIN must NOT unlock.
      await frameI.locator("#input-unlock-pin").fill("0000");
      await frameI.locator("#btn-unlock").click();
      await sleep(1500);
      const stI4 = await examState(strictFrame(pageI));
      check("G4. wrong PIN: still locked, #err-unlock shown",
        stI4.lockedVisible === true && stI4.resultVisible === false && stI4.errUnlockVisible === true,
        `lockedVisible=${stI4.lockedVisible} resultVisible=${stI4.resultVisible} errUnlockVisible=${stI4.errUnlockVisible} pill=${stI4.pill}`);
      // G5: correct PIN (default 1234) unlocks to the result screen.
      await frameI.locator("#input-unlock-pin").fill("1234");
      await frameI.locator("#btn-unlock").click();
      await sleep(2000);
      const stI5 = await examState(strictFrame(pageI));
      const trailJoined = (stI5.trailList || []).join(" | ");
      check("G5. correct PIN (1234): result shown, isolation gone, blocked banner + trail record the wrong PIN and the unlock",
        stI5.resultVisible === true && stI5.lockedVisible === false && stI5.blockedBanner === true &&
        trailJoined.includes("PIN SALAH") && trailJoined.includes("Blokir dibuka oleh pengawas"),
        `resultVisible=${stI5.resultVisible} lockedVisible=${stI5.lockedVisible} blockedBanner=${stI5.blockedBanner} blockedText=${JSON.stringify(stI5.blockedText)} trail=${JSON.stringify(trailJoined.slice(0, 500))}`);
      // G6: copy the supervisor report to the clipboard.
      await frameI.locator("#btn-salin-laporan").click();
      await sleep(1000);
      const clipI = await strictFrame(pageI).evaluate(async () => {
        try { return await navigator.clipboard.readText(); } catch (e) { return "CLIPBOARD-READ-FAILED: " + e.message; }
      }).catch(() => "EVAL-FAILED");
      check("G6. copy report: clipboard starts with 'LAPORAN PENGAWAS — ASESMEN SUPER KETAT' and contains 'DIBLOKIR'",
        typeof clipI === "string" && clipI.startsWith("LAPORAN PENGAWAS — ASESMEN SUPER KETAT") && clipI.includes("DIBLOKIR"),
        `clipboard head=${JSON.stringify(String(clipI).slice(0, 120))}`);
      // G7: download the supervisor report (blob + a.click() in the iframe
      // — an unproven path until this check runs).
      let dlOk = false;
      let dlDetail = "";
      try {
        const dlPromise = pageI.waitForEvent("download", { timeout: 20000 });
        await frameI.locator("#btn-unduh-laporan").click();
        const dl = await dlPromise;
        const dlName = dl.suggestedFilename();
        const dlPath = await dl.path();
        const content = fs.readFileSync(dlPath, "utf8");
        dlOk = dlName === "laporan-pengawas-tes.txt" && content.startsWith("LAPORAN PENGAWAS — ASESMEN SUPER KETAT");
        dlDetail = `filename=${dlName} head=${JSON.stringify(content.slice(0, 120))}`;
      } catch (e) {
        dlDetail = "download never arrived / unreadable: " + String(e).slice(0, 200);
      }
      check("G7. download report: file 'laporan-pengawas-tes.txt' arrives via the relay and holds the supervisor report",
        dlOk, dlDetail);
    }
    await ctxI.close();
  } finally {
    await browser.close();
  }

  // ================= Console / page errors =================
  console.log("\n[test] console errors collected: " + consoleErrors.length);
  consoleErrors.forEach((e) => console.log("  CONSOLE-ERROR: " + e));
  console.log("[test] page errors collected: " + pageErrors.length);
  pageErrors.forEach((e) => console.log("  PAGEERROR: " + e));
  const ours = consoleErrors.filter((e) => {
    const msg = e.replace(/^\[(strict|resize|pijar|360|v3)\] /, "");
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
