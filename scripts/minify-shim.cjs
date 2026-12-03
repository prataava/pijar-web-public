/* Minify the bridge shim (R3, PERF-BASELINE.md).
 *
 * Reads the source of truth (lib/bridge-shim.ts), extracts + cooks the
 * BRIDGE_SHIM template literal (same technique as the hardening worker's
 * extract-shim.cjs: the .ts source escapes backslashes, so the raw span
 * must be evaluated as a template literal to get the real JS), minifies it
 * with terser (comments + whitespace removed, local identifiers mangled),
 * and writes lib/bridge-shim.min.ts (GENERATED — never edit by hand).
 *
 * The minified shim is served as an external file (R2, /shim.js) and
 * injected by reference from the proxy, so the 57 KB inline script no
 * longer rides inside every proxied HTML page.
 *
 * Safety:
 * - The shim source is NEVER edited here; only its shape changes.
 * - After minifying, the script asserts the output still parses and still
 *   contains every tripwire marker (string literals the shim's behaviour
 *   depends on — identifiers may be mangled, strings never are).
 * - A 12-hex sha256 of the minified bytes is exported as
 *   BRIDGE_SHIM_MIN_HASH so the proxy can version the <script src> URL
 *   (/shim.js?v=<hash>); the route serves it immutable, and a shim
 *   change automatically produces a fresh URL instead of serving a stale
 *   cached copy to returning browsers.
 *
 * Runs automatically before every build ("prebuild" in package.json) so
 * the committed generated file can never drift from the source; it is
 * also committed so `tsc` works on a fresh checkout without a build.
 *
 * Usage: node scripts/minify-shim.cjs
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { minify } = require("terser");

const REPO = path.resolve(__dirname, "..");
const SRC = path.join(REPO, "lib", "bridge-shim.ts");
const OUT = path.join(REPO, "lib", "bridge-shim.min.ts");

// String literals that MUST survive minification (the shim's tripwires and
// relay behaviour depend on them; terser never renames string contents).
// Identifiers are deliberately NOT listed here — mangling renames them.
const MARKERS = [
  "fullscreenchange",
  "fullscreenerror",
  "pointerlockchange",
  "gesturestart",
  "isExtended",
  "wakeLock",
  "display-mode",
  "fullscreen",
  "beforeprint",
  "afterprint",
  "selectstart",
  "contextmenu",
  "dragstart",
  "pointermove",
  "touchstart",
  "pijar-nav",
  "pijar-nav-start",
  "pijar-shortcut",
  "pijar-desktop-mode",
  "pijar-translate",
  "pijar-translate-collect",
  // RONDE 2 (ITEM 1): tabel simbol unsur — perlindungan rumus
  // (strip regex + daftar unsur) harus selamat dari minifikasi.
  "He|Li|Be|Ne|Na|Mg|Al|Si|Cl|Ar|Ca",
  "pijar-translate-state",
  "pijar-translate-images",
  "pijar-translate-ocr",
  "pijar-translate-ocr-error",
  "pijar-translate-ocr-done",
  "apply-ocr",
  "collect-ocr",
  "clear-ocr",
  "/ocr/worker.min.js",
  "__pijar_desktop",
  "__pijar_exam",
  "/pijar-api/exam",
  "siswa.pijarsekolah.id",
  "user-select",
  "visibilitychange",
  "pagehide",
  "popstate",
  "matchMedia",
  "requestFullscreen",
  "requestPointerLock",
  "PrintScreen",
];

async function main() {
  const src = fs.readFileSync(SRC, "utf8");
  const i = src.indexOf("BRIDGE_SHIM");
  if (i === -1) throw new Error("BRIDGE_SHIM not found in lib/bridge-shim.ts");
  const open = src.indexOf("`", i);
  const close = src.indexOf("`", open + 1);
  if (open === -1 || close === -1) {
    throw new Error("BRIDGE_SHIM template delimiters not found");
  }
  const raw = src.slice(open + 1, close);
  if (raw.includes("${") || raw.includes("`")) {
    throw new Error(
      "unsafe template content: shim must contain no ${...} or backticks",
    );
  }
  // Cook the template literal: the .ts source escapes backslashes, so the
  // raw span is not the real JS until evaluated as a template literal.
  const shim = new Function("return `" + raw + "`")();
  if (typeof shim !== "string" || shim.length < 1000) {
    throw new Error("cooked shim looks wrong: " + shim.length + " chars");
  }

  const result = await minify(shim, {
    compress: {},
    mangle: true,
    format: { comments: false },
  });
  if (result.error) throw result.error;
  const code = result.code;
  if (typeof code !== "string" || code.length < 1000) {
    throw new Error("minified shim looks wrong: " + (code && code.length));
  }

  // 1. Must still parse.
  new Function(code);

  // 2. Every tripwire marker must survive.
  const missing = MARKERS.filter((m) => !code.includes(m));
  if (missing.length > 0) {
    throw new Error("minified shim lost markers: " + missing.join(", "));
  }

  // 3. ANTI-KORUPSI RUMUS (RONDE 2, ITEM 1, 3 Des 2026): backslash
  // yang ditulis polos di template literal lib/bridge-shim.ts
  // dimakan evaluasi template di atas ("\s" -> "s", "\-" -> "-").
  // Di regex strip rumus itu menghasilkan kelas "s+-−" — range "+"
  // s.d. "−" yang menelan SEMUA huruf — sehingga __trFormulaInfo
  // selalu null dan TIDAK ADA perlindungan rumus yang hidup di shim
  // yang disajikan (fragmen "+ 6H"/"O → C"/"H"/"O" lolos ke mesin
  // dan "O" menjadi "HAI"). Perbaikannya ada di sumber (escape
  // digandakan di bridge-shim.ts); tripwire ini memastikan
  // korupsinya tidak pernah lolos lagi diam-diam:
  //  (a) kelas korup "s+-" tidak boleh muncul di output;
  //  (b) regex strip rumus harus tetap mengandung \s (spasi) —
  //      sesudah cook + minify, kelas itu harus memuat "\s".
  // Bila salah satu gagal, build GAGAL dengan pesan yang jelas —
  // jangan "perbaiki" dengan menghapus assertion ini.
  if (code.includes("s+-")) {
    throw new Error(
      "minified shim CORRUPT: formula strip regex contains 's+-' " +
        "(template-cook ate a backslash: /\\s/ written single in " +
        "lib/bridge-shim.ts becomes /s/ — double the escapes there)",
    );
  }
  if (!/\[0-9[^\]]*\\s[^\]]*\]/.test(code)) {
    throw new Error(
      "minified shim CORRUPT: formula strip regex lost its \\s " +
        "(whitespace) member — formula fragments with spaces " +
        "('+ 6H', 'O → C') would leak to the translator",
    );
  }

  const hash = crypto
    .createHash("sha256")
    .update(code, "utf8")
    .digest("hex")
    .slice(0, 12);
  const out =
    `/** GENERATED by scripts/minify-shim.cjs from lib/bridge-shim.ts — DO NOT EDIT.\n` +
    ` * Regenerated on every build (package.json "prebuild"). Source of truth is\n` +
    ` * lib/bridge-shim.ts; this file only changes the shim's shape (comments and\n` +
    ` * whitespace removed, local identifiers mangled), never its behaviour.\n` +
    ` * Original: ${shim.length} chars -> minified: ${code.length} chars.\n` +
    ` * BRIDGE_SHIM_MIN_HASH is the first 12 hex chars of the sha256 of the\n` +
    ` * minified bytes; the proxy versions the <script src> URL with it so a\n` +
    ` * shim change is never hidden behind the route's immutable cache.\n` +
    ` */\n` +
    `export const BRIDGE_SHIM_MIN = ${JSON.stringify(code)};\n` +
    `export const BRIDGE_SHIM_MIN_HASH = ${JSON.stringify(hash)};\n` +
    `export const BRIDGE_SHIM_MIN_BYTES = ${code.length};\n`;
  fs.writeFileSync(OUT, out);
  console.log(
    `minify-shim: ${shim.length} -> ${code.length} chars ` +
      `(${(100 * code.length / shim.length).toFixed(1)}%), hash ${hash}, markers ${MARKERS.length}/${MARKERS.length} OK`,
  );
}

main().catch((e) => {
  console.error("minify-shim FAILED:", e && e.message ? e.message : e);
  process.exit(1);
});
