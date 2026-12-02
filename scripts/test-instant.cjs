/**
 * Playwright gate for: instant / "SUPER DUPER INSTAN" (runbook §7, suite no. 9).
 *
 * Spec: ~/workspace/pijar-gate-runbook.md §7 + ~/workspace/pijar-reconcile-report.md §8.
 * Diharapkan: 12/12, exit 0, baris akhir ALL GREEN. TIDAK masuk total 325
 * (akuntansi beku run 9 untuk suite 1-8); dilaporkan terpisah sebagai
 * "325/325 + §4 LOLOS + §5 16/16 + §7 INSTANT 12/12".
 *
 * Runs against the ALREADY-RUNNING staging server (--base, default
 * http://localhost:3210). Unlike the older suites this script NEVER starts
 * a server itself: if --base does not answer 200 it FAILS fast, so it can
 * never start a server in the wrong tree. No real credentials anywhere:
 * the Pijar login form is only checked for presence, never filled or
 * submitted; the exam tab in I10 uses a dummy uuid and is only loaded,
 * never logged into.
 *
 * Playwright is NOT a repo dependency (package.json untouched): it is loaded
 * from an existing playwright-core install on this VM (another workspace's
 * node_modules, or PLAYWRIGHT_CORE_PATH, or a scratch install in /tmp/pw).
 * Never `npm install playwright` into the repo.
 *
 * What each check observes (all via staging + window.__prefetch):
 *  I1  SSR shell: GET / 200; <title>Pijar Sekolah</title>; preload
 *      /shim.js?v=<hash>; pre-paint script present; instant-skeleton >= 1 in SSR.
 *  I2  Skeleton gone: headless, instant-skeleton = 0 once content is ready (30 s).
 *  I3  Pre-paint vars: headless, --ip-scale set on <html> (non-empty). The
 *      pre-paint script is the ONLY writer of --ip-* on documentElement
 *      (React never setProperty's them — grep app/page.tsx), and it runs
 *      parser-blocking in <head>, so a non-empty inline value observed
 *      right after domcontentloaded proves it was set before hydration.
 *  I4  Login shows: iframe src contains __pijar_desktop=1; Pijar login form
 *      present (input[name="username"], 60 s).
 *  I5  Batch-1 toggle: click [data-testid="desktop-mode-toggle"] -> iframe
 *      src to __pijar_desktop=0; toast "Mode desktop nonaktif" read
 *      <= 1.5 s after the click (toast lives 1.8 s — never check after 2 s).
 *  I6  Gate: exam blocked. Type exam.pijarsekolah.id/cbt/<uuid> in the
 *      address bar -> NO staged tab after debounce (400 ms) + 2 s; a drop
 *      reason is recorded naming the exam block.
 *  I7  Gate: Pijar API blocked. Type the portal home path ->
 *      NO staged tab; drop reason contains blocked-api.
 *  I8  Gate: generic allowed. Type example.com -> staged tab APPEARS
 *      (staged: true); ready event in window.__prefetch <= 30 s.
 *  I9  Adopt staged: Enter on the generic draft -> the active tab IS the
 *      staged tab (same iframe element, no reload; adopted event).
 *  I10 Suspend while an exam tab is open: open an exam-relay tab (dummy
 *      uuid) -> type a generic URL -> NO staged tab while the exam tab
 *      is open. TIMING MATTERS: the dummy-uuid exam SPA boots, then (no
 *      token + unknown uuid) navigates its own location to the literal
 *      path "/undefined" ~7 s after navigation, and the parent maps that
 *      to tab.path "/undefined" — which is NOT an exam target, so the
 *      suspend gate stops engaging. A real exam (valid uuid + login)
 *      stays on the exam path. The generic URL is therefore typed
 *      IMMEDIATELY after the exam src commits (no settle sleep): the
 *      staging decision fires at the 400 ms debounce, well inside the
 *      ~7 s window. (A settle sleep + a slow src poll is what made the
 *      first self-run miss the window.)
 *  I11 Rebrand asset cache: GET /favicon.ico AND /pijar-logo.png ->
 *      Cache-Control exactly "public, max-age=86400, stale-while-revalidate=86400".
 *  I12 Shim hash consistency: v= in HTML / == v= in the relay login HTML ==
 *      the hash recorded by this run (I1). NEVER hardcoded in this script.
 *
 * Notes on the drop reasons (read lib/prefetch-safety.ts + app/page.tsx
 * stageForDraft before "fixing" these assertions):
 *  - A "dropped" event is only recorded when a staged tab EXISTS to drop
 *    (dropStaged() is a no-op otherwise). I6/I7 therefore stage a generic
 *    tab FIRST (setup, not a check) so the drop is observable at all.
 *  - I6: for a real exam URL the FIRST gate (isPrefetchable, lib/prefetch.ts)
 *    fires before classifyPrefetch, with reason "exam/cbt/asesmen — never
 *    speculatively fetched". The classifyPrefetch category "blocked-exam"
 *    is only reached by URLs that pass isPrefetchable (e.g. a generic page
 *    whose path contains an exam keyword). So the recorded drop reason for
 *    the exam URL names the exam block but does NOT contain the literal
 *    token "blocked-exam" — the check accepts either string and reports
 *    which one was observed. The behaviour under test (no speculative
 *    traffic to an exam URL) is what matters.
 *  - I7: the portal home path passes isPrefetchable and is stopped by the
 *    second gate, so its drop reason literally contains "blocked-api".
 *  - I10: navigating to the exam tab silently drops any staged tab
 *    (navigateActive filters staged tabs without recording an event), so
 *    the observable is the ABSENCE of a staged event while the exam tab
 *    is open — no drop reason is expected there.
 *
 * Usage: node scripts/test-instant.cjs [--base http://localhost:3210]
 */
const { execSync } = require("child_process");
const http = require("http");
const https = require("https");

const BASE = (process.argv.find((a) => a.startsWith("--base=")) || "--base=http://localhost:3210").slice(7);
const EXAM_UUID = "00000000-0000-4000-8000-000000000000";
const EXAM_URL_TEXT = `exam.pijarsekolah.id/cbt/${EXAM_UUID}`;
const PORTAL_HOME_TEXT = "siswa.pijarsekolah.id/smaspergcikinijakarta/beranda";
const GENERIC_TEXT = "example.com";
const STAGE_WAIT_MS = 2400; // debounce 400 ms + 2 s observation (runbook §7)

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

/** Plain HTTP(S) GET: { status, headers, body }. No fetch — works pre-browser. */
function httpGet(url) {
  return new Promise((resolve) => {
    const lib = url.startsWith("https:") ? https : http;
    const req = lib.get(url, { headers: { "user-agent": "pijar-instant-gate/1.0" } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", (e) => resolve({ status: 0, headers: {}, body: "", error: String(e) }));
    req.setTimeout(90000, () => { req.destroy(); resolve({ status: 0, headers: {}, body: "", error: "timeout 90s" }); });
  });
}

function serverUp() {
  return new Promise((resolve) => {
    http.get(BASE + "/", (res) => { res.resume(); resolve(res.statusCode === 200); })
      .on("error", () => resolve(false));
  });
}

/** Type text into the address bar WITHOUT pressing Enter (staging only). */
async function typeDraft(page, text) {
  const addr = page.locator(".addr-input");
  await addr.click();
  await addr.fill(text);
}

/** window.__prefetch snapshot (null until the app publishes it). */
async function prefetchState(page) {
  return page.evaluate(() => {
    const p = window.__prefetch;
    if (!p) return null;
    return { events: p.events || [], staged: p.staged || 0, adopted: p.adopted || 0, dropped: p.dropped || 0 };
  }).catch(() => null);
}

function eventsSince(state, markMs) {
  if (!state) return [];
  return state.events.filter((e) => e.at >= markMs);
}

function findEvent(events, type, keySubstr) {
  return events.find((e) => e.type === type && (!keySubstr || (e.key || "").includes(keySubstr)));
}

async function iframeCount(page) {
  return page.evaluate(() => document.querySelectorAll("iframe").length).catch(() => -1);
}

async function visibleIframeSrc(page) {
  // The ACTIVE tab's iframe is the only one both displayed AND visible:
  // the "warm" (last-active) tab is display:block + visibility:hidden
  // (.tab-inactive) and cold tabs are display:none (.tab-cold). A
  // display-only check returns the warm tab's src — wrong tab.
  return page.evaluate(() => {
    const f = Array.from(document.querySelectorAll("iframe")).find((el) => {
      const cs = getComputedStyle(el);
      return cs.display !== "none" && cs.visibility !== "hidden";
    });
    return f ? f.src : "";
  }).catch(() => "");
}

/** Wait until fn() returns a truthy value (poll 250 ms) or timeout. */
async function waitFor(fn, timeoutMs, label) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeoutMs) {
    try { last = await fn(); if (last) return last; } catch { /* retry */ }
    await sleep(250);
  }
  throw new Error(`timeout waiting for: ${label} (last=${JSON.stringify(last)})`);
}

(async () => {
  // ---- Server must already be up (this script never starts one). ----
  if (!(await serverUp())) {
    console.log(`[test] FAIL no server answering 200 at ${BASE} — start the staging server first (this script never starts one itself).`);
    process.exit(1);
  }
  console.log("[test] server up at " + BASE);

  // ================= I1. SSR shell (HTTP, no browser) =================
  const home = await httpGet(BASE + "/");
  const titleMatch = /<title>([^<]*)<\/title>/.exec(home.body);
  const title = titleMatch ? titleMatch[1] : "";
  const preloadMatch = /rel="preload"[^>]*\/shim\.js\?v=([0-9a-f]+)/.exec(home.body);
  const hashHome = preloadMatch ? preloadMatch[1] : "";
  const prePaint = home.body.includes("--ip-scale") && home.body.includes("pijar-web-public:tabs-v1");
  const skeletonCount = (home.body.match(/instant-skeleton/g) || []).length;
  check("I1. SSR shell: GET / 200, title Pijar Sekolah, shim preload, pre-paint script, skeleton >= 1",
    home.status === 200 && title === "Pijar Sekolah" && !!hashHome && prePaint && skeletonCount >= 1,
    `status=${home.status} title=${JSON.stringify(title)} shimHash=${hashHome || "(none)"} prePaint=${prePaint} skeletonMatches=${skeletonCount}`);

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  let loginSrc = "";
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });

    // ================= I3. Pre-paint vars (before hydration) =================
    // Read immediately after domcontentloaded: the pre-paint script is the
    // only writer of --ip-scale on <html> (see header comment).
    const ipScale = await page.evaluate(() => document.documentElement.style.getPropertyValue("--ip-scale")).catch(() => "");
    check("I3. pre-paint vars: --ip-scale set on <html> before hydration (non-empty)",
      typeof ipScale === "string" && ipScale.trim() !== "",
      `--ip-scale=${JSON.stringify(ipScale)}`);

    // ================= I2. Skeleton gone =================
    let skeletonGone = false;
    try {
      await page.waitForFunction(
        () => document.querySelectorAll('[data-testid="instant-skeleton"]').length === 0,
        null, { timeout: 30000 },
      );
      skeletonGone = true;
    } catch { skeletonGone = false; }
    const skeletonNow = await page.evaluate(() => document.querySelectorAll('[data-testid="instant-skeleton"]').length).catch(() => -1);
    check("I2. skeleton gone: instant-skeleton = 0 once content is ready (30 s)",
      skeletonGone, `skeletonNow=${skeletonNow}`);

    // ================= I4. Login shows =================
    const frame = page.frameLocator("iframe:visible");
    let loginOk = false;
    try {
      await frame.locator('form input[name="username"]').waitFor({ timeout: 60000 });
      loginOk = true;
    } catch { loginOk = false; }
    loginSrc = await visibleIframeSrc(page);
    check("I4. login shows: iframe src has __pijar_desktop=1, Pijar login form present",
      loginOk && loginSrc.includes("__pijar_desktop=1"),
      `loginForm=${loginOk} src=${loginSrc.slice(0, 120)}`);

    // ================= I5. Batch-1 toggle =================
    // Open the menu (the toggle lives inside it), click, and read the toast
    // IMMEDIATELY: it lives 1.8 s, so the toast poll must finish <= 1.5 s
    // after the click. Only then check the iframe src (reload takes longer).
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByTestId("desktop-mode-toggle").click();
    const clickAt = Date.now();
    let toastText = "";
    let toastMs = -1;
    for (let i = 0; i < 15 && Date.now() - clickAt <= 1500; i++) {
      toastText = await page.evaluate(() => {
        const el = document.querySelector(".copied-toast");
        return el ? el.textContent.trim() : "";
      }).catch(() => "");
      if (toastText.includes("Mode desktop nonaktif")) { toastMs = Date.now() - clickAt; break; }
      await sleep(100);
    }
    let srcAfterToggle = "";
    try {
      srcAfterToggle = await waitFor(async () => {
        const s = await visibleIframeSrc(page);
        return s.includes("__pijar_desktop=0") ? s : null;
      }, 15000, "iframe src __pijar_desktop=0");
    } catch { srcAfterToggle = await visibleIframeSrc(page); }
    check("I5. batch-1 toggle: iframe src -> __pijar_desktop=0, toast 'Mode desktop nonaktif' read <= 1.5 s after click",
      toastText.includes("Mode desktop nonaktif") && toastMs >= 0 && toastMs <= 1500 && srcAfterToggle.includes("__pijar_desktop=0"),
      `toast=${JSON.stringify(toastText)} toastMs=${toastMs} src=${srcAfterToggle.slice(0, 120)}`);

    // ---- Staging helpers for I6/I7/I8/I10 ----
    // Stage a generic tab first so a later drop is observable at all
    // (dropStaged records nothing when no staged tab exists). Returns the
    // staged key, or "" when staging itself failed (setup failure).
    async function stageGenericSetup(tag) {
      const mark = Date.now();
      await typeDraft(page, GENERIC_TEXT);
      try {
        const ev = await waitFor(async () => {
          const st = await prefetchState(page);
          return st ? findEvent(eventsSince(st, mark), "staged", "/web/example.com") : null;
        }, 10000, `${tag}: generic staged`);
        return ev.key;
      } catch {
        const st = await prefetchState(page);
        console.log(`  [${tag}] setup: generic staging did NOT produce a staged event (events=${JSON.stringify((st && st.events) || [])})`);
        return "";
      }
    }

    // ================= I6. Gate: exam blocked =================
    const iframesBeforeI6 = await iframeCount(page);
    const setupKeyI6 = await stageGenericSetup("I6");
    const markI6 = Date.now();
    await typeDraft(page, EXAM_URL_TEXT);
    await sleep(STAGE_WAIT_MS);
    const stI6 = await prefetchState(page);
    const evI6 = stI6 ? eventsSince(stI6, markI6) : [];
    const stagedExam = findEvent(evI6, "staged", "pijar-api/exam") || findEvent(evI6, "staged", "exam");
    const droppedI6 = evI6.filter((e) => e.type === "dropped").pop();
    // See header: the first gate's reason names the exam block without the
    // literal "blocked-exam" token; accept either.
    const dropReasonI6 = (droppedI6 && droppedI6.detail) || "";
    const reasonOkI6 = /blocked-exam/i.test(dropReasonI6) || /exam\/cbt\/asesmen/i.test(dropReasonI6);
    let iframesAfterI6 = await iframeCount(page);
    if (iframesAfterI6 !== iframesBeforeI6) {
      try {
        await waitFor(async () => (await iframeCount(page)) === iframesBeforeI6, 5000, "I6 iframe count back to baseline");
        iframesAfterI6 = await iframeCount(page);
      } catch { iframesAfterI6 = await iframeCount(page); }
    }
    check("I6. gate: exam URL typed -> NO staged tab after debounce + 2 s; drop reason names the exam block",
      setupKeyI6 !== "" && !stagedExam && !!droppedI6 && reasonOkI6 && iframesAfterI6 === iframesBeforeI6,
      `setupStaged=${!!setupKeyI6} stagedExam=${stagedExam ? stagedExam.key : "none"} dropped=${JSON.stringify(dropReasonI6)} literalBlockedExam=${/blocked-exam/i.test(dropReasonI6)} iframes=${iframesBeforeI6}->${iframesAfterI6}`);

    // ================= I7. Gate: Pijar API blocked =================
    const iframesBeforeI7 = await iframeCount(page);
    const setupKeyI7 = await stageGenericSetup("I7");
    const markI7 = Date.now();
    await typeDraft(page, PORTAL_HOME_TEXT);
    await sleep(STAGE_WAIT_MS);
    const stI7 = await prefetchState(page);
    const evI7 = stI7 ? eventsSince(stI7, markI7) : [];
    const stagedApi = findEvent(evI7, "staged", "beranda") || findEvent(evI7, "staged", "pijar/portal");
    const droppedI7 = evI7.filter((e) => e.type === "dropped").pop();
    const dropReasonI7 = (droppedI7 && droppedI7.detail) || "";
    let iframesAfterI7 = await iframeCount(page);
    if (iframesAfterI7 !== iframesBeforeI7) {
      try {
        await waitFor(async () => (await iframeCount(page)) === iframesBeforeI7, 5000, "I7 iframe count back to baseline");
        iframesAfterI7 = await iframeCount(page);
      } catch { iframesAfterI7 = await iframeCount(page); }
    }
    check("I7. gate: portal home path typed -> NO staged tab; drop reason contains blocked-api",
      setupKeyI7 !== "" && !stagedApi && !!droppedI7 && /blocked-api/i.test(dropReasonI7) && iframesAfterI7 === iframesBeforeI7,
      `setupStaged=${!!setupKeyI7} stagedApi=${stagedApi ? stagedApi.key : "none"} dropped=${JSON.stringify(dropReasonI7)} iframes=${iframesBeforeI7}->${iframesAfterI7}`);

    // ================= I8. Gate: generic allowed =================
    const markI8 = Date.now();
    await typeDraft(page, GENERIC_TEXT);
    let stagedKeyI8 = "";
    try {
      const ev = await waitFor(async () => {
        const st = await prefetchState(page);
        return st ? findEvent(eventsSince(st, markI8), "staged", "/web/example.com") : null;
      }, 10000, "I8: generic staged");
      stagedKeyI8 = ev.key;
    } catch { stagedKeyI8 = ""; }
    let readyMs = -1;
    if (stagedKeyI8) {
      const t0 = Date.now();
      try {
        await waitFor(async () => {
          const st = await prefetchState(page);
          if (!st) return null;
          return findEvent(eventsSince(st, markI8), "ready", stagedKeyI8) ? true : null;
        }, 30000, "I8: ready event for staged key");
        readyMs = Date.now() - t0;
      } catch { readyMs = -1; }
    }
    check("I8. gate: generic typed -> staged tab APPEARS (staged: true); ready event in window.__prefetch <= 30 s",
      stagedKeyI8 !== "" && readyMs >= 0 && readyMs <= 30000,
      `stagedKey=${stagedKeyI8 || "(none)"} readyMs=${readyMs}`);

    // ================= I9. Adopt staged =================
    // Mark the staged iframe element itself: adoption must activate THIS
    // element (no reload / remount). React tab ids are not exposed on
    // window, so same-element + adopted event is the observable equivalent.
    const markedSrc = await page.evaluate(() => {
      const f = Array.from(document.querySelectorAll("iframe")).find((el) => (el.src || "").includes("/web/example.com"));
      if (!f) return "";
      f.__instantStagedMark = "staged-example";
      return f.src;
    }).catch(() => "");
    await page.locator(".addr-input").click();
    await page.keyboard.press("Enter");
    await sleep(1500);
    const stI9 = await prefetchState(page);
    const adoptedEv = stI9 ? findEvent(stI9.events, "adopted", stagedKeyI8) : null;
    const markedState = await page.evaluate(() => {
      const f = Array.from(document.querySelectorAll("iframe")).find((el) => el.__instantStagedMark === "staged-example");
      if (!f) return { found: false };
      const cs = getComputedStyle(f);
      return { found: true, src: f.src, display: cs.display, visibility: cs.visibility };
    }).catch(() => ({ found: false }));
    const visibleSrcI9 = await visibleIframeSrc(page);
    check("I9. adopt staged: Enter on the generic draft -> active tab IS the staged tab (same iframe, no reload)",
      markedSrc !== "" && !!adoptedEv && markedState.found === true && markedState.display !== "none" && markedState.visibility !== "hidden" && visibleSrcI9.includes("/web/example.com"),
      `adopted=${adoptedEv ? adoptedEv.detail : "none"} markedVisible=${markedState.found && markedState.display !== "none" && markedState.visibility !== "hidden"} visibleSrc=${visibleSrcI9.slice(0, 100)}`);

    // ================= I10. Suspend while an exam tab is open =================
    // Open a NEW tab (menu -> Tab baru; its address bar is focused), type
    // the exam URL + Enter: explicit navigation, NOT gated — the active tab
    // becomes the exam tab. Then type a generic URL IMMEDIATELY (no settle
    // sleep — see the I10 header note: the dummy-uuid SPA rewrites its own
    // path to "/undefined" ~7 s after boot, after which the tab no longer
    // counts as an exam tab) and assert nothing stages.
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("button", { name: "Tab baru" }).first().click();
    await sleep(400);
    await typeDraft(page, EXAM_URL_TEXT);
    await page.keyboard.press("Enter");
    let examSrc = "";
    try {
      examSrc = await waitFor(async () => {
        const s = await visibleIframeSrc(page);
        return s.includes("pijar-api/exam") ? s : null;
      }, 30000, "I10: exam tab iframe src");
    } catch { examSrc = await visibleIframeSrc(page); }
    // Evidence the tab still counts as an exam tab at decision time: the
    // address pill must still show the exam URL (before the SPA's own
    // "/undefined" rewrite lands ~7 s after boot).
    const addrAtType = await page.locator(".addr-input").inputValue().catch(() => "");
    const iframesBeforeI10 = await iframeCount(page);
    const markI10 = Date.now();
    await typeDraft(page, GENERIC_TEXT);
    await sleep(STAGE_WAIT_MS);
    const stI10 = await prefetchState(page);
    const evI10 = stI10 ? eventsSince(stI10, markI10) : [];
    const stagedWhileExam = findEvent(evI10, "staged", "/web/example.com");
    const iframesAfterI10 = await iframeCount(page);
    check("I10. suspend: exam tab open -> generic typed -> NO staged tab while the exam tab is open",
      examSrc.includes("pijar-api/exam") && addrAtType.includes("exam.pijarsekolah.id/cbt") && !stagedWhileExam && iframesAfterI10 === iframesBeforeI10,
      `examSrc=${examSrc.slice(0, 110)} addrAtType=${addrAtType} stagedWhileExam=${stagedWhileExam ? stagedWhileExam.key : "none"} iframes=${iframesBeforeI10}->${iframesAfterI10}`);

    await ctx.close();
  } finally {
    await browser.close();
  }

  // ================= I11. Rebrand asset cache (HTTP) =================
  const EXPECTED_CC = "public, max-age=86400, stale-while-revalidate=86400";
  const fav = await httpGet(BASE + "/favicon.ico");
  const logo = await httpGet(BASE + "/pijar-logo.png");
  const favCC = fav.headers["cache-control"] || "";
  const logoCC = logo.headers["cache-control"] || "";
  check("I11. rebrand asset cache: /favicon.ico AND /pijar-logo.png Cache-Control exactly 'public, max-age=86400, stale-while-revalidate=86400'",
    fav.status === 200 && logo.status === 200 && favCC === EXPECTED_CC && logoCC === EXPECTED_CC,
    `favicon status=${fav.status} cc=${JSON.stringify(favCC)} logo status=${logo.status} cc=${JSON.stringify(logoCC)}`);

  // ================= I12. Shim hash consistency (HTTP) =================
  // Fetch the relay login HTML exactly as the iframe loaded it (src captured
  // in I4, before the toggle) and compare its shim v= with I1's hash.
  const loginUrl = loginSrc && loginSrc.startsWith("http") ? loginSrc : BASE + loginSrc;
  const loginHtml = loginSrc ? await httpGet(loginUrl) : { status: 0, headers: {}, body: "" };
  const loginHashMatch = /\/shim\.js\?v=([0-9a-f]+)/.exec(loginHtml.body);
  const hashLogin = loginHashMatch ? loginHashMatch[1] : "";
  check("I12. shim hash consistency: v= in HTML / == v= in relay login HTML == hash recorded this run (not hardcoded)",
    !!hashHome && !!hashLogin && hashHome === hashLogin,
    `vHome=${hashHome || "(none)"} vLogin=${hashLogin || "(none)"} loginStatus=${loginHtml.status} loginUrl=${loginUrl.slice(0, 110)}`);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n[test] ${results.length - failed.length}/${results.length} checks passed, ${failed.length} failed.`);
  if (failed.length) { failed.forEach((r) => console.log("  FAILED: " + r.name + " — " + r.detail)); process.exit(1); }
  console.log("[test] ALL GREEN");
})().catch((e) => { console.error("[test] FATAL", e); process.exit(1); });
