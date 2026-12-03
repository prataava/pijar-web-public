/* R2-ITEM1 E2E — copy of repro.cjs with final-toast verdict — Terjemah halaman BESAR (Wikipedia EN -> ID), staging 3320.
 * Adaptasi ~/workspace/pijar-finalgate/finalgate-wiki.cjs + pengukuran baru:
 *  - tFirstVisible: detik sejak Ctrl+Alt+T sampai node teks pertama di viewport berubah
 *  - progresif vs akhir: % paragraf berubah dicuplik tiap 2 dtk selama run
 *  - % selesai akhir, hitung req /api/translate (total/200/429, req ke-berapa 429 pertama)
 *  - toast + outcome (SELESAI / GAGAL / TIMEOUT)
 * Usage: node repro.cjs --url <url> --label <run-id> [--timeout 300]
 * JANGAN ubah file produk. Hanya baca + ukur.
 */
const { chromium } = require('/home/hatch/workspace/mainbareng/node_modules/playwright-core');
const fs = require('fs');
const path = require('path');
const EXE = '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const BASE = process.env.BASE || 'http://127.0.0.1:3320';
const DIR = __dirname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const argv = process.argv.slice(2);
const get = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const TARGET_URL = get('--url', 'https://en.wikipedia.org/wiki/Photosynthesis');
const LABEL = get('--label', 'run1');
const TIMEOUT_S = parseInt(get('--timeout', '300'), 10);
const USE_PROXY = process.env.USE_PROXY !== '0'; // relay 127.0.0.1:18080, fallback tanpa proxy bila gagal load

// Ambil teks semua <p> artikel (maks 200) + subset yang terlihat di viewport.
const SNAP_JS = `(() => {
  let ps = [...document.querySelectorAll('#mw-content-text p, #content p, main p, article p')].slice(0, 200);
  if (!ps.length) ps = [...document.querySelectorAll('body p')].slice(0, 200); // fallback halaman kecil generik
  const vh = window.innerHeight;
  return ps.map((p) => {
    const r = p.getBoundingClientRect();
    return { t: (p.textContent || '').trim(), vis: r.top >= 0 && r.top < vh && r.height > 0 };
  }).filter((x) => x.t.length > 20);
})()`;

(async () => {
  const logPath = path.join(DIR, `${LABEL}.log`);
  const log = (s) => { const line = `[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`; console.log(line); fs.appendFileSync(logPath, line + '\n'); };
  const t0 = Date.now();
  fs.writeFileSync(logPath, `# ${LABEL} url=${TARGET_URL} timeout=${TIMEOUT_S}s base=${BASE} proxy=${USE_PROXY ? '127.0.0.1:18080' : 'none'}\n`);

  const browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] });
  const mkCtx = (withProxy) => browser.newContext({
    viewport: { width: 1280, height: 800 },
    ignoreHTTPSErrors: true,
    ...(withProxy ? { proxy: { server: 'http://127.0.0.1:18080', bypass: 'localhost,127.0.0.1' } } : {}),
  });
  let context = await mkCtx(USE_PROXY);
  let page = await context.newPage();
  const pageerrors = [];
  const trReqs = []; // {n, t, status}
  const trStatus = {};
  let first429At = null;
  page.on('pageerror', (e) => pageerrors.push(String(e.message || e).slice(0, 200)));
  page.on('response', (r) => {
    if (r.url().includes('/api/translate')) {
      const n = trReqs.length + 1;
      const s = r.status();
      trReqs.push({ n, t: +((Date.now() - t0) / 1000).toFixed(1), status: s });
      trStatus[s] = (trStatus[s] || 0) + 1;
      if (s === 429 && first429At === null) first429At = n;
      log(`TR-REQ #${n} status=${s}`);
    }
  });
  const toastText = async () => { const t = await page.$('.copied-toast'); return t ? (await t.textContent() || '').trim() : null; };

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await sleep(2500);
  await page.fill('input[aria-label="Alamat"]', TARGET_URL);
  await page.press('input[aria-label="Alamat"]', 'Enter');

  // Tunggu iframe termuat (h1 cocok / body punya teks)
  const isWiki = TARGET_URL.includes('wikipedia.org');
  let loaded = false;
  for (let i = 0; i < 40; i++) {
    await sleep(2000);
    const fr = page.frames().find((f) => f.url().includes(new URL(TARGET_URL).hostname));
    if (fr) {
      try {
        if (isWiki) {
          const h = await fr.locator('h1').first().textContent({ timeout: 2000 });
          if (h && h.trim().length > 0) { loaded = true; break; }
        } else {
          const b = await fr.locator('body').first().textContent({ timeout: 2000 });
          if (b && b.trim().length > 50) { loaded = true; break; }
        }
      } catch {}
    }
  }
  log(`PAGE-LOADED=${loaded}`);
  if (!loaded) {
    // Fallback: coba tanpa proxy (relay mungkin mati) — hanya sekali
    if (USE_PROXY) {
      log('RETRY tanpa proxy (relay 18080 tampaknya mati)');
      await context.close();
      context = await mkCtx(false);
      page = await context.newPage();
      page.on('pageerror', (e) => pageerrors.push(String(e.message || e).slice(0, 200)));
      page.on('response', (r) => {
        if (r.url().includes('/api/translate')) {
          const n = trReqs.length + 1; const s = r.status();
          trReqs.push({ n, t: +((Date.now() - t0) / 1000).toFixed(1), status: s });
          trStatus[s] = (trStatus[s] || 0) + 1;
          if (s === 429 && first429At === null) first429At = n;
          log(`TR-REQ #${n} status=${s}`);
        }
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
      await sleep(2500);
      await page.fill('input[aria-label="Alamat"]', TARGET_URL);
      await page.press('input[aria-label="Alamat"]', 'Enter');
      for (let i = 0; i < 40; i++) {
        await sleep(2000);
        const fr = page.frames().find((f) => f.url().includes(new URL(TARGET_URL).hostname));
        if (fr) {
          try {
            const h = await fr.locator('h1').first().textContent({ timeout: 2000 });
            if (h && h.trim().length > 0) { loaded = true; break; }
          } catch {}
        }
      }
      log(`PAGE-LOADED(retry-no-proxy)=${loaded}`);
    }
    if (!loaded) {
      log('RESULT: FAIL load halaman target');
      await browser.close();
      fs.writeFileSync(path.join(DIR, `${LABEL}.json`), JSON.stringify({ label: LABEL, url: TARGET_URL, outcome: 'FAIL-LOAD', loaded: false, pageerrors }, null, 2));
      process.exit(1);
    }
  }

  const frame = page.frames().find((f) => f.url().includes(new URL(TARGET_URL).hostname));
  // Snapshot asli: semua <p> + subset viewport
  let orig = [];
  try { orig = await frame.evaluate(SNAP_JS); } catch (e) { log('SNAP-ORIG-ERR ' + String(e).slice(0, 150)); }
  const origVis = orig.filter((x) => x.vis);
  log(`SNAP-ORIG paras=${orig.length} visible=${origVis.length} sample="${(orig[0] || {}).t ? orig[0].t.slice(0, 80) : ''}"`);

  const pctChanged = async () => {
    try {
      const cur = await frame.evaluate(SNAP_JS);
      if (!cur.length || !orig.length) return { pct: null, changed: 0, total: orig.length, visChanged: 0, visTotal: origVis.length };
      const n = Math.min(cur.length, orig.length);
      let changed = 0;
      for (let i = 0; i < n; i++) if (cur[i].t !== orig[i].t) changed++;
      // visible: bandingkan berdasarkan urutan paragraf visible asli vs saat ini
      const curVis = cur.filter((x) => x.vis);
      let visChanged = 0;
      const m = Math.min(curVis.length, origVis.length);
      for (let i = 0; i < m; i++) if (curVis[i].t !== origVis[i].t) visChanged++;
      return { pct: +(100 * changed / n).toFixed(1), changed, total: n, visChanged, visTotal: origVis.length };
    } catch { return { pct: null, changed: 0, total: orig.length, visChanged: 0, visTotal: origVis.length }; }
  };

  const t1 = Date.now();
  await page.keyboard.press('Control+Alt+KeyT');
  log('TRIGGER Ctrl+Alt+T');
  let toast = null;
  let outcome = `TIMEOUT-${TIMEOUT_S}s`;
  let tFirstVisible = null;
  const progress = []; // {t, pct, visChanged, visTotal, trReqs}
  const pollMs = 500;
  const maxPolls = Math.ceil((TIMEOUT_S * 1000) / pollMs);
  for (let i = 0; i < maxPolls; i++) {
    await sleep(pollMs);
    const el = (Date.now() - t1) / 1000;
    toast = await toastText();
    if (toast === 'Halaman diterjemahkan') { outcome = 'SELESAI'; break; }
    // R2-ITEM1: toast retry ("Mencoba lagi teks yang gagal...") BUKAN
    // hasil akhir — run masih jalan (ronde retry). Hanya toast akhir
    // "Sebagian teks gagal..." yang berarti GAGAL-SEBAGIAN.
    if (toast && /Sebagian teks gagal/i.test(toast)) { outcome = 'GAGAL-SEBAGIAN: ' + toast; break; }
    if (toast && /^Terjemahan gagal/i.test(toast)) { outcome = 'GAGAL: ' + toast; break; }
    // ukur progres tiap ~2 dtk (setiap poll ke-4)
    if (i % 4 === 3 || i === 0) {
      const p = await pctChanged();
      progress.push({ t: +el.toFixed(1), pct: p.pct, changed: p.changed, total: p.total, visChanged: p.visChanged, visTotal: p.visTotal, trReqs: trReqs.length });
      if (tFirstVisible === null && p.visChanged > 0) {
        tFirstVisible = +el.toFixed(1);
        log(`FIRST-VISIBLE t=${tFirstVisible}s visChanged=${p.visChanged}/${p.visTotal} pct=${p.pct}%`);
      }
      if (i % 20 === 19) log(`PROGRESS t=${el.toFixed(1)}s pct=${p.pct}% vis=${p.visChanged}/${p.visTotal} trReqs=${trReqs.length} toast=${toast}`);
    }
  }
  const elapsed = +((Date.now() - t1) / 1000).toFixed(1);
  const fin = await pctChanged();
  if (tFirstVisible === null && fin.visChanged > 0) tFirstVisible = elapsed; // berubah tapi terlewat polling
  log(`RESULT: ${outcome} | toast=${toast} | elapsed=${elapsed}s | tFirstVisible=${tFirstVisible} | translateReqs=${trReqs.length} | statusCounts=${JSON.stringify(trStatus)} | first429AtReq=${first429At} | pctAkhir=${fin.pct}% (${fin.changed}/${fin.total}) vis=${fin.visChanged}/${fin.visTotal} | pageerrors=${pageerrors.length}`);
  const result = {
    label: LABEL, url: TARGET_URL, base: BASE, timeoutS: TIMEOUT_S,
    outcome, toast, elapsedS: elapsed, tFirstVisibleS: tFirstVisible,
    translateReqs: trReqs.length, trStatus, first429AtReq: first429At,
    pctAkhir: fin.pct, changedAkhir: fin.changed, totalParas: fin.total,
    visChangedAkhir: fin.visChanged, visTotal: fin.visTotal,
    progress, trReqTimeline: trReqs, pageerrors,
    progressive: progress.some((p) => p.pct !== null && p.pct > 0 && p.t < elapsed - 1),
  };
  fs.writeFileSync(path.join(DIR, `${LABEL}.json`), JSON.stringify(result, null, 2));
  await browser.close();
  process.exit(outcome === 'SELESAI' ? 0 : 1);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(2); });
