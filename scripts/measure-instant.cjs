/**
 * Instant-speed measurement harness for the Pijar public web proxy.
 *
 * BASELINE tool for the "SUPER DUPER INSTAN" request (1 Des 2026, 22:32 WIB).
 * Runs against a PRISTINE copy of the tree (HEAD 3227b7a3) in
 * ~/workspace/pijar-instant-measure — never against the main tree, which a
 * merge-verification agent owns right now. This file + INSTANT-BASELINE.md
 * are the only additions to the copy.
 *
 * Measures click -> content visible (ms) for each path, 3 runs each,
 * reporting median + range (min-max). No credentials are ever typed or
 * submitted; the Pijar login form is only waited on / clicked around.
 *
 * Paths:
 *  (a) initial load -> Pijar login input visible (cold fresh context +
 *      warm outer reload)
 *  (b) new tab -> generic link (example.com, en.wikipedia.org/wiki/Jakarta)
 *  (c) tab switch (Login <-> example.com) via the tab switcher
 *  (d) portal navigation WITHOUT login: click "Lupa Password?" in the login
 *      page, and address-bar navigation to /smaspergcikinijakarta/nilai
 *      (expected: redirect back to login). Clicking "Nilai" AFTER login is
 *      recorded as NEEDS LOGIN — it cannot be measured without credentials.
 *  (e) desktop mode at 360 px viewport: login load + generic link load
 *  (f) back / forward inside the iframe history (there is NO back/forward
 *      button in the app UI, so this uses the iframe's own history API —
 *      the honest equivalent of what a user can do inside the page)
 *
 * Also records raw-HTTP upstream timings (login HTML + main bundle via the
 * proxy) so upstream variance is visible next to the browser numbers.
 *
 * Usage: node scripts/measure-instant.cjs [--base http://localhost:3150]
 *        [--out /path/to/INSTANT-BASELINE.json] [--only=a,b,f]
 *        (--only re-runs just those paths and merges into the existing
 *        OUT file, keeping the other paths' earlier numbers.)
 * The server is built + started automatically if not already up
 * (`npm run build` then `npm start -p <port>` in this copy).
 */
const { spawn, execSync } = require("child_process");
const fs = require("fs");
const http = require("http");
const path = require("path");

const BASE = (process.argv.find((a) => a.startsWith("--base=")) || "--base=http://localhost:3150").slice(7);
const OUT = (process.argv.find((a) => a.startsWith("--out=")) || "--out=").slice(6)
  || path.join(__dirname, "..", "INSTANT-BASELINE.json");
const REPO = path.join(__dirname, "..");
// --only=a,b,f re-runs just those paths and MERGES into the existing OUT
// file (other paths keep their earlier numbers). Without --only, all run.
const ONLY_RAW = (process.argv.find((a) => a.startsWith("--only=")) || "--only=").slice(7);
const ONLY = ONLY_RAW ? new Set(ONLY_RAW.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)) : null;
const want = (letter) => !ONLY || ONLY.has(letter);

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
  console.log("[instant] playwright-core not found, installing scratch copy in /tmp/pw ...");
  execSync("npm install --prefix /tmp/pw playwright-core@1.65.1 --no-audit --no-fund", { stdio: "inherit" });
  return require("/tmp/pw/node_modules/playwright-core");
}
const { chromium } = loadPlaywright();

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function median(xs) {
  const v = xs.filter((x) => typeof x === "number").sort((a, b) => a - b);
  if (!v.length) return null;
  return v.length % 2 ? v[(v.length - 1) / 2] : Math.round((v[v.length / 2 - 1] + v[v.length / 2]) / 2);
}
function summarize(runs) {
  const ok = runs.filter((r) => typeof r.ms === "number").map((r) => r.ms);
  return {
    runs: runs.map((r) => (typeof r.ms === "number" ? r.ms : `FAIL(${r.error || "timeout"})`)),
    medianMs: median(ok),
    minMs: ok.length ? Math.min(...ok) : null,
    maxMs: ok.length ? Math.max(...ok) : null,
    nOk: ok.length,
    note: runs.map((r) => r.note).filter(Boolean)[0] || null,
  };
}
function serverUp() {
  return new Promise((resolve) => {
    http.get(BASE + "/", (res) => { res.resume(); resolve(res.statusCode === 200); }).on("error", () => resolve(false));
  });
}
async function waitServer(tries = 80) {
  for (let i = 0; i < tries; i++) { if (await serverUp()) return true; await sleep(1500); }
  return false;
}
function rawGet(urlStr) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const t0 = Date.now();
    http.get({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, headers: { "Accept-Encoding": "identity" } }, (res) => {
      let bytes = 0;
      res.on("data", (c) => { bytes += c.length; });
      res.on("end", () => resolve({ status: res.statusCode, ms: Date.now() - t0, bytes }));
      res.on("error", reject);
    }).on("error", reject);
  });
}

/** Poll the VISIBLE iframe's document until predicate returns truthy. */
async function waitVisibleFrame(page, fn, timeoutMs = 60000, pollMs = 200) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeoutMs) {
    try {
      last = await page.evaluate((fnSrc) => {
        const frames = Array.from(document.querySelectorAll("iframe"));
        const f = frames.find((x) => x.offsetParent !== null || x.style.display !== "none")
          || frames.find((x) => x.style.display !== "none") || frames[0];
        if (!f) return { error: "no-iframe" };
        let doc;
        try { doc = f.contentDocument; } catch { return { error: "cross-origin" }; }
        if (!doc) return { error: "no-doc" };
        const fn = eval("(" + fnSrc + ")");
        return { value: fn(doc, f.contentWindow) };
      }, fn.toString());
      if (last && last.value) return { ms: Date.now() - start, detail: last.value };
    } catch (e) { last = { error: String(e) }; }
    await sleep(pollMs);
  }
  return { ms: null, error: "timeout", last };
}
async function visibleFrameHref(page) {
  return page.evaluate(() => {
    const f = Array.from(document.querySelectorAll("iframe")).find((x) => x.style.display !== "none")
      || document.querySelector("iframe");
    try { return f ? f.contentWindow.location.href : ""; } catch { return "cross-origin"; }
  }).catch(() => "");
}
async function goAddress(page, text) {
  const addr = page.locator(".addr-input");
  await addr.click();
  await addr.fill(text);
  await page.keyboard.press("Enter");
}
async function openNewTab(page) {
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("button", { name: "Tab baru" }).first().click();
  await sleep(300);
}
async function switchTab(page, titleSubstr) {
  await page.locator(".tab-count").click();
  await sleep(150);
  const row = page.locator(".panel-row", { hasText: titleSubstr }).first();
  await row.click();
}

(async () => {
  let serverProc = null;
  let buildProc = null;
  if (!(await serverUp())) {
    console.log("[instant] no server at " + BASE + " — building pristine copy, then `npm start`");
    await new Promise((resolve, reject) => {
      buildProc = spawn("npm", ["run", "build"], { cwd: REPO, stdio: "inherit" });
      buildProc.on("exit", (c) => (c === 0 ? resolve() : reject(new Error("build failed, exit " + c))));
      buildProc.on("error", reject);
    });
    const port = new URL(BASE).port || "3150";
    serverProc = spawn("npm", ["start", "--", "-p", port], { cwd: REPO, stdio: "ignore", detached: true });
    if (!(await waitServer())) { console.log("FAIL server did not come up"); process.exit(1); }
  }
  console.log("[instant] server up at " + BASE);
  let out = { base: BASE, at: new Date().toISOString(), repo: REPO, paths: {} };
  if (ONLY && fs.existsSync(OUT)) {
    try {
      const prev = JSON.parse(fs.readFileSync(OUT, "utf8"));
      out = { ...prev, base: BASE, rerunAt: new Date().toISOString(), rerunOnly: [...ONLY], paths: { ...(prev.paths || {}) } };
      console.log("[instant] merging --only run into existing " + OUT);
    } catch (e) { console.log("[instant] could not read previous OUT, starting fresh: " + e); }
  }

  // ---------- Upstream raw-HTTP timings (variance witness) ----------
  if (want("u")) try {
    const html1 = await rawGet(BASE + "/pijar/portal/smaspergcikinijakarta/login?__pijar_desktop=1");
    const html2 = await rawGet(BASE + "/pijar/portal/smaspergcikinijakarta/login?__pijar_desktop=1");
    const html3 = await rawGet(BASE + "/pijar/portal/smaspergcikinijakarta/login?__pijar_desktop=1");
    const ex1 = await rawGet(BASE + "/web/example.com/");
    const ex2 = await rawGet(BASE + "/web/example.com/");
    out.upstreamRawHttp = {
      loginHtmlMs: [html1.ms, html2.ms, html3.ms],
      loginHtmlMedianMs: median([html1.ms, html2.ms, html3.ms]),
      loginHtmlStatus: html1.status, loginHtmlBytes: html1.bytes,
      exampleComViaProxyMs: [ex1.ms, ex2.ms],
      exampleComStatus: ex1.status,
    };
    console.log("[upstream] login HTML x3:", JSON.stringify(out.upstreamRawHttp));
  } catch (e) {
    out.upstreamRawHttp = { error: String(e) };
    console.log("[upstream] ERROR", String(e));
  }

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  try {
    // ---------- (a) initial load -> login input ----------
    if (want("a")) {
      const runs = [];
      for (let i = 0; i < 3; i++) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        const t0 = Date.now();
        await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
        const r = await waitVisibleFrame(page, (doc) => !!doc.querySelector('form input[name="username"]'));
        runs.push(r.ms === null ? { ms: null, error: r.error } : { ms: Date.now() - t0 });
        await ctx.close();
      }
      const warmRuns = [];
      {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
        await waitVisibleFrame(page, (doc) => !!doc.querySelector('form input[name="username"]'));
        for (let i = 0; i < 3; i++) {
          const t0 = Date.now();
          await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
          const r = await waitVisibleFrame(page, (doc) => !!doc.querySelector('form input[name="username"]'));
          warmRuns.push(r.ms === null ? { ms: null, error: r.error } : { ms: Date.now() - t0 });
        }
        await ctx.close();
      }
      out.paths.a_initialLogin = { cold: summarize(runs), warmReload: summarize(warmRuns) };
      console.log("[a] login cold", JSON.stringify(out.paths.a_initialLogin.cold), "warm", JSON.stringify(out.paths.a_initialLogin.warmReload));
    }

    // ---------- (b) new tab -> generic link ----------
    if (want("b")) {
      const exRuns = [], wikiRuns = [], newTabRuns = [];
      for (let i = 0; i < 3; i++) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
        await waitVisibleFrame(page, (doc) => !!doc.querySelector('form input[name="username"]'));
        let t0 = Date.now();
        await openNewTab(page);
        newTabRuns.push({ ms: Date.now() - t0, note: "click Menu -> Tab baru until overlay closes" });
        t0 = Date.now();
        await goAddress(page, "example.com");
        const rE = await waitVisibleFrame(page, (doc) => doc.body && doc.body.innerText.includes("This domain is for use"));
        exRuns.push(rE.ms === null ? { ms: null, error: rE.error } : { ms: Date.now() - t0 });
        await ctx.close();
      }
      for (let i = 0; i < 3; i++) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
        await waitVisibleFrame(page, (doc) => !!doc.querySelector('form input[name="username"]'));
        await openNewTab(page);
        const t0 = Date.now();
        await goAddress(page, "en.wikipedia.org/wiki/Jakarta");
        const rW = await waitVisibleFrame(page, (doc) => {
          const h = doc.querySelector("#firstHeading");
          return h && h.textContent.trim() === "Jakarta" ? h.textContent.trim() : null;
        });
        wikiRuns.push(rW.ms === null ? { ms: null, error: rW.error } : { ms: Date.now() - t0 });
        await ctx.close();
      }
      out.paths.b_newTabGeneric = {
        openNewTab: summarize(newTabRuns),
        exampleCom: summarize(exRuns),
        wikipediaJakarta: summarize(wikiRuns),
      };
      console.log("[b] newTab", JSON.stringify(out.paths.b_newTabGeneric));
    }

    // ---------- (c) tab switch ----------
    if (want("c")) {
      const toExRuns = [], toLoginRuns = [];
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
      await waitVisibleFrame(page, (doc) => !!doc.querySelector('form input[name="username"]'));
      await openNewTab(page);
      await goAddress(page, "example.com");
      await waitVisibleFrame(page, (doc) => doc.body && doc.body.innerText.includes("This domain is for use"));
      for (let i = 0; i < 3; i++) {
        let t0 = Date.now();
        await switchTab(page, "Login Pijar");
        const rL = await waitVisibleFrame(page, (doc) => !!doc.querySelector('form input[name="username"]'));
        toLoginRuns.push(rL.ms === null ? { ms: null, error: rL.error } : { ms: Date.now() - t0 });
        t0 = Date.now();
        await switchTab(page, "example.com");
        const rE = await waitVisibleFrame(page, (doc) => doc.body && doc.body.innerText.includes("This domain is for use"));
        toExRuns.push(rE.ms === null ? { ms: null, error: rE.error } : { ms: Date.now() - t0 });
      }
      await ctx.close();
      out.paths.c_tabSwitch = {
        toLoginTab: summarize(toLoginRuns),
        toExampleTab: summarize(toExRuns),
        note: "iframes stay mounted (display:none <-> block); switch should be near-instant in theory",
      };
      console.log("[c] tab switch", JSON.stringify(out.paths.c_tabSwitch));
    }

    // ---------- (d) portal navigation WITHOUT login ----------
    if (want("d")) {
      const lupaRuns = [], nilaiRuns = [];
      let nilaiFinalHref = null;
      for (let i = 0; i < 3; i++) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
        await waitVisibleFrame(page, (doc) => !!doc.querySelector('form input[name="username"]'));
        const t0 = Date.now();
        await page.evaluate(() => {
          const f = document.querySelector("iframe");
          const doc = f.contentDocument;
          const els = Array.from(doc.querySelectorAll("a, button"));
          const el = els.find((x) => /lupa password/i.test(x.textContent || ""));
          if (el) el.click();
        });
        const r = await waitVisibleFrame(page, (doc, win) => {
          if (win.location.href.includes("lupa-password")) return win.location.href;
          return null;
        });
        lupaRuns.push(r.ms === null ? { ms: null, error: r.error } : { ms: Date.now() - t0, note: r.detail });
        await ctx.close();
      }
      for (let i = 0; i < 3; i++) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
        await waitVisibleFrame(page, (doc) => !!doc.querySelector('form input[name="username"]'));
        const t0 = Date.now();
        await goAddress(page, "/smaspergcikinijakarta/nilai");
        // Settles when the login input is visible again (redirect to login)
        // or the href stops being /nilai without a login form (record it).
        const r = await waitVisibleFrame(page, (doc, win) => {
          if (doc.querySelector('form input[name="username"]')) return "login-again:" + win.location.href;
          return null;
        });
        nilaiFinalHref = await visibleFrameHref(page);
        nilaiRuns.push(r.ms === null ? { ms: null, error: r.error, note: "finalHref=" + nilaiFinalHref } : { ms: Date.now() - t0, note: r.detail });
        await ctx.close();
      }
      out.paths.d_portalNoLogin = {
        lupaPasswordClick: summarize(lupaRuns),
        nilaiPathViaAddressBar: summarize(nilaiRuns),
        nilaiFinalHref,
        nilaiAfterLogin: "NEEDS LOGIN — cannot be measured without credentials; login is never submitted by this harness",
      };
      console.log("[d] portal no-login", JSON.stringify(out.paths.d_portalNoLogin));
    }

    // ---------- (e) desktop mode at 360 px ----------
    if (want("e")) {
      const loginRuns = [], exRuns = [];
      let scaleInfo = null;
      for (let i = 0; i < 3; i++) {
        const ctx = await browser.newContext({ viewport: { width: 360, height: 800 } });
        const page = await ctx.newPage();
        const t0 = Date.now();
        await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
        const r = await waitVisibleFrame(page, (doc) => !!doc.querySelector('form input[name="username"]'));
        loginRuns.push(r.ms === null ? { ms: null, error: r.error } : { ms: Date.now() - t0 });
        if (i === 0) {
          scaleInfo = await page.evaluate(() => {
            const stage = document.querySelector(".scale-stage");
            const frame = document.querySelector(".content-frame");
            const cs = frame ? getComputedStyle(frame).transform : null;
            return {
              stageWidth: stage ? stage.getBoundingClientRect().width : null,
              frameTransform: cs,
              desktopBadge: !!document.querySelector(".desktop-badge"),
              horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
            };
          });
        }
        const t1 = Date.now();
        await goAddress(page, "example.com");
        const rE = await waitVisibleFrame(page, (doc) => doc.body && doc.body.innerText.includes("This domain is for use"));
        exRuns.push(rE.ms === null ? { ms: null, error: rE.error } : { ms: Date.now() - t1 });
        await ctx.close();
      }
      out.paths.e_desktop360 = {
        loginLoad: summarize(loginRuns),
        exampleCom: summarize(exRuns),
        scale: scaleInfo,
        note: "desktop mode is ON by default; iframe laid out at 1280px and scaled to fit 360px",
      };
      console.log("[e] desktop 360", JSON.stringify(out.paths.e_desktop360));
    }

    // ---------- (f) back / forward inside the iframe ----------
    if (want("f")) {
      const backRuns = [], fwdRuns = [];
      let uiNote = null;
      for (let i = 0; i < 3; i++) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
        await waitVisibleFrame(page, (doc) => !!doc.querySelector('form input[name="username"]'));
        await goAddress(page, "en.wikipedia.org/wiki/Jakarta");
        // FIX (baseline run 1): #firstHeading arrives seconds before the
        // article BODY links are parsed (Wikipedia streams ~1.5 MB through
        // the proxy). Clicking as soon as the heading appears usually finds
        // NO link in #mw-content-text, so the click silently does nothing
        // and back()/forward() then measure the WRONG transitions
        // (back -> login page, forward -> Jakarta). Wait for the link to
        // EXIST in the DOM first, and mark the run invalid if it never does.
        const linkReady = await waitVisibleFrame(page, (doc) => {
          const a = doc.querySelector('#mw-content-text a[href="/web/en.wikipedia.org/wiki/Indonesia"]');
          return a ? true : null;
        });
        if (i === 0) {
          uiNote = await page.evaluate(() => ({
            hasBackButton: !!document.querySelector('[aria-label*="Kembali"], [aria-label*="Back"], [title*="Kembali"]'),
            toolbarButtons: Array.from(document.querySelectorAll(".toolbar button")).map((b) => b.getAttribute("aria-label") || b.getAttribute("title") || ""),
          }));
        }
        let clickOk = false;
        if (linkReady.ms !== null) {
          clickOk = await page.evaluate(() => {
            const f = document.querySelector("iframe");
            const doc = f.contentDocument;
            const a = doc.querySelector('#mw-content-text a[href="/web/en.wikipedia.org/wiki/Indonesia"]');
            if (!a) return false;
            a.click();
            return true;
          });
        }
        let rB = { ms: null, error: "link-not-in-dom" }, rF = { ms: null, error: "link-not-in-dom" };
        if (clickOk) {
          const rI = await waitVisibleFrame(page, (doc) => {
            const h = doc.querySelector("#firstHeading");
            return h && h.textContent.trim() === "Indonesia" ? true : null;
          });
          if (rI.ms !== null) {
            // Settle: Indonesia page body links parsed before back().
            await waitVisibleFrame(page, (doc) => !!doc.querySelector('#mw-content-text a[href="/web/en.wikipedia.org/wiki/Jakarta"]'), 60000);
            let t0 = Date.now();
            await page.evaluate(() => { document.querySelector("iframe").contentWindow.history.back(); });
            rB = await waitVisibleFrame(page, (doc) => {
              const h = doc.querySelector("#firstHeading");
              return h && h.textContent.trim() === "Jakarta" ? true : null;
            });
            if (rB.ms !== null) rB = { ms: Date.now() - t0 };
            else rB = { ms: null, error: rB.error };
            await waitVisibleFrame(page, (doc) => !!doc.querySelector('#mw-content-text a[href="/web/en.wikipedia.org/wiki/Indonesia"]'), 60000);
            t0 = Date.now();
            await page.evaluate(() => { document.querySelector("iframe").contentWindow.history.forward(); });
            rF = await waitVisibleFrame(page, (doc) => {
              const h = doc.querySelector("#firstHeading");
              return h && h.textContent.trim() === "Indonesia" ? true : null;
            });
            if (rF.ms !== null) rF = { ms: Date.now() - t0 };
            else rF = { ms: null, error: rF.error };
          } else {
            rB = { ms: null, error: "indonesia-never-loaded" };
            rF = { ms: null, error: "indonesia-never-loaded" };
          }
        }
        backRuns.push(rB.ms === null ? { ms: null, error: rB.error } : { ms: rB.ms });
        fwdRuns.push(rF.ms === null ? { ms: null, error: rF.error } : { ms: rF.ms });
        await ctx.close();
      }
      out.paths.f_backForward = {
        historyBack: summarize(backRuns),
        historyForward: summarize(fwdRuns),
        ui: uiNote,
        note: "NO back/forward button exists in the app UI — measured via the iframe's own history.back()/forward(). DIAGNOSIS (probes /tmp/probe-back2.cjs, /tmp/probe-back3.cjs, 1 Des 2026): history.back() is BROKEN in pristine HEAD 3227b7a3 — it does NOT return to the previous page; within ~3 s the iframe lands on the hybrid URL /web/en.wikipedia.org/smaspergcikinijakarta/login (web-tab host + Pijar login path, history.length grows 4 -> 6), which never renders content. back() 0/3 in 60 s is therefore a real defect, not a measurement failure. history.forward() 3/3 fast (median 137 ms) is measured FROM that broken intermediate state, not from a clean back-navigation, so it is not a valid forward-navigation timing either. Run 1 of this path was additionally INVALID (link clicked before body links parsed) and was re-measured with the link-presence wait; only the re-run numbers count.",
      };
      console.log("[f] back/forward", JSON.stringify(out.paths.f_backForward));
    }
  } finally {
    await browser.close();
    if (serverProc) { try { process.kill(-serverProc.pid); } catch { serverProc.kill(); } }
  }

  console.log("\n[instant] SUMMARY\n" + JSON.stringify(out, null, 2));
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
  console.log("[instant] wrote " + OUT);
})().catch((e) => { console.error("[instant] FATAL", e); process.exit(1); });
