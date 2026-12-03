/* R3-OCR-NAV E2E — panel "Hasil OCR" basi pasca-navigasi.
 *
 * Bug live (4 Des 00:06-00:17 WIB): sesudah Ctrl+Alt+G membuka panel
 * Hasil OCR di artikel Photosynthesis, lalu navigasi ke Chlorophyll,
 * panel TETAP muncul menutupi halaman baru dengan isi basi; panel baru
 * hilang sendiri sesudah halaman baru selesai dimuat. Akar: clear
 * ronde 2 hanya jalan di onLoad (sesudah load) + pijar-nav (navigasi
 * SPA saja) — navigasi penuh MPA tidak mengirim sinyal apa pun saat
 * dimulai. Perbaikan R3: (A) shim mengirim pijar-nav-start dari
 * beforeunload -> parent membersihkan panel seketika; (B) poll 300 ms
 * parent mendeteksi contentDocument berganti (commit) -> clear.
 *
 * Skenario (fixture lokal, stub /api/translate — pipeline nyata):
 *  S1: panel dibuka via Ctrl+Alt+G di halaman A, klik link ke B
 *      (respons B ditunda 4 dtk) -> panel HARUS hilang <=1,5 dtk
 *      sesudah klik, SEMENTARA iframe masih menampilkan A (B belum
 *      commit) — bukti clear terjadi saat navigasi DIMULAI, bukan
 *      sesudah load. Tanpa perbaikan, panel bertahan sampai ~4 dtk+.
 *  S2: sesudah B selesai dimuat, panel TETAP tertutup (invarian ronde 2).
 *  S3: dengan pijar-nav-start ditekan (fault injection, lapis A
 *      dimatikan) -> panel bertahan 0,5 dtk sesudah klik, lalu hilang
 *      saat B commit dan readyState BELUM 'complete' — bukti lapis B
 *      (poll backstop) bekerja sebelum load selesai.
 *
 * Jalankan:  BASE=http://localhost:3331 node tests-r3/e2e-ocr-nav.cjs
 *   (butuh server lokal jalan dari build R3: PORT=3331 npm run start)
 * Hasil: tests-r3/r3-ocr-nav-result.json + log ke stdout.
 * JANGAN ubah file produk. Hanya baca + ukur.
 */
const { chromium } = require('/home/hatch/workspace/mainbareng/node_modules/playwright-core');
const fs = require('fs');
const path = require('path');
const EXE = '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const BASE = process.env.BASE || 'http://localhost:3331';
const DIR = __dirname;
const PAGES = path.join(DIR, 'pages');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DICT = {
  'Practice makes perfect in every language.':
    'Latihan membuat sempurna dalam setiap bahasa.',
  'The quick brown fox jumps over the lazy dog.':
    'Rubah cokelat yang cepat melompati anjing yang malas.',
};
const stubTranslate = (t) => DICT[t] || ('[ID] ' + t);

const results = [];
function rec(check, ok, detail) {
  results.push({ check, ok: !!ok, detail: String(detail || '').slice(0, 300) });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${check} | ${String(detail || '').slice(0, 220)}`);
}

async function newPage(browser, suppressNavStart) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 160)));
  if (suppressNavStart) {
    // Fault injection S3: buang pesan pijar-nav-start SEBELUM listener
    // aplikasi menerimanya (init script jalan duluan -> listener ini
    // terdaftar lebih dulu; stopImmediatePropagation menghentikan
    // listener aplikasi yang terdaftar sesudahnya).
    await page.addInitScript(() => {
      window.addEventListener('message', (e) => {
        try {
          if (e && e.data && e.data.type === 'pijar-nav-start') e.stopImmediatePropagation();
        } catch {}
      });
    });
  }
  const fulfillTest = async (route) => {
    const url = new URL(route.request().url());
    const name = decodeURIComponent(url.pathname.split('/').pop());
    if (name === 'r3-ocr-b.html') await sleep(4000); // tunda respons B 4 dtk
    if (name === 'slow.png') {
      // Gambar lambat: HTML B commit dulu, load tertahan ~3 dtk — jendela
      // "commit tapi belum load" untuk S3 (lapis B vs onLoad).
      await sleep(3000);
      const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
      await route.fulfill({ status: 200, contentType: 'image/png', body: png1x1 });
      return;
    }
    const file = path.join(PAGES, name);
    if (fs.existsSync(file)) {
      await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: fs.readFileSync(file) });
    } else { await route.abort(); }
  };
  await page.route('**/pijar/portal/__test__/**', fulfillTest);
  await page.route('**/__test__/**', fulfillTest);
  await page.route('**/api/translate', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    const translations = (body.texts || []).map((t) => ({
      original: t, translated: stubTranslate(t),
      sourceLang: 'en', failed: false, skipped: false,
    }));
    await route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ status: 'ok', source: 'stub', translations }) });
  });
  return { context, page, errors };
}

const testFrame = (page) => page.frames().find((fr) => fr.url().includes('__test__')) || null;
async function panelOpen(page) {
  const el = await page.$('[data-testid="gsel-ocr-body"]');
  if (!el) return false;
  try { return await el.isVisible(); } catch { return false; }
}
async function frameState(page) {
  const fr = testFrame(page);
  if (!fr) return { url: '', ready: 'noframe' };
  let ready = 'unknown';
  try { ready = await fr.evaluate(() => document.readyState); } catch {}
  return { url: fr.url(), ready };
}

async function openOcrPanel(page, label) {
  // Buka halaman A lewat address bar, lalu Ctrl+Alt+G (manual OCR).
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await sleep(2500);
  await page.fill('input[aria-label="Alamat"]', '/__test__/r3-ocr-a.html');
  await page.press('input[aria-label="Alamat"]', 'Enter');
  let fr = null;
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    fr = testFrame(page);
    if (fr) {
      try {
        const h1 = await fr.locator('h1').first().textContent({ timeout: 1000 }).catch(() => '');
        if ((h1 || '').includes('Photosynthesis')) break;
      } catch {}
    }
    fr = null;
  }
  if (!fr) { rec(`${label}: halaman A termuat`, false, 'iframe __test__ tidak ketemu'); return null; }
  rec(`${label}: halaman A termuat`, true, fr.url());
  // Fokus ke top bar aplikasi (pola verifikasi live ronde 2), lalu Ctrl+Alt+G.
  await page.click('input[aria-label="Alamat"]');
  await page.keyboard.press('Control+Alt+g');
  // Tunggu panel Hasil OCR (worker Tesseract lazy-load — bisa puluhan detik).
  let opened = false;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    if (await panelOpen(page)) { opened = true; break; }
  }
  if (!opened) {
    // Fallback: tombol menu OCR (jalur yang sama, run manual).
    try {
      await page.click('button[aria-label="Menu"]');
      await page.waitForSelector('.panel', { timeout: 5000 });
      await page.click('[data-testid="translate-ocr-toggle"]');
      for (let i = 0; i < 60; i++) {
        await sleep(1000);
        if (await panelOpen(page)) { opened = true; break; }
      }
    } catch (e) { /* biarkan rec di bawah yang menilai */ }
  }
  const lines = opened
    ? await page.$$eval('[data-testid="gsel-ocr-line"]', (els) => els.map((e) => (e.textContent || '').trim()).filter(Boolean)).catch(() => [])
    : [];
  rec(`${label}: panel Hasil OCR terbuka (run manual)`, opened, `baris=${lines.length} ${lines.slice(0, 2).join(' | ')}`);
  return opened ? testFrame(page) : null;
}

(async () => {
  const t0 = Date.now();
  const log = (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`);
  const browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] });
  try {
    // ---------- S1 + S2: lapis A (nav-start) ----------
    {
      const { context, page, errors } = await newPage(browser, false);
      const fr = await openOcrPanel(page, 'S1');
      if (fr) {
        // Klik link ke B, lalu sampling tiap 50 ms: panel + url + readyState.
        const samples = [];
        const tClick = Date.now();
        await fr.click('a#to-b');
        let goneAt = null;
        for (let i = 0; i < 140; i++) {
          await sleep(50);
          const open = await panelOpen(page);
          const st = await frameState(page);
          samples.push({ t: Date.now() - tClick, open, url: st.url, ready: st.ready });
          if (!open && goneAt === null) goneAt = Date.now() - tClick;
          if (goneAt !== null && i > 4) break;
          if (Date.now() - tClick > 7000) break;
        }
        const goneSample = samples.find((s) => !s.open);
        const stillA = goneSample && goneSample.url.includes('r3-ocr-a.html');
        rec('S1: panel hilang <=1,5 dtk sesudah klik, B belum commit (url masih A)',
          goneAt !== null && goneAt <= 1500 && stillA,
          `hilang pada +${goneAt}ms url=${goneSample ? goneSample.url.split('/').pop() : '-'} ready=${goneSample ? goneSample.ready : '-'}`);
        // Tunggu B selesai dimuat, lalu pastikan panel tetap tertutup (S2).
        let loaded = false;
        for (let i = 0; i < 20; i++) {
          await sleep(1000);
          const st = await frameState(page);
          if (st.url.includes('r3-ocr-b.html') && st.ready === 'complete') { loaded = true; break; }
        }
        rec('S1: halaman B selesai dimuat', loaded, '');
        await sleep(2000);
        rec('S2: panel TETAP tertutup sesudah B dimuat (invarian ronde 2)', !(await panelOpen(page)), '');
      }
      if (errors.length) log('pageerrors S1: ' + errors.join(' / '));
      await context.close();
    }
    // ---------- S3: lapis B (poll backstop), nav-start ditekan ----------
    {
      const { context, page, errors } = await newPage(browser, true);
      const fr = await openOcrPanel(page, 'S3');
      if (fr) {
        const samples = [];
        const tClick = Date.now();
        await fr.click('a#to-b');
        for (let i = 0; i < 160; i++) {
          await sleep(50);
          const open = await panelOpen(page);
          const st = await frameState(page);
          samples.push({ t: Date.now() - tClick, open, url: st.url, ready: st.ready });
          if (st.url.includes('r3-ocr-b.html') && !open) break;
          if (Date.now() - tClick > 8000) break;
        }
        const at500 = samples.find((s) => s.t >= 500) || samples[samples.length - 1];
        rec('S3: panel MASIH ADA 0,5 dtk sesudah klik (lapis A benar-benar ditekan)',
          at500 ? at500.open === true : false,
          `t=+${at500 ? at500.t : '-'}ms open=${at500 ? at500.open : '-'}`);
        const goneB = samples.find((s) => s.url.includes('r3-ocr-b.html') && !s.open);
        rec('S3: panel hilang saat B commit DAN readyState belum complete (lapis B)',
          !!goneB && goneB.ready !== 'complete',
          goneB ? `t=+${goneB.t}ms ready=${goneB.ready}` : 'tidak ada sampel panel-hilang-di-B');
        let loaded = false;
        for (let i = 0; i < 20; i++) {
          await sleep(1000);
          const st = await frameState(page);
          if (st.url.includes('r3-ocr-b.html') && st.ready === 'complete') { loaded = true; break; }
        }
        rec('S3: halaman B selesai dimuat', loaded, '');
        await sleep(1000);
        rec('S3: panel TETAP tertutup sesudah B dimuat', !(await panelOpen(page)), '');
      }
      if (errors.length) log('pageerrors S3: ' + errors.join(' / '));
      await context.close();
    }
  } finally {
    await browser.close();
  }
  const fails = results.filter((r) => !r.ok).length;
  fs.writeFileSync(path.join(DIR, 'r3-ocr-nav-result.json'), JSON.stringify({ base: BASE, at: new Date().toISOString(), results }, null, 2));
  console.log(`\nRESULT: ${results.length - fails} passed, ${fails} failed`);
  process.exit(fails === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
