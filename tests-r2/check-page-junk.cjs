/* R2-ITEM1: junk check on the real translated page (top of article only).
 * Loads Wikipedia through the Pijar app (staging), Ctrl+Alt+T, waits 75s,
 * then dumps the article text and greps for junk markers + equation integrity.
 * Usage: BASE=http://127.0.0.1:3331 node check-page-junk.cjs */
const { chromium } = require('/home/hatch/workspace/mainbareng/node_modules/playwright-core');
const EXE = '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const BASE = process.env.BASE || 'http://127.0.0.1:3331';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true, proxy: { server: 'http://127.0.0.1:18080', bypass: 'localhost,127.0.0.1' } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await sleep(2500);
  await page.fill('input[aria-label="Alamat"]', 'https://en.wikipedia.org/wiki/Photosynthesis');
  await page.press('input[aria-label="Alamat"]', 'Enter');
  let fr = null;
  for (let i = 0; i < 40; i++) { await sleep(1000); fr = page.frames().find((f) => f.url().includes('wikipedia.org')); if (fr) { try { const h = await fr.locator('h1').first().textContent({ timeout: 1500 }); if (h && h.trim()) break; } catch {} fr = null; } }
  if (!fr) { console.log('IFRAME-NOT-FOUND'); await browser.close(); process.exit(2); }
  await page.keyboard.press('Control+Alt+KeyT');
  await sleep(75000);
  const text = await fr.evaluate(() => (document.body ? document.body.innerText : '').slice(0, 20000));
  const junk = ['HAI', 'Tenaga Ahli', 'SKK Migas', 'Gas Bumi', 'perempuan jalang', '2 jam', 'jam+', 'H2 HAI', 'HAI2'];
  let found = 0;
  for (const j of junk) { const n = (text.match(new RegExp(j.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length; if (n) { found += n; console.log(`JUNK-FOUND ${JSON.stringify(j)} x${n}`); } }
  console.log('JUNK-TOTAL=' + found);
  for (const f of ['6CO2', 'H2O', 'O2', 'H+', 'NADP', 'Fotosintesis']) console.log(`CONTAINS ${f}: ${(text.includes(f) ? 'yes' : 'NO')}`);
  const eq = text.match(/6CO2.{0,40}6H2O|H2O.{0,30}O2/g);
  console.log('EQ-SNIPPETS=' + JSON.stringify((eq || []).slice(0, 4)));
  console.log(found === 0 ? 'PAGE-JUNK-CHECK: PASS' : 'PAGE-JUNK-CHECK: FAIL');
  await browser.close();
  process.exit(found === 0 ? 0 : 1);
})().catch((e) => { console.error('CHECK-ERROR', e); process.exit(2); });
