/**
 * Playwright gate for: desktop-scale v2 (Fitur "Situs desktop" seperti Chrome di HP).
 *
 * Model v2 (Chrome asli): iframe di-layout 1280px x (tinggi area terlihat /
 * scale), diperkecil dengan transform agar pas satu lebar layar; dokumen yang
 * lebih tinggi scroll SECARA INTERNAL di dalam iframe — fixed/sticky tetap
 * menempel di area terlihat. v1 (iframe setinggi konten + scroll luar) sudah
 * dihapus karena merusak elemen fixed (regresi #wopen suite anti-detect).
 *
 * Runs against a local production server (`npm start`, default
 * http://localhost:3101). If the server is not up, the script starts it
 * itself and stops it at the end. No real credentials are used anywhere:
 * the login form is only checked for presence, never filled or submitted.
 * The post-login dashboard cannot be reached without credentials, so the
 * scale is verified on the login page + a tall real desktop page
 * (wikipedia.org/wiki/Indonesia via the generic relay).
 *
 * Playwright is NOT a repo dependency (package.json untouched): it is loaded
 * from an existing playwright-core install on this VM (another workspace's
 * node_modules, or PLAYWRIGHT_CORE_PATH, or a scratch install in /tmp/pw).
 *
 * Usage: node scripts/test-desktop-scale.cjs [--base http://localhost:3101]
 *        [--out /tmp/desktop-scale-shots]
 */
const { spawn, execSync } = require("child_process");
const fs = require("fs");
const http = require("http");

const BASE = (process.argv.find((a) => a.startsWith("--base=")) || "--base=http://localhost:3101").slice(7);
const OUT = (process.argv.find((a) => a.startsWith("--out=")) || "--out=/tmp/desktop-scale-shots").slice(6);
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
    } catch {
      /* try next */
    }
  }
  throw new Error("playwright-core not found in any known location");
}
const { chromium } = loadPlaywright();

let passed = 0;
let failed = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) {
    passed += 1;
    console.log(`  PASS  ${name}${detail !== undefined ? ` — ${detail}` : ""}`);
  } else {
    failed += 1;
    failures.push(name);
    console.log(`  FAIL  ${name}${detail !== undefined ? ` — ${detail}` : ""}`);
  }
}

function httpGet(url) {
  return new Promise((resolve) => {
    http
      .get(url, (res) => {
        res.resume();
        resolve(res.statusCode);
      })
      .on("error", () => resolve(0));
  });
}

async function waitFor(fn, timeoutMs, label) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeoutMs) {
    try {
      last = await fn();
      if (last) return last;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timeout waiting for: ${label} (last=${JSON.stringify(last)})`);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  let server = null;
  const port = new URL(BASE).port || "3101";
  if ((await httpGet(`${BASE}/`)) !== 200) {
    console.log(`Starting staging server on :${port} ...`);
    server = spawn("npm", ["start", "--", "-p", port], {
      cwd: REPO,
      stdio: "ignore",
    });
    await waitFor(async () => (await httpGet(`${BASE}/`)) === 200, 60000, "server up");
  }
  console.log(`Base: ${BASE}`);

  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({
    viewport: { width: 360, height: 800 },
    hasTouch: true,
    isMobile: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });

  // ---------- helpers ----------
  const frameHandle = () => page.locator(".content-frame iframe:visible");
  async function iframeMetrics() {
    return await page.evaluate(() => {
      const stage = document.querySelector(".scale-stage");
      const frameEl = document.querySelector(".content-frame");
      const iframe = Array.from(document.querySelectorAll(".content-frame iframe")).find(
        (f) => {
          const cs = getComputedStyle(f);
          return cs.display !== "none" && cs.visibility !== "hidden";
        },
      );
      const scroll = document.querySelector(".content-scroll");
      const cs = getComputedStyle(frameEl);
      const sr = stage ? stage.getBoundingClientRect() : null;
      const fr = frameEl ? frameEl.getBoundingClientRect() : null;
      const ir = iframe ? iframe.getBoundingClientRect() : null;
      let inner = null;
      try {
        const doc = iframe && iframe.contentDocument;
        if (doc && doc.documentElement) {
          inner = {
            scrollWidth: doc.documentElement.scrollWidth,
            scrollHeight: doc.documentElement.scrollHeight,
            clientWidth: doc.documentElement.clientWidth,
            clientHeight: doc.documentElement.clientHeight,
            scrollTop: doc.documentElement.scrollTop,
            innerWidth: iframe.contentWindow ? iframe.contentWindow.innerWidth : null,
            innerHeight: iframe.contentWindow ? iframe.contentWindow.innerHeight : null,
            path: doc.location.pathname,
          };
        }
      } catch {
        inner = { error: "cross-origin" };
      }
      return {
        docScrollWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        scrollClientWidth: scroll ? scroll.clientWidth : null,
        scrollClientHeight: scroll ? scroll.clientHeight : null,
        scrollScrollWidth: scroll ? scroll.scrollWidth : null,
        scrollScrollHeight: scroll ? scroll.scrollHeight : null,
        stageRect: sr ? { w: sr.width, h: sr.height } : null,
        frameRect: fr ? { w: fr.width, h: fr.height } : null,
        iframeRect: ir ? { w: ir.width, h: ir.height } : null,
        frameTransform: cs ? cs.transform : null,
        frameInlineWidth: frameEl ? frameEl.style.width : null,
        frameInlineHeight: frameEl ? frameEl.style.height : null,
        inner,
      };
    });
  }
  async function openMenu() {
    await page.getByLabel("Menu").click();
    await page.waitForSelector(".panel .menu-item", { timeout: 5000 });
  }
  async function closeMenu() {
    // Klik backdrop overlay di luar panel (Escape tidak menutup menu).
    await page.mouse.click(180, 30);
    await page.waitForSelector(".overlay", { state: "detached", timeout: 5000 });
  }
  async function menuToggleState() {
    return await page.evaluate(() => {
      const btn = document.querySelector('[data-testid="desktop-mode-toggle"]');
      if (!btn) return null;
      const box = btn.querySelector(".menu-check");
      const cs = box ? getComputedStyle(box) : null;
      return {
        ariaChecked: btn.getAttribute("aria-pressed"),
        checkedClass: box ? box.classList.contains("checked") : null,
        boxBg: cs ? cs.backgroundColor : null,
        boxText: box ? box.textContent : null,
      };
    });
  }
  async function badgeState() {
    return await page.evaluate(() => {
      const b = document.querySelector(".desktop-badge");
      if (!b) return null;
      const cs = getComputedStyle(b);
      const r = b.getBoundingClientRect();
      return { text: b.textContent, display: cs.display, w: r.width, visible: cs.display !== "none" && r.width > 0 };
    });
  }

  // ---------- 1. Load: login page, desktop ON by default (model v2) ----------
  console.log("\n[1] Muat halaman (desktop ON = default, model v2)");
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
  await waitFor(async () => {
    const h = await frameHandle().elementHandle();
    if (!h) return false;
    const f = await h.contentFrame();
    if (!f) return false;
    return (await f.locator("input").count()) > 0 || (await f.locator("form").count()) > 0;
  }, 60000, "login form inside iframe");
  await page.waitForTimeout(2000);
  let m = await iframeMetrics();
  console.log(`  metrics: ${JSON.stringify(m)}`);
  const areaH = m.scrollClientHeight; // tinggi area terlihat (viewport - toolbar)
  check("desktop ON: tidak ada horizontal overflow halaman", m.docScrollWidth <= 360, `docScrollWidth=${m.docScrollWidth}`);
  check("desktop ON: content-scroll tanpa overflow (stage pas area)", m.scrollScrollWidth <= m.scrollClientWidth + 1 && m.scrollScrollHeight <= m.scrollClientHeight + 1, `scroll=${m.scrollScrollWidth}x${m.scrollScrollHeight} client=${m.scrollClientWidth}x${m.scrollClientHeight}`);
  check("desktop ON: stage selebar viewport", m.stageRect && Math.abs(m.stageRect.w - 360) <= 1, `stageW=${m.stageRect && m.stageRect.w}`);
  check("desktop ON: stage setinggi area terlihat", m.stageRect && Math.abs(m.stageRect.h - areaH) <= 1, `stageH=${m.stageRect && m.stageRect.h} areaH=${areaH}`);
  check("desktop ON: iframe ter-scale selebar viewport", m.iframeRect && Math.abs(m.iframeRect.w - 360) <= 1, `iframeW=${m.iframeRect && m.iframeRect.w}`);
  check("desktop ON: iframe ter-scale setinggi area terlihat", m.iframeRect && Math.abs(m.iframeRect.h - areaH) <= 1, `iframeH=${m.iframeRect && m.iframeRect.h}`);
  check("desktop ON: konten dalam iframe tetap layout 1280px", m.inner && m.inner.scrollWidth >= 1200, `innerScrollWidth=${m.inner && m.inner.scrollWidth}`);
  check("desktop ON: transform scale ≈ 360/1280", m.frameTransform && m.frameTransform.startsWith("matrix(0.281"), `transform=${m.frameTransform}`);
  check("desktop ON: frame inline width 1280px", m.frameInlineWidth === "1280px", `w=${m.frameInlineWidth}`);
  check("desktop ON: tinggi layout iframe = area/scale", m.frameInlineHeight && Math.abs(parseFloat(m.frameInlineHeight) - areaH / 0.28125) < 3, `layoutH=${m.frameInlineHeight} expected≈${Math.round(areaH / 0.28125)}`);
  check("desktop ON: viewport dalam iframe 1280 lebar", m.inner && m.inner.innerWidth === 1280, `innerW=${m.inner && m.inner.innerWidth}`);
  await page.screenshot({ path: `${OUT}/desktop-on-360-login.png` });

  // ---------- 2. Badge persisten P1-7 ----------
  console.log("\n[2] Indikator persisten P1-7 — badge DESKTOP terlihat di HP");
  let badge = await badgeState();
  console.log(`  badge: ${JSON.stringify(badge)}`);
  check("badge ON: terlihat di 360px (tidak di-hide)", badge && badge.visible === true, `display=${badge && badge.display} w=${badge && badge.w}`);
  check("badge ON: teks DESKTOP", badge && badge.text === "DESKTOP");

  // ---------- 3. Menu: centang biru saat ON + toast ----------
  console.log("\n[3] Menu titik tiga — status saat desktop ON");
  await openMenu();
  let st = await menuToggleState();
  console.log(`  toggle: ${JSON.stringify(st)}`);
  check("menu ON: aria-checked=true", st && st.ariaChecked === "true");
  check("menu ON: kotak centang class checked", st && st.checkedClass === true);
  check("menu ON: kotak centang biru (#8ab4f8)", st && st.boxBg === "rgb(138, 180, 248)", `bg=${st && st.boxBg}`);
  check("menu ON: ada tanda ✓", st && st.boxText === "✓");
  await closeMenu();

  // ---------- 4. Toggle OFF: render mobile normal + toast ----------
  console.log("\n[4] Toggle desktop OFF");
  await openMenu();
  await page.getByTestId("desktop-mode-toggle").click();
  await waitFor(async () => {
    const mm = await iframeMetrics();
    return mm.frameTransform === "none" && mm.frameInlineWidth === "390px";
  }, 15000, "frame kembali mobile (390px, tanpa transform)");
  await page.waitForTimeout(1200);
  const toastOff = await page.evaluate(() => {
    const t = document.querySelector(".copied-toast");
    return t ? t.textContent : null;
  });
  check("toggle OFF: toast 'Mode desktop nonaktif'", toastOff === "Mode desktop nonaktif", `toast=${toastOff}`);
  m = await iframeMetrics();
  console.log(`  metrics: ${JSON.stringify(m)}`);
  check("desktop OFF: tanpa transform scale", m.frameTransform === "none", `transform=${m.frameTransform}`);
  check("desktop OFF: frame 390px (max-width 100% → 360 efektif)", m.frameInlineWidth === "390px" && m.frameRect && m.frameRect.w <= 361, `inlineW=${m.frameInlineWidth} rectW=${m.frameRect && m.frameRect.w}`);
  check("desktop OFF: tidak ada horizontal overflow halaman", m.docScrollWidth <= 360, `docScrollWidth=${m.docScrollWidth}`);
  check("desktop OFF: iframe tetap di path login (sesi/path terjaga)", m.inner && m.inner.path === "/smaspergcikinijakarta/login", `path=${m.inner && m.inner.path}`);
  badge = await badgeState();
  check("badge OFF: hilang saat mode desktop mati", badge === null, `badge=${JSON.stringify(badge)}`);
  await page.screenshot({ path: `${OUT}/desktop-off-360-login.png` });

  // ---------- 5. Menu: kotak kosong saat OFF ----------
  console.log("\n[5] Menu titik tiga — status saat desktop OFF");
  await openMenu();
  st = await menuToggleState();
  console.log(`  toggle: ${JSON.stringify(st)}`);
  check("menu OFF: aria-checked=false", st && st.ariaChecked === "false");
  check("menu OFF: kotak centang tanpa class checked", st && st.checkedClass === false);
  check("menu OFF: kotak centang transparan (bukan biru)", st && (st.boxBg === "rgba(0, 0, 0, 0)" || st.boxBg === "transparent"), `bg=${st && st.boxBg}`);
  check("menu OFF: tanpa tanda ✓", st && st.boxText === "");
  await closeMenu();

  // ---------- 6. Toggle ON lagi: scale kembali, sesi/path terjaga + toast ----------
  console.log("\n[6] Toggle ON → OFF → ON (siklus)");
  await openMenu();
  await page.getByTestId("desktop-mode-toggle").click();
  await waitFor(async () => {
    const mm = await iframeMetrics();
    return mm.frameTransform && mm.frameTransform.startsWith("matrix(0.281");
  }, 15000, "scale kembali setelah ON");
  await page.waitForTimeout(1500);
  const toastOn = await page.evaluate(() => {
    const t = document.querySelector(".copied-toast");
    return t ? t.textContent : null;
  });
  check("toggle ON: toast 'Mode desktop aktif'", toastOn === "Mode desktop aktif", `toast=${toastOn}`);
  m = await iframeMetrics();
  check("siklus ON: scale kembali ≈ 0.281", m.frameTransform && m.frameTransform.startsWith("matrix(0.281"), `transform=${m.frameTransform}`);
  check("siklus ON: 0 horizontal overflow", m.docScrollWidth <= 360 && m.scrollScrollWidth <= m.scrollClientWidth + 1, `doc=${m.docScrollWidth} scroll=${m.scrollScrollWidth}`);
  check("siklus ON: path login tetap", m.inner && m.inner.path === "/smaspergcikinijakarta/login", `path=${m.inner && m.inner.path}`);
  badge = await badgeState();
  check("badge ON lagi: terlihat kembali", badge && badge.visible === true);

  // ---------- 7. P1-4: /%ZZ tidak memutihkan aplikasi ----------
  console.log("\n[7] P1-4 — ketik /%ZZ di address bar (decodeURIComponent aman)");
  const addrBar = page.locator(".addr-input");
  await addrBar.fill("/%ZZ");
  await addrBar.press("Enter");
  await page.waitForTimeout(2500);
  const alive = await page.evaluate(() => {
    const chrome = document.querySelector(".chrome");
    const iframe = document.querySelector(".content-frame iframe");
    return {
      chrome: !!chrome,
      iframe: !!iframe,
      bodyText: document.body.innerText.length,
      errors: window.__pageErrors || 0,
    };
  });
  console.log(`  alive: ${JSON.stringify(alive)}`);
  check("P1-4: aplikasi tetap render setelah /%ZZ", alive.chrome && alive.iframe && alive.bodyText > 0, JSON.stringify(alive));
  // Kembali ke login.
  await addrBar.fill("siswa.pijarsekolah.id/smaspergcikinijakarta/login");
  await addrBar.press("Enter");
  await waitFor(async () => {
    const mm = await iframeMetrics();
    return mm.inner && mm.inner.path === "/smaspergcikinijakarta/login";
  }, 30000, "kembali ke login");

  // ---------- 8. Halaman web tinggi (wikipedia) — scroll internal + fixed ----------
  console.log("\n[8] Tab web wikipedia.org/wiki/Indonesia (konten tinggi, desktop ON)");
  await page.getByLabel("Menu").click();
  await page.waitForSelector(".panel .menu-item", { timeout: 5000 });
  await page.locator(".panel .menu-item", { hasText: "Tab baru" }).first().click();
  await page.waitForTimeout(400);
  const addr = page.locator(".addr-input");
  await addr.fill("wikipedia.org/wiki/Indonesia");
  await addr.press("Enter");
  await waitFor(async () => {
    const mm = await iframeMetrics();
    return mm.inner && mm.inner.scrollHeight > 1500 && mm.inner.path.includes("wiki/Indonesia");
  }, 90000, "artikel wikipedia termuat + tinggi konten > 1500");
  await page.waitForTimeout(2000);
  m = await iframeMetrics();
  console.log(`  metrics: ${JSON.stringify(m)}`);
  check("wiki ON: 0 horizontal overflow", m.docScrollWidth <= 360 && m.scrollScrollWidth <= m.scrollClientWidth + 1, `doc=${m.docScrollWidth} scroll=${m.scrollScrollWidth}`);
  check("wiki ON: stage tetap seukuran area terlihat", m.stageRect && Math.abs(m.stageRect.w - 360) <= 1 && Math.abs(m.stageRect.h - m.scrollClientHeight) <= 1, `stage=${m.stageRect && `${m.stageRect.w}x${m.stageRect.h}`} areaH=${m.scrollClientHeight}`);
  check("wiki ON: iframe ter-scale selebar viewport", m.iframeRect && Math.abs(m.iframeRect.w - 360) <= 1, `iframeW=${m.iframeRect && m.iframeRect.w}`);
  check("wiki ON: dokumen dalam iframe jauh lebih tinggi dari viewport layout", m.inner && m.inner.scrollHeight > m.inner.clientHeight, `scrollH=${m.inner && m.inner.scrollHeight} clientH=${m.inner && m.inner.clientHeight}`);
  // Scroll INTERNAL iframe berfungsi (bukan scroll luar).
  const fHandle = await frameHandle().elementHandle();
  const fFrame = await fHandle.contentFrame();
  await fFrame.evaluate(() => {
    document.documentElement.scrollTop = 800;
  });
  await page.waitForTimeout(600);
  const scrolled = await fFrame.evaluate(() => document.documentElement.scrollTop);
  check("wiki ON: scroll internal iframe berfungsi", scrolled > 500, `scrollTop=${scrolled}`);
  await fFrame.evaluate(() => {
    document.documentElement.scrollTop = 0;
  });
  await page.waitForTimeout(400);
  // Regresi #wopen: elemen position:fixed di dalam iframe harus bisa diklik.
  await fFrame.evaluate(() => {
    const b = document.createElement("button");
    b.id = "fixedprobe";
    b.textContent = "fixed";
    b.style.cssText = "position:fixed;top:0;left:0;z-index:99999;width:120px;height:40px;";
    b.addEventListener("click", () => {
      window.__fixedClicked = true;
    });
    document.body.appendChild(b);
  });
  await fFrame.locator("#fixedprobe").click({ timeout: 10000 });
  const fixedClicked = await fFrame.evaluate(() => window.__fixedClicked === true);
  check("wiki ON: tombol position:fixed di iframe bisa diklik (regresi #wopen)", fixedClicked === true);
  await fFrame.evaluate(() => {
    const b = document.getElementById("fixedprobe");
    if (b) b.remove();
  });
  await page.screenshot({ path: `${OUT}/desktop-on-360-wikipedia.png` });

  // ---------- 9. P1-6: reload halaman luar memulihkan tab ----------
  console.log("\n[9] P1-6 — reload halaman luar (tab + mode desktop dipulihkan)");
  const tabCountBefore = await page.evaluate(() => {
    const b = document.querySelector(".tab-count .badge-num");
    return b ? b.textContent : null;
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitFor(async () => {
    const mm = await iframeMetrics();
    return mm.inner && mm.inner.path && mm.inner.path.includes("wiki/Indonesia");
  }, 90000, "tab wikipedia pulih setelah reload");
  await page.waitForTimeout(2000);
  const tabCountAfter = await page.evaluate(() => {
    const b = document.querySelector(".tab-count .badge-num");
    return b ? b.textContent : null;
  });
  m = await iframeMetrics();
  check("P1-6: jumlah tab pulih setelah reload", tabCountBefore === "2" && tabCountAfter === "2", `before=${tabCountBefore} after=${tabCountAfter}`);
  check("P1-6: tab aktif tetap wikipedia", m.inner && m.inner.path.includes("wiki/Indonesia"), `path=${m.inner && m.inner.path}`);
  check("P1-6: mode desktop tetap ON (scale aktif)", m.frameTransform && m.frameTransform.startsWith("matrix(0.281"), `transform=${m.frameTransform}`);

  // ---------- 10. Lebar 768px: scale = 0.6 ----------
  console.log("\n[10] Lebar 768px (tablet) — scale 0.6");
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.waitForTimeout(1500);
  m = await iframeMetrics();
  console.log(`  metrics: ${JSON.stringify(m)}`);
  check("768px: transform scale ≈ 0.6", m.frameTransform && m.frameTransform.startsWith("matrix(0.6"), `transform=${m.frameTransform}`);
  check("768px: 0 horizontal overflow", m.docScrollWidth <= 768 && m.scrollScrollWidth <= m.scrollClientWidth + 1, `doc=${m.docScrollWidth}`);
  check("768px: stage selebar viewport", m.stageRect && Math.abs(m.stageRect.w - 768) <= 1, `stageW=${m.stageRect && m.stageRect.w}`);
  check("768px: stage setinggi area terlihat", m.stageRect && Math.abs(m.stageRect.h - m.scrollClientHeight) <= 1, `stageH=${m.stageRect && m.stageRect.h} areaH=${m.scrollClientHeight}`);
  await page.screenshot({ path: `${OUT}/desktop-on-768-wikipedia.png` });

  // ---------- 11. Lebar 1920px: tanpa scale ----------
  console.log("\n[11] Lebar 1920px (desktop) — tanpa scale");
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(1500);
  m = await iframeMetrics();
  check("1920px: tanpa transform (scale 1)", m.frameTransform === "none" || m.frameTransform === "matrix(1, 0, 0, 1, 0, 0)", `transform=${m.frameTransform}`);
  check("1920px: stage 1280px (tidak di-upscale)", m.stageRect && Math.abs(m.stageRect.w - 1280) <= 1, `stageW=${m.stageRect && m.stageRect.w}`);
  check("1920px: 0 horizontal overflow", m.docScrollWidth <= 1920, `doc=${m.docScrollWidth}`);

  // ---------- 12. Error ----------
  console.log("\n[12] Error halaman");
  const resourceFails = errors.filter((e) => e.includes("Failed to load resource"));
  if (resourceFails.length > 0) {
    console.log(`  (info) ${resourceFails.length} resource pihak ketiga gagal dimuat (lingkungan, bukan page error)`);
  }
  const realErrors = errors.filter((e) => !e.includes("favicon") && !e.includes("Failed to load resource"));
  check("0 page/console error", realErrors.length === 0, realErrors.slice(0, 3).join(" | "));

  await browser.close();
  if (server) server.kill();
  console.log(`\nHASIL: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) {
    console.log(`Gagal: ${failures.join(", ")}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
