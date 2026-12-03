/* R2-ITEM1 unit + route tests — repeatable by the coordinator.
 * Covers the three proven root causes (see ../R2-ITEM1-REPORT.md):
 *  (1) served shim's formula strip regex was corrupted by template
 *      cooking ("\s" -> "s", "s+-" range eating all letters) so
 *      __trFormulaInfo always returned null;
 *  (2) lone "O" fragments were translated by Google to "HAI";
 *  (3) MyMemory TM returned junk ("energy" -> "Tenaga Ahli",
 *      "water" -> "panas") when both Google engines 429'd.
 * Usage: node test-formula-unit.cjs [BASE]
 *   BASE = staging origin serving the fixed build (default
 *   http://127.0.0.1:3331). Parts A+B run offline against the
 *   generated lib/bridge-shim.min.ts; part C posts to BASE.
 * Exit 0 = all pass; non-zero = failure (lists each case). */
const fs = require('fs');
const path = require('path');
const http = require('http');

const REPO = path.resolve(__dirname, '..');
const BASE = process.argv[2] || process.env.BASE || 'http://127.0.0.1:3331';
let failures = 0;
let passes = 0;
function check(name, cond, extra) {
  if (cond) { passes++; console.log(`  PASS ${name}`); }
  else { failures++; console.log(`  FAIL ${name}${extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''}`); }
}

/* ---------- A. minified shim (the served artifact) ---------- */
console.log('A. minified shim lib/bridge-shim.min.ts');
const minTs = fs.readFileSync(path.join(REPO, 'lib', 'bridge-shim.min.ts'), 'utf8');
const m = minTs.match(/export const BRIDGE_SHIM_MIN = ("(?:\\.|[^"\\])*");/s);
if (!m) { console.log('  FAIL cannot extract BRIDGE_SHIM_MIN string'); failures++; }
else {
  const code = JSON.parse(m[1]);
  check('no corrupt s+- range in minified shim', !code.includes('s+-'));
  check('formula strip class keeps \\s', /\[0-9[^\]]*\\s[^\]]*\]/.test(code));
  check('element symbols table present', code.includes('He|Li|Be|Ne|Na|Mg|Al|Si|Cl|Ar|Ca'));
  // Extract the formula functions and run them with fake DOM.
  // R3: diambil dari SUMBER (lib/bridge-shim.ts, nama stabil
  // __trIsFormulaText/__trFormulaNode), BUKAN dari shim minified —
  // terser mengganti nama lokal (fe->pe, Zr->Qr, ...) tiap kali shim
  // berubah, jadi pencari nama hasil-mangle di sini patah pada
  // perubahan shim yang tidak terkait (terbukti R3: 'var fe=' hilang
  // padahal logika rumus utuh). Logika yang diuji SAMA (minifier hanya
  // mengganti nama lokal); byte shim yang disajikan tetap dijaga tiga
  // check di atas + marker minify-shim.cjs + tes live bagian C.
  // Template shim harus di-cook dulu (seperti minify-shim.cjs):
  // sumber menulis backslash ganda, cook mengubahnya ke bentuk asli.
  const formulaFns = (() => {
    try {
      const srcTs = fs.readFileSync(path.join(REPO, 'lib', 'bridge-shim.ts'), 'utf8');
      const bi = srcTs.indexOf('BRIDGE_SHIM');
      const open = srcTs.indexOf('`', bi);
      const close = srcTs.indexOf('`', open + 1);
      if (bi === -1 || open === -1 || close === -1) return null;
      const cooked = new Function('return `' + srcTs.slice(open + 1, close) + '`')();
      const a = cooked.indexOf('var __TR_ELEMENT_SYMS = "He|Li');
      const b = cooked.indexOf('function __trSkip(node){');
      if (a === -1 || b === -1) return null;
      return new Function(cooked.slice(a, b) + '; return { Jr: __trIsFormulaText, tn: __trFormulaNode };')();
    } catch (e) { return null; }
  })();
  if (!formulaFns) { console.log('  FAIL cannot locate formula fns in shim source'); failures++; }
  else {
    const { Jr, tn } = formulaFns;
    const el = (tag, children) => ({ tagName: tag, children: children || [] });
    const sub = el('SUB');
    const p = el('P', [sub]);
    const bEl = el('B', []); const p2 = el('P', [bEl, sub]); bEl.parentElement = p2;
    const cases = [
      // [text, expectIsFormula, note]
      ['6CO2', true, 'whole formula'], ['H2O', true, ''], ['O2', true, ''],
      ['C6H12O6', true, ''], ['6CO2 + 6H2O', true, 'equation'],
      ['+ 6H', true, 'spaced fragment (was null pre-fix)'],
      ['O → C', true, 'arrow fragment (was null pre-fix)'],
      ['+ 6O', true, 'spaced fragment'], ['2 H', true, 'spaced fragment'],
      ['H+', true, 'charged single (ronde 2)'], ['O-', true, 'charged single'],
      ['H', true, 'single symbol (ronde 2: skip, was HAI risk)'],
      ['O', true, 'single symbol (ronde 2: skip, was HAI risk)'],
      ['Photosynthesis', false, 'prose'], ['HELLO', false, 'prose'],
      ['DNA', false, 'prose'], ['energy', false, 'prose word'],
      ['The overall equation is 6CO', false, 'mixed prose+formula node'],
    ];
    for (const [t, want] of cases) check(`Jr(${JSON.stringify(t)}) === ${want}`, Jr(t) === want, Jr(t));
    check('tn(H node, parent P with SUB child) === true', tn({ parentElement: p }, 'H') === true);
    check('tn(O node, parent P with SUB child) === true', tn({ parentElement: p }, 'O') === true);
    check('tn(wrapped O, parent B, SUB is sibling) === true', tn({ parentElement: bEl }, 'O') === true);
    check('tn(wrapped H, parent B, SUB is sibling) === true', tn({ parentElement: bEl }, 'H') === true);
    check('tn(prose node, no SUB anywhere) === false', tn({ parentElement: el('P', []) }, 'Photosynthesis') === false);
  }
}

/* ---------- B. route formula + junk rules (mirror of route.ts) ----------
 * The route itself is tested live in part C; here we assert the
 * server-side rule table stays in sync with the shim cases above by
 * re-implementing the same rule from the route source (cheap guard
 * against the three copies drifting apart). */
console.log('B. route rule mirror (source-level)');
const routeSrc = fs.readFileSync(path.join(REPO, 'app', 'api', 'translate', 'route.ts'), 'utf8');
check('route has no translateMyMemory', !routeSrc.includes('translateMyMemory'));
check('route has no mymemory engine value', !routeSrc.includes('"mymemory"'));
check('route has junk blocklist', routeSrc.includes('"tenaga ahli"') && routeSrc.includes('"skk migas"'));
check('route has circuit breaker', routeSrc.includes('breaker') && routeSrc.includes('consecutiveFailures'));
check('route single-symbol rule present', routeSrc.includes("/^[A-Za-z]$/"));
check('route has COinS skip', routeSrc.includes('isCoinsText') && routeSrc.includes('ctx_ver=Z39'));
check('shim has COinS guard', fs.readFileSync(path.join(REPO, 'lib', 'bridge-shim.ts'), 'utf8').includes('ctx_ver=Z39') && minTs.includes('ctx_ver'));

/* ---------- C. live route on staging ---------- */
console.log(`C. live route ${BASE}/api/translate`);
function post(texts) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ texts, target: 'id' });
    const u = new URL(BASE + '/api/translate');
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }, timeout: 30000 }, (res) => {
      let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(d) }); } catch (e) { reject(new Error('bad JSON: ' + d.slice(0, 200))); } });
    });
    req.on('error', reject); req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end(body);
  });
}
(async () => {
  try {
  // COinS/OpenURL metadata (real strings from Wikipedia Photosynthesis):
  // must be skipped, never failed — see isCoinsText (route) + shim guard.
  const COINS_SHORT = "ctx_ver=Z39.88-2004&rft_val_fmt=info%3Aofi%2Ffmt%3Akev%3Amtx%3Abook&rft.genre=book&rft.btitle=Campbell+Biology&rft.pub=Pearson&rft.date=2014&rft.isbn=978-0-321-77565-8&rft.aulast=Reece&rft.aufirst=JB&rfr_id=info%3Asid%2Fen.wikipedia.org%3APhotosynthesis";
  const COINS_LONG = "ctx_ver=Z39.88-2004&rft_val_fmt=info%3Aofi%2Ffmt%3Akev%3Amtx%3Ajournal&rft.genre=article&rft.jtitle=Plant+Physiology&rft.atitle=Relationship+between+%3Cspan+class%3D%22chemf+nowrap%22%3ECO%3Cspan+class%3D%22nowrap%22%3E%3Cspan+style%3D%22display%3Ainline-block%3Bmargin-bottom%3A-0.3em%3Bvertical-align%3A-0.4em%3Bline-height%3A1em%3Bfont-size%3A80%25%3Btext-align%3Aleft%22%3E%3Csup+style%3D%22font-size%3Ainherit%3Bline-height%3Ainherit%3Bvertical-align%3Abaseline%22%3E%3C%2Fsup%3E%3Cbr+%2F%3E%3Csub+style%3D%22font-size%3Ainherit%3Bline-height%3Ainherit%3Bvertical-align%3Abaseline%22%3E2%3C%2Fsub%3E%3C%2Fspan%3E%3C%2Fspan%3E%3C%2Fspan%3E+assimilation%2C+photosynthetic+electron+transport%2C+and+active+%3Cspan+class%3D%22chemf+nowrap%22%3EO%3Cspan+class%3D%22nowrap%22%3E%3Cspan+style%3D%22display%3Ainline-block%3Bmargin-bottom%3A-0.3em%3Bvertical-align%3A-0.4em%3Bline-height%3A1em%3Bfont-size%3A80%25%3Btext-align%3Aleft%22%3E%3Csup+style%3D%22font-size%3Ainherit%3Bline-height%3Ainherit%3Bvertical-align%3Abaseline%22%3E%3C%2Fsup%3E%3Cbr+%2F%3E%3Csub+style%3D%22font-size%3Ainherit%3Bline-height%3Ainherit%3Bvertical-align%3Abaseline%22%3E2%3C%2Fsub%3E%3C%2Fspan%3E%3C%2Fspan%3E%3C%2Fspan%3E+metabolism+in+leaves+of+maize+in+the+field+during+periods+of+low+temperature&rft.volume=116&rft.issue=2&rft.pages=571-580&rft.date=1998&rft_id=https%3A%2F%2Fwww.ncbi.nlm.nih.gov%2Fpmc%2Farticles%2FPMC35114%23id-name%3DPMC&rft_id=info%3Apmid%2F9490760&rft_id=info%3Adoi%2F10.1104%2Fpp.116.2.571&rft.aulast=Fryer&rft.aufirst=MJ&rft.au=Andrews%2C+JR&rft.au=Oxborough%2C+K&rft.au=Blowers%2C+DA&rft.au=Baker%2C+NR&rft_id=https%3A%2F%2Fwww.ncbi.nlm.nih.gov%2Fpmc%2Farticles%2FPMC35114&rfr_id=info%3Asid%2Fen.wikipedia.org%3APhotosynthesis";
    const { status, json } = await post([
      'O', 'H', 'H+', 'O2', 'H2O', '6CO2', 'C6H12O6', '6CO2 + 6H2O',
      'energy', 'water', 'Photosynthesis',
      'Photosynthesis produces oxygen and glucose from carbon dioxide and water.',
      'The overall equation for photosynthesis is 6CO2 + 6H2O -> C6H12O6 + 6O2.',
      'Water (H2O) is split during the light reactions, releasing oxygen (O2) and hydrogen ions (H+).',
      'Water is split: 2 H',
      '+ light → 2 NADPH + 2 H',
      'The overall equation is 6CO',
      'O + 2 NADP',
      'mol/L', '(l)', 'α', 'µ',
      'The concentration is 2 mol/L and the gas (g) escapes.',
      'and/or',
      COINS_SHORT, COINS_LONG,
    ]);
    const byOrig = new Map((json.translations || []).map((t) => [t.original, t]));
    check('HTTP 200', status === 200, status);
    const intact = (o) => { const t = byOrig.get(o); return t && t.translated === o; };
    for (const f of ['O', 'H', 'H+', 'O2', 'H2O', '6CO2', 'C6H12O6', '6CO2 + 6H2O']) {
      check(`fragment ${f} intact`, intact(f), byOrig.get(f));
    }
    check('"O" skipped (not HAI)', byOrig.get('O') && byOrig.get('O').translated === 'O' && byOrig.get('O').skipped === true, byOrig.get('O'));
    check('"energy" -> "energi", never "Tenaga Ahli"', byOrig.get('energy') && byOrig.get('energy').translated === 'energi', byOrig.get('energy'));
    check('"water" -> "air", never "panas"', byOrig.get('water') && byOrig.get('water').translated === 'air', byOrig.get('water'));
    check('"Photosynthesis" -> "Fotosintesis"', byOrig.get('Photosynthesis') && /fotosintesis/i.test(byOrig.get('Photosynthesis').translated), byOrig.get('Photosynthesis'));
    const s1 = byOrig.get('Photosynthesis produces oxygen and glucose from carbon dioxide and water.');
    check('sentence keeps meaning, no junk', !!s1 && !/Tenaga Ahli|SKK Migas|panas|HAI/i.test(s1.translated) && /fotosintesis/i.test(s1.translated), s1 && s1.translated);
    const s2 = byOrig.get('The overall equation for photosynthesis is 6CO2 + 6H2O -> C6H12O6 + 6O2.');
    check('equation sentence keeps formulas intact', !!s2 && s2.translated.includes('6CO2') && s2.translated.includes('6H2O') && s2.translated.includes('C6H12O6') && s2.translated.includes('6O2'), s2 && s2.translated);
    const s3 = byOrig.get('Water (H2O) is split during the light reactions, releasing oxygen (O2) and hydrogen ions (H+).');
    check('H2O/O2/H+ intact inside sentence', !!s3 && s3.translated.includes('H2O') && s3.translated.includes('O2') && s3.translated.includes('H+') && !/HAI|jam\+/i.test(s3.translated), s3 && s3.translated);
    // Mixed nodes (shim collects prose+formula in one node): inline
    // masking must keep the formula tokens and stop "H" -> "jam".
    const m1 = byOrig.get('Water is split: 2 H');
    check('mixed "Water is split: 2 H" keeps "2 H" (not "2 jam")', !!m1 && m1.translated.includes('2 H') && !/jam/.test(m1.translated), m1 && m1.translated);
    const m2 = byOrig.get('+ light → 2 NADPH + 2 H');
    check('mixed "+ light → 2 NADPH + 2 H" keeps "2 H" (not "2 jam")', !!m2 && m2.translated.includes('2 H') && m2.translated.includes('NADPH') && !/jam/.test(m2.translated), m2 && m2.translated);
    const m3 = byOrig.get('The overall equation is 6CO');
    check('mixed "The overall equation is 6CO" keeps "6CO"', !!m3 && m3.translated.includes('6CO'), m3 && m3.translated);
    const m4 = byOrig.get('O + 2 NADP');
    check('mixed "O + 2 NADP" keeps "O" and "NADP"', !!m4 && /(^| )O( |$)/.test(m4.translated) && m4.translated.includes('NADP') && !/HAI/.test(m4.translated), m4 && m4.translated);
    // Units / Greek / state symbols (ronde 2): Google mangles these
    // lone fragments ("mol/L" -> vulgar, "(l)" -> "(aku)", "α" -> "A").
    check('"mol/L" intact (never vulgar)', byOrig.get('mol/L') && byOrig.get('mol/L').translated === 'mol/L', byOrig.get('mol/L'));
    check('"(l)" intact (never "(aku)")', byOrig.get('(l)') && byOrig.get('(l)').translated === '(l)', byOrig.get('(l)'));
    check('"α" intact (never "A")', byOrig.get('α') && byOrig.get('α').translated === 'α', byOrig.get('α'));
    check('"µ" intact (never "M")', byOrig.get('µ') && byOrig.get('µ').translated === 'µ', byOrig.get('µ'));
    const u1 = byOrig.get('The concentration is 2 mol/L and the gas (g) escapes.');
    check('units/state intact inside sentence', !!u1 && u1.translated.includes('mol/L') && u1.translated.includes('(g)') && !/jalang|aku/.test(u1.translated), u1 && u1.translated);
    const u2 = byOrig.get('and/or');
    check('"and/or" NOT masked (still translated, no placeholder leak)', !!u2 && !/⟦/.test(u2.translated) && /dan|atau|and/i.test(u2.translated), u2 && u2.translated);
    check('source never mymemory', json.source !== 'mymemory' && !/mymemory/.test(JSON.stringify(json)), json.source);
    check('COinS short skipped (not failed)', byOrig.get(COINS_SHORT) && byOrig.get(COINS_SHORT).skipped === true && byOrig.get(COINS_SHORT).failed === false && byOrig.get(COINS_SHORT).translated === COINS_SHORT, byOrig.get(COINS_SHORT));
    check('COinS long (>1500) skipped, request ok', byOrig.get(COINS_LONG) && byOrig.get(COINS_LONG).skipped === true && byOrig.get(COINS_LONG).failed === false && json.status === 'ok', { status: json.status, item: byOrig.get(COINS_LONG) });
  } catch (e) {
    console.log('  FAIL live route unreachable: ' + e.message + ' (start staging first: PORT=3331 npm run start)');
    failures++;
  }
  console.log(`\nRESULT: ${passes} passed, ${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})();
