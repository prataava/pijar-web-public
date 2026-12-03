/* R2-ITEM1: find WHICH Wikipedia text nodes still fail on the fixed route.
 * Loads the real article in Chromium (relay proxy), collects visible
 * text nodes like the shim does (trimmed, deduped), POSTs them in
 * batches of 80 to BASE/api/translate and prints every failed:true
 * original + per-batch failed counts. Usage: BASE=... node scan-failed.cjs */
const { chromium } = require('/home/hatch/workspace/mainbareng/node_modules/playwright-core');
const http = require('http');
const EXE = '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const BASE = process.env.BASE || 'http://127.0.0.1:3331';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function post(texts) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ texts, target: 'id' });
    const t0 = Date.now();
    const u = new URL(BASE + '/api/translate');
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }, timeout: 40000 }, (res) => {
      let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => { try { resolve({ ms: Date.now() - t0, status: res.statusCode, json: JSON.parse(d) }); } catch (e) { reject(e); } });
    });
    req.on('error', reject); req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end(body);
  });
}
(async () => {
  const browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true, proxy: { server: 'http://127.0.0.1:18080', bypass: 'localhost,127.0.0.1' } });
  const page = await ctx.newPage();
  await page.goto('https://en.wikipedia.org/wiki/Photosynthesis', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(4000);
  const texts = await page.evaluate(() => {
    const out = []; const seen = new Set();
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n; while ((n = w.nextNode())) {
      const v = (n.nodeValue || '').trim();
      if (!v || seen.has(v)) continue;
      const el = n.parentElement; if (!el) continue;
      const r = el.getClientRects(); if (!r || !r.length) continue;
      seen.add(v); out.push(v);
    }
    return out;
  });
  console.log('UNIQ-VISIBLE-TEXTS=' + texts.length);
  await browser.close();
  let failedAll = []; let batches = 0; let partials = 0;
  for (let i = 0; i < texts.length; i += 80) {
    const batch = texts.slice(i, i + 80);
    const r = await post(batch);
    batches++;
    const failed = r.json.translations.filter((t) => t.failed);
    if (r.json.status === 'partial') partials++;
    if (failed.length) { console.log(`batch ${batches}: ${failed.length}/${batch.length} failed, ms=${r.ms}, status=${r.json.status}`); failedAll.push(...failed.map((f) => f.original)); }
    if (batches % 20 === 0) console.log(`... ${batches} batches done, failed so far: ${failedAll.length}`);
  }
  console.log(`BATCHES=${batches} PARTIALS=${partials} FAILED-TOTAL=${failedAll.length}`);
  for (const f of failedAll) console.log('FAILED ' + JSON.stringify(f));
  process.exit(0);
})().catch((e) => { console.error('SCAN-ERROR', e); process.exit(1); });
