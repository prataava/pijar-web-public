/* R2-ITEM1 probe-shim: inject the LIVE staging shim (/shim.js) into the
 * equation fixture in a plain page and ask it to collect (postMessage
 * {type:'pijar-translate', action:'collect'}). Prints every collected
 * text node — a formula fragment that IS collected here is a fragment
 * the runner will send to /api/translate (and the engine may corrupt).
 * Usage: BASE=http://127.0.0.1:3331 node probe-shim.cjs
 * Exit 0 + JUNK-FREE listing = pass criteria printed at the end. */
const { chromium } = require('/home/hatch/workspace/mainbareng/node_modules/playwright-core');
const http = require('http'); const fs = require('fs'); const path = require('path');
const EXE = '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const BASE = process.env.BASE || 'http://127.0.0.1:3331';
const FPORT = parseInt(process.env.FIXTURE_PORT || '3392', 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function fetchText(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve(d)); }).on('error', reject);
  });
}
(async () => {
  const html = fs.readFileSync(path.join(__dirname, 'fixture-equation.html'), 'utf8');
  const srv = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(html); });
  await new Promise((r) => srv.listen(FPORT, r));
  const shim = await fetchText(BASE + '/shim.js');
  console.log('SHIM-BYTES=' + shim.length);
  const browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(`http://127.0.0.1:${FPORT}/fixture-equation.html`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { window.__collected = []; window.addEventListener('message', (e) => { if (e.data && e.data.type === 'pijar-translate-collect') window.__collected.push(e.data); }); });
  await page.addScriptTag({ content: shim });
  await sleep(500);
  await page.evaluate(() => { window.postMessage({ type: 'pijar-translate', action: 'collect', requestId: 1 }, window.location.origin); });
  await sleep(3000);
  const cols = await page.evaluate(() => window.__collected);
  const items = cols.flatMap((c) => c.items || []);
  console.log('COLLECT-MSGS=' + cols.length + ' ITEMS=' + items.length);
  for (const it of items) console.log('  COLLECTED ' + JSON.stringify(it.text));
  // Fragments that must NOT be collected (formula pieces):
  const bad = items.filter((it) => {
    const t = (it.text || '').trim();
    return t === 'O' || t === 'H' || t === '6CO' || t === '+ 6H' || t === '6H' || t === 'O2' || t === 'H2O' || /^[0-9]*[A-Z][a-z]?[0-9]*$/.test(t) && /[0-9]/.test(t);
  });
  console.log('FORMULA-FRAGMENTS-COLLECTED=' + JSON.stringify(bad.map((b) => b.text)));
  console.log(bad.length === 0 ? 'SHIM-PROBE: PASS (no formula fragment collected)' : 'SHIM-PROBE: FAIL (formula fragments leak to the runner)');
  await browser.close(); srv.close();
  process.exit(bad.length === 0 ? 0 : 1);
})().catch((e) => { console.error('PROBE-ERROR', e); process.exit(2); });
