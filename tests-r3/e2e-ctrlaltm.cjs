/* FIX-CTRLALTM E2E — Ctrl+Alt+M dari fokus address bar.
 *
 * Bug (laporan 3 Des 22:02 WIB): Ctrl+Alt+M tidak membuka menu saat
 * fokus ada di address bar (berfungsi normal dari fokus halaman).
 * Akar: carve-out ronde 2 di onWebKey (app/page.tsx) — guard editable
 * lama dipertahankan HANYA untuk "m" karena keputusan user pending.
 * Perbaikan (4 Des 06:08 WIB, user: "Ya, perbaiki juga"): carve-out
 * dihapus; "m" mengikuti pola kombinasi terdaftar lain (guard
 * dihapus untuk semua). Shim blocklist proctoring TIDAK disentuh.
 *
 * Skenario (server staging lokal, tanpa login):
 *  S1: fokus address bar -> Ctrl+Alt+M -> menu TERBUKA.
 *  S2: Ctrl+Alt+M lagi (fokus tetap address bar) -> menu TERTUTUP.
 *  S3: fokus halaman (klik area toolbar) -> Ctrl+Alt+M -> menu
 *      TERBUKA, lalu Ctrl+Alt+M lagi -> TERTUTUP.
 *  S4: menu terbuka -> Esc -> menu TERTUTUP.
 *  S5 (regresi): fokus address bar -> Ctrl+Alt+N -> tab baru
 *      bertambah (kombinasi lain tetap jalan dari address bar).
 *
 * Jalankan:  BASE=http://localhost:3331 node tests-r3/e2e-ctrlaltm.cjs
 *   (butuh server lokal jalan dari build: PORT=3331 npm run start)
 * Hasil: tests-r3/ctrlaltm-result.json + log ke stdout.
 * JANGAN ubah file produk. Hanya baca + ukur.
 */
const { chromium } = require('/home/hatch/workspace/mainbareng/node_modules/playwright-core');
const fs = require('fs');
const path = require('path');
const EXE = '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const BASE = process.env.BASE || 'http://localhost:3331';
const DIR = __dirname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function rec(check, ok, detail) {
  results.push({ check, ok: !!ok, detail: String(detail || '').slice(0, 300) });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${check} | ${String(detail || '').slice(0, 220)}`);
}

const MENU_ITEM = 'text=Tab baru';
const ADDR = 'input[placeholder="Cari atau ketik alamat web"]';

async function menuVisible(page) {
  try {
    await page.waitForSelector(MENU_ITEM, { state: 'visible', timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

async function menuHidden(page) {
  try {
    await page.waitForSelector(MENU_ITEM, { state: 'hidden', timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

async function tabCount(page) {
  const label = await page.getAttribute('[aria-label^="Pengalih tab"]', 'aria-label');
  const m = label && label.match(/(\d+) tab/);
  return m ? parseInt(m[1], 10) : -1;
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 160)));
  try {
    await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector(ADDR, { timeout: 15000 });
    await sleep(1000);

    // S1: fokus address bar -> Ctrl+Alt+M -> menu terbuka.
    await page.click(ADDR);
    await page.keyboard.press('Control+Alt+m');
    rec('S1 menu terbuka dari address bar (Ctrl+Alt+M)', await menuVisible(page), 'menu "Tab baru" terlihat');

    // S2: Ctrl+Alt+M lagi dari address bar -> menu tertutup.
    await page.keyboard.press('Control+Alt+m');
    rec('S2 menu tertutup dari address bar (Ctrl+Alt+M lagi)', await menuHidden(page), 'menu "Tab baru" hilang');

    // S3: fokus halaman -> Ctrl+Alt+M buka, lalu tutup.
    await page.click('[data-testid="menu-toggle"]').catch(() => {});
    // klik toggle membuka menu; tutup dulu via Esc agar S3 mulai dari tertutup
    await page.keyboard.press('Escape');
    await menuHidden(page);
    // klik area toolbar netral (bukan input) untuk fokus halaman
    await page.mouse.click(640, 40);
    await page.keyboard.press('Control+Alt+m');
    const s3open = await menuVisible(page);
    rec('S3a menu terbuka dari fokus halaman (Ctrl+Alt+M)', s3open, 'menu "Tab baru" terlihat');
    await page.keyboard.press('Control+Alt+m');
    rec('S3b menu tertutup dari fokus halaman (Ctrl+Alt+M lagi)', await menuHidden(page), 'menu "Tab baru" hilang');

    // S4: menu terbuka -> Esc -> tertutup.
    await page.keyboard.press('Control+Alt+m');
    const s4open = await menuVisible(page);
    await page.keyboard.press('Escape');
    rec('S4 Esc menutup menu', s4open && (await menuHidden(page)), 'menu terbuka lalu hilang sesudah Esc');

    // S5 (regresi): fokus address bar -> Ctrl+Alt+N -> tab bertambah.
    const before = await tabCount(page);
    await page.click(ADDR);
    await page.keyboard.press('Control+Alt+n');
    await sleep(800);
    const after = await tabCount(page);
    rec('S5 Ctrl+Alt+N dari address bar buka tab baru (regresi)', after === before + 1, `tab ${before} -> ${after}`);

    rec('pageerror', errors.length === 0, errors.join(' | ') || '0 pageerror');
  } catch (e) {
    rec('harness', false, String((e && e.message) || e).slice(0, 300));
  } finally {
    fs.writeFileSync(path.join(DIR, 'ctrlaltm-result.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\nTOTAL: ${results.length - failed}/${results.length} PASS`);
    await browser.close();
    process.exit(failed ? 1 : 0);
  }
})();
