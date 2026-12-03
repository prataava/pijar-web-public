// POST /api/translate
//
// Terjemah teks Inggris -> Indonesia untuk web Pijar publik:
//  - seleksi teks (gelembung "Terjemah", app/page.tsx)
//  - terjemah seluruh halaman (parent fetch, shim hanya terima hasil
//    via postMessage — lihat /tmp/translate-code-map.md).
//
// Mesin gratis tanpa key (diuji 2 Des 2026, lihat
// /tmp/translate-investigation.md):
//  1. UTAMA: Google Translate gratis client=gtx —
//     GET https://translate.googleapis.com/translate_a/single
//       ?client=gtx&sl=auto&tl=id&dt=t&q=<teks>
//     Tanpa key, JSON. Parse: gabungan data[0][i][0]; bahasa terdeteksi
//     di data[2]. JANGAN pakai client=webapp (403) atau
//     translate.google.com/m (302). Catatan penting: endpoint ini
//     TIDAK memblokir IP egress Vercel (kebalikan Google Search) —
//     justru request langsung dari VM kena 429 "Sorry...".
//  2. CADANGAN: Google Translate client=dict-chrome-ex —
//     endpoint & format respons SAMA persis dengan gtx, hanya
//     parameter client yang beda, tapi bucket rate-limit-nya
//     TERPISAH: terbukti dari VM mengembalikan 200 + terjemahan
//     benar ("Halo dunia, ini adalah ujian layanan terjemahan.")
//     di menit yang sama gtx mengembalikan 429, 5x beruntun 200
//     (~0,8–1,0 dtk), teks 1394 karakter OK, deteksi "id" OK,
//     sl=en OK. Jadi ini BUKAN mesin beda vendor, melainkan jalur
//     kedua ke backend Google yang sama — tetap berguna sebagai
//     cadangan ketika gtx 429, karena
//     429-nya tidak menular antar client.
//     TEMUAN 5 (3 Des 2026): dict DIPINDAH ke posisi kedua rantai
//     (gtx -> dict -> MyMemory), MENGGANTIKAN MyMemory yang dulu
//     kedua. Alasan terukur: saat MyMemory masih punya kuota, bulk
//     SELALU jatuh ke MyMemory (kualitas kata-per-kata, kasar —
//     artefak "pada 1894," untuk "and", frasa berulang, sisa kata
//     Inggris — teramati live 17:45 3 Des, tes singkat live
//     mengembalikan source mymemory) dan dict tidak pernah dicoba.
//     dict = backend Google yang sama (kualitas jauh di atas
//     MyMemory) dan terbukti menangani bulk di staging (GATE2:
//     100% paragraf, 3/3 run).
//  3. DULU ADA — MyMemory, DIHAPUS ronde 2 (3 Des 2026, ITEM 1):
//     GET https://api.mymemory.translated.net/get
//       ?q=<teks>&langpair=en|id
//     BUKTI (respons mentah, 3 Des 2026): MyMemory mengembalikan
//     segmen Translation Memory yang SALAH untuk kata umum —
//     "energy" -> "Tenaga Ahli" (match 0.99, MateCat TM),
//     "water" -> "panas" (match 1.0, MateCat TM). Segmen TM itu
//     berasal dari dokumen energi/hukum Indonesia yang tidak ada
//     hubungannya dengan artikel yang diterjemahkan — persis sampah
//     "Tenaga Ahli"/"SKK Migas" yang teramati live di artikel
//     Photosynthesis. MyMemory hanya dipakai bila kedua jalur
//     Google 429 — jadi tepat saat upstream terdegradasi (halaman
//     besar), fragmen-fragmen pendek ("energy", "water", kata
//     tautan) jatuh ke TM dan ditempel sebagai terjemahan.
//     Dihapus dari rantai: bila kedua jalur Google gagal, item
//     dikembalikan failed:true + teks asli (jauh lebih baik dari
//     sampah — halaman tetap terbaca, runner me-retry di akhir run
//     dan toast akhir jujur "sebagian gagal"). JANGAN masukkan lagi
//     mesin berbasis TM tanpa validasi output (lihat
//     isJunkTranslation di bawah).
//  4. Fallback akhir per item: kembalikan teks asli + failed:true
//     (JANGAN kosongkan teks — halaman/seleksi tetap terbaca).
// LibreTranslate TIDAK dipakai: instance resmi sekarang wajib key,
// semua instance komunitas yang dicoba mati (502/timeout). Lingva
// juga gagal (503 / Cloudflare).
// Riset mesin ketiga 3 Des 2026 (Item 5, bukti di /tmp/item5-research-*.log):
//  - Bing ttranslatev3: GAGAL — token AbusePreventionHelper + key
//    diambil dari bing.com/translator, tetap {"statusCode":205}.
//  - DeepL web jsonrpc (www2.deepl.com, LMT_handle_texts &
//    LMT_handle_jobs, payload modern + client=chrome-extension,1.28.0):
//    GAGAL — "You're using an older version of DeepL" (versi klien
//    lama ditolak server; tanpa kunci API tidak ada jalur gratis).
//  - Microsoft Edge Translator (api-edge.cognitive.microsofttranslator.com):
//    GAGAL — 401, butuh kredensial.
//  - Reverso (api.reverso.net) & Glosbe (gapi): GAGAL — Cloudflare
//    challenge, tidak bisa dilewati dari server.
//  - Apertium (api.apertium.org): GAGAL — koneksi gagal total dari VM
//    (HTTP 000, 2x percobaan) + tidak ada pasangan eng-ind.
//  - Yandex tr.json v1: GAGAL — 410 "no longer active"; v1.5 butuh key.
//  - Papago n2mt: GAGAL — butuh auth perangkat, tanpa itu hanya HTML.
//  - SimplyTranslate (engine google/deepl): GAGAL — 200 tapi
//    translated_text kosong.
//  - Google client=te: GAGAL — 403.
//  - HuggingFace Inference: TIDAK dicoba — butuh token akun (kunci),
//    di luar aturan "gratis tanpa kunci".
//
// Pola disalin dari app/api/gsearch/route.ts (struktur yang sama):
// runtime="nodejs", dynamic="force-dynamic", validasi pesan Indonesia,
// cache in-memory, rate-limit token bucket 40 burst / 30 req/menit/IP
// -> 429 + Retry-After, timeout 8 dtk per percobaan, respons selalu
// Cache-Control: no-store.
// Beda dari gsearch: cache TTL 1 jam (terjemahan deterministik,
// bukan hasil search yang cepat basi) dan maks 500 entri.
// Cookie/session TIDAK diteruskan ke provider terjemah.

import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FETCH_TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 jam
const CACHE_MAX_ENTRIES = 500;
// Limiter token bucket per IP (DESAIN §D3, 3 Des 2026): kapasitas 40
// menelan satu sesi halaman besar penuh (teks 10–19 req + OCR ≤20 +
// recollect) bila datang berbarengan; laju berkelanjutan tetap
// 30/menit (1 token per 2 dtk) seperti sebelumnya.
const RATE_BUCKET_CAPACITY = 40;
const RATE_REFILL_MS = 2_000; // 1 token per 2 dtk = 30/menit
// Plafon request (DESAIN §D1): batch klien 80 item / 14.000 karakter
// harus muat; item tunggal sampai 1.500 karakter (= 1 chunk gtx).
const MAX_ITEMS = 100;
const MAX_ITEM_CHARS = 1500;
const MAX_TOTAL_CHARS = 16_000;
// Paralelisme + budget per request (DESAIN §D1): 6 item dikerjakan
// bersamaan; request tidak boleh menggantung — sesudah 25 dtk, item
// yang belum diproses dikembalikan failed:true (status partial).
const ITEM_CONCURRENCY = 6;
const REQUEST_BUDGET_MS = 25_000;
// Chunk upstream: gtx aman sampai ~2000 karakter (teruji), tapi
// potong per ~1500 agar aman dari batas panjang URL.
const GTX_CHUNK_CHARS = 1500;
// Jeda antar request upstream agar tidak memicu 429 Google di masa
// depan (IP egress Vercel shared).
const UPSTREAM_DELAY_MS = 150;

const TRANSLATE_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

export type TranslateStatus = "ok" | "partial" | "error";
export type TranslateSource = "google-gtx" | "google-dict" | "mixed";
export type TranslationItem = {
  original: string;
  translated: string;
  sourceLang: string;
  failed: boolean;
  skipped: boolean;
};
export type TranslateResponse = {
  status: TranslateStatus;
  translations: TranslationItem[];
  source: TranslateSource;
  message?: string;
  /** Kode mesin untuk 429 ("rate_limited") — klien membedakan dari
   *  gagal mesin tanpa menebak dari pesan (DESAIN §D3). */
  code?: string;
};

/* ---------- cache + rate-limit in-memory (per instance server) ---------- */
type CacheValue = {
  translated: string;
  sourceLang: string;
  failed: boolean;
  skipped: boolean;
  source: "google-gtx" | "google-dict";
};
const cache = new Map<string, { at: number; body: CacheValue }>();
// Token bucket per IP (DESAIN §D3): { tokens, updatedAt }; isi ulang
// lazy saat request datang — tidak ada timer latar.
const rateBuckets = new Map<string, { tokens: number; updatedAt: number }>();

function cacheGet(key: string): CacheValue | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.body;
}
function cacheSet(key: string, body: CacheValue) {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), body });
}
/** Token bucket per IP (DESAIN §D3): ambil 1 token; true = tidak ada
 *  token (rate limited). Isi ulang lazy: 1 token per RATE_REFILL_MS,
 *  kapasitas RATE_BUCKET_CAPACITY. */
function rateLimited(ip: string): boolean {
  const now = Date.now();
  let bucket = rateBuckets.get(ip);
  if (!bucket) {
    bucket = { tokens: RATE_BUCKET_CAPACITY, updatedAt: now };
    rateBuckets.set(ip, bucket);
  }
  const refilled = Math.min(
    RATE_BUCKET_CAPACITY,
    bucket.tokens + (now - bucket.updatedAt) / RATE_REFILL_MS,
  );
  bucket.tokens = refilled;
  bucket.updatedAt = now;
  if (bucket.tokens < 1) return true;
  bucket.tokens -= 1;
  return false;
}

/* ---------- util ---------- */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
/** Normalisasi untuk kunci cache: rapikan spasi, huruf kecil TIDAK
 *  dipakai (terjemahan peka huruf besar/kecil di awal kalimat). */
function normKey(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}
/** Decode HTML entity di hasil terjemahan mentah (Google kadang
 *  mengembalikan "&#x0D;", "&amp;", "&#39;" tanpa decode). Tangani
 *  entity bernama umum, numerik desimal (&#13;) dan heksadesimal
 *  (&#x0D;). Entity yang tidak dikenal dibiarkan apa adanya. CR hasil
 *  decode dinormalisasi ke LF agar tidak ada carriage return liar
 *  di hasil. */
function decodeHtmlEntities(s: string): string {
  const named: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: "\u00a0",
  };
  const decoded = s.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g,
    (m, body: string) => {
      if (body[0] === "#") {
        const hex = body[1] === "x" || body[1] === "X";
        const code = parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
        if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return m;
        // Buang karakter kontrol C0 (kecuali tab/LF/CR) hasil decode.
        if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d)
          return "";
        try {
          return String.fromCodePoint(code);
        } catch {
          return m;
        }
      }
      return named[body] ?? m;
    },
  );
  return decoded.replace(/\r\n?/g, "\n");
}

/* ---------- heuristik lokal Bahasa Indonesia (P1, Des 2026) ----------
 * Dipakai SEBELUM upstream supaya kalimat Indonesia tidak dikirim ke
 * Google (hemat kuota + tidak salah terdeteksi sebagai Inggris
 * sarat kata serapan, mis. "internet / system / digital / data").
 * Hanya kata UTUH yang dihitung (bukan substring — "di" di dalam
 * "digital" tidak dihitung). Pola ejaan yang dipakai sengaja sempit
 * (-nya, meng-/meny-) karena pola longgar ("sy", "ng", "me-") justru
 * mengenai kata Inggris ("system", "mental", "message").
 * Aturan: lewati bila >= 2 kata fungsi, atau >= 1 kata fungsi + >= 1
 * pola, atau >= 2 pola. Tambahan (Des 2026): SATU kata penanda kuat
 * (mis. "selamat") sudah cukup — frasa pendek yang umum seperti
 * "Selamat pagi" / "Terima kasih" punya 0 kata fungsi dan 0 pola,
 * tapi jelas Indonesia. Daftar penanda sengaja TIDAK berisi kata yang
 * juga kata Inggris ("sore", "halo") supaya frasa Inggris pendek
 * ("Good morning", "Hello world") tidak ikut ter-skip.
 * Tambahan (ITEM 3, Des 2026): label UI pendek — SATU kata fungsi
 * (>= 3 huruf) sudah cukup bila teks <= 4 kata ("Login dengan
 * Google"), dan satu kata serapan yang ejaannya sama di kedua bahasa
 * ("Email") dilewati bila teks hanya kata itu saja. Tanpa ini
 * mesin (dulu MyMemory, yang tidak mendeteksi bahasa) merusak label
 * Indonesia pendek yang lolos: "Ubah Alamat Email" -> "Alamat Email",
 * "Email" -> "Surel". */
/* ---------- backstop rumus (ITEM 2, Des 2026) ----------
 * Mesin terjemah merusak rumus kimia telanjang: "CO" -> "BERSAMA",
 * "6H" -> "6 jam", "O" -> "HAI" (lihat lib/bridge-shim.ts
 * __trIsFormulaText — aturan yang SAMA; bila satu diubah, ubah yang
 * lain). Teks yang SELURUHNYA rumus dikembalikan apa adanya tanpa
 * memanggil mesin. Ini menutup semua jalur yang langsung memanggil
 * route ini: terjemah halaman (bila ada rumus lolos dari shim),
 * terjemah seleksi, dan baris OCR. Teks biasa tidak kena: sesudah
 * spasi/angka/operator dibuang, sisa harus tersusun dari simbol
 * unsur tabel periodik ("HELLO"/"DNA"/"Photosynthesis" gagal),
 * lalu harus ada angka ("CO2", "H2SO4"), simbol 2-huruf ("NaCl"),
 * atau tepat 2 simbol 1-huruf ("CO"). */
const ELEMENT_SYMBOLS =
  "He|Li|Be|Ne|Na|Mg|Al|Si|Cl|Ar|Ca|Sc|Ti|Cr|Mn|Fe|Co|Ni|Cu|Zn|Ga|Ge|As|Se|Br|Kr|Rb|Sr|Zr|Nb|Mo|Tc|Ru|Rh|Pd|Ag|Cd|In|Sn|Sb|Te|Xe|Cs|Ba|La|Ce|Pr|Nd|Pm|Sm|Eu|Gd|Tb|Dy|Ho|Er|Tm|Yb|Lu|Hf|Ta|Re|Os|Ir|Pt|Au|Hg|Tl|Pb|Bi|Po|At|Rn|Fr|Ra|Ac|Th|Pa|Np|Pu|Am|Cm|Bk|Cf|Es|Fm|Md|No|Lr|Rf|Db|Sg|Bh|Hs|Mt|Ds|Rg|Cn|Nh|Fl|Mc|Lv|Ts|Og|H|B|C|N|O|F|P|S|K|V|Y|I|W|U";
const ELEMENT_SEQ_RE = new RegExp(`^(?:${ELEMENT_SYMBOLS})+$`);
const ELEMENT_GLOBAL_RE = new RegExp(`(?:${ELEMENT_SYMBOLS})`, "g");
const FORMULA_STRIP_RE =
  /[0-9\u2080-\u2089\u00B2\u00B3\u00B9\u2070-\u2079\u207A\u207B\s+\-−→⇌=·•().,/:^]+/g;
const FORMULA_DIGIT_RE = /[0-9\u2080-\u2089\u00B2\u00B3\u00B9\u2070-\u2079]/;
function formulaInfo(
  text: string,
): { symbols: number; hasDigit: boolean; hasTwoLetter: boolean } | null {
  const t = text.trim();
  if (!t || !/[A-Za-z]/.test(t)) return null;
  const rest = t.replace(FORMULA_STRIP_RE, "");
  if (!rest || !ELEMENT_SEQ_RE.test(rest)) return null;
  const syms = rest.match(ELEMENT_GLOBAL_RE);
  if (!syms || syms.join("") !== rest) return null;
  return {
    symbols: syms.length,
    hasDigit: FORMULA_DIGIT_RE.test(t),
    hasTwoLetter: syms.some((s) => s.length === 2),
  };
}
/** Teks yang seluruhnya rumus kimia — kembalikan apa adanya.
 * RONDE 2 (ITEM 1, 3 Des 2026): ditambah SIMBOL TUNGGAL + MUATAN.
 * Bukti live: fragmen "O" (pecahan H<sub>2</sub>O — shim lama tidak
 * menahannya, lihat lib/bridge-shim.ts) diterjemahkan Google
 * dict-chrome-ex menjadi "HAI" ("H2O" -> "H2 HAI", "O2" -> "HAI2").
 * Satu huruf unsur ("O", "H", ...) + muatan opsional ("H+", "O-",
 * "H⁺") kini dilewati tanpa mesin. Trade-off yang disadari: kata
 * ganti Inggris "I" (satu huruf, juga simbol iodin) ikut dilewati —
 * node satu huruf "I" di halaman artikel praktis tidak ada (kata
 * ganti selalu menempel dalam kalimat), dan dibiarkan Inggris jauh
 * lebih aman daripada dirusak mesin. */
function isFormulaText(text: string): boolean {
  const info = formulaInfo(text);
  if (!info) return false;
  if (info.hasDigit || info.hasTwoLetter || info.symbols === 2) return true;
  if (info.symbols === 1) {
    const t = text.trim();
    // Simbol tunggal telanjang ("O", "H") atau bermuatan ("H+", "O-").
    if (/^[A-Za-z]$/.test(t)) return true;
    if (/^[A-Za-z][+\-−⁺⁻]$/.test(t)) return true;
  }
  return false;
}
/* ---------- metadata kutipan COinS/OpenURL (RONDE 2, ITEM 1 — lanjutan) ----------
 * Atribut title <span class="Z3988"> Wikipedia berisi metadata kutipan
 * mesin (mis. "ctx_ver=Z39.88-2004&rft_val_fmt=info%3Aofi%2Ffmt%3Akev%2F..."),
 * BUKAN teks manusia. Google gagal menerjemahkan string URL-encoded
 * panjang ini (null dari kedua mesin — terbukti live 3 Des 2026: 18 teks
 * gagal deterministik di 3 run E2E, semuanya ctx_ver=...), sehingga run
 * berakhir "sebagian gagal" padahal isinya bukan konten. Lewati apa
 * adanya (skipped:true, bukan failed) — seperti rumus. Pola sengaja
 * sempit: awalan ctx_ver=Z39.88 atau penanda rft_val_fmt= (khas OpenURL,
 * mustahil muncul dalam kalimat biasa). */
function isCoinsText(text: string): boolean {
  const t = text.trim();
  return /^ctx_ver=Z39\.88/i.test(t) || t.includes("rft_val_fmt=");
}
/* ---------- validasi junk (RONDE 2, ITEM 1) ----------
 * Jaring pengaman bila sebuah mesin mengembalikan terjemahan yang
 * jelas-jelas bukan terjemahan input (segmen Translation Memory
 * dari dokumen lain). Daftar ini HANYA berisi frasa yang terbukti
 * muncul sebagai sampah live dan mustahil menjadi terjemahan sah
 * dari teks Inggris umum yang dikirim route ini: "Tenaga Ahli"
 * (TM untuk "energy") dan "SKK Migas" (nama lembaga, dari segmen
 * TM dokumen energi/hukum). Sengaja TIDAK berisi kata umum
 * ("panas", "migas", "gas bumi") — kata-kata itu bisa menjadi
 * terjemahan sah dalam konteks lain, dan sumbernya (MyMemory)
 * sudah dihapus dari rantai (lihat header). Bila output cocok,
 * mesin itu dianggap gagal dan rantai lanjut ke mesin berikut;
 * bila semua gagal, item kembali failed:true + teks asli. */
const JUNK_OUTPUT_PHRASES = ["tenaga ahli", "skk migas"];
function isJunkTranslation(translated: string): boolean {
  const lower = translated.toLowerCase();
  return JUNK_OUTPUT_PHRASES.some((p) => lower.includes(p));
}
/* ---------- masking rumus di dalam kalimat (RONDE 2, ITEM 1) ----------
 * Proteksi whole-text (isFormulaText) tidak menutup rumus yang
 * menempel dalam kalimat — dan shim pun mengumpulkan node campuran
 * ("Water is split: 2 H", "O + 2 NADP", "+ light → 2 NADPH + 2 H"):
 * Google menerjemahkan "H" lepas itu sebagai "jam" (H = hour) —
 * "Water is split: 2 H" -> "Air terbelah: 2 jam" (terbukti di
 * staging, 3 Des 2026). Jadi sebelum teks dikirim ke mesin, token
 * rumus di dalam kalimat DIGANTI placeholder "⟦n⟧" (lolos utuh
 * lewat Google — teruji: "Water is split: 2 ⟦0⟧" -> "Air terbelah:
 * 2 ⟦0⟧"), lalu dikembalikan sesudah terjemahan. Bila placeholder
 * hilang/rusak di output, hasil mesin itu DITOLAK (coba mesin
 * berikut, lalu failed:true + teks asli) — jangan pernah menempel
 * hasil yang kehilangan rumusnya.
 * Kandidat dicari dengan regex kata-utuh (\b di kedua ujung supaya
 * "Ph" di "Photosynthesis" tidak ikut — sesudah "Ph" tidak ada
 * batas kata), lalu DIVALIDASI dengan formulaInfo yang sama
 * (tersusun dari simbol unsur + angka / 2 simbol / bermuatan /
 * simbol tunggal). "I"/"A" tidak pernah di-mask (kata Inggris).
 * False positive hanya berarti token itu dibiarkan Inggris — tidak
 * pernah dirusak. */
const FORMULA_TOKEN_RE =
  /\b\d*\s*(?:[A-Z][a-z]?[0-9\u2080-\u2089\u00B2\u00B3\u00B9\u2070-\u2079]*)+(?:[+\-⁺⁻])?\b/g;
function isFormulaToken(candidate: string): boolean {
  const t = candidate.trim();
  const info = formulaInfo(t);
  if (!info) return false;
  if (info.hasDigit || info.hasTwoLetter || info.symbols === 2) return true;
  if (info.symbols === 1) {
    if (/^[A-Z]$/.test(t)) return t !== "I" && t !== "A";
    if (/^[A-Z][+\-−⁺⁻]$/.test(t)) return true;
    if (/^\d+\s*[A-Z]$/.test(t)) return true;
  }
  return false;
}
function maskFormulas(text: string): {
  maskedText: string;
  tokens: string[];
} {
  const tokens: string[] = [];
  const take = (m: string): string => {
    const idx = tokens.length;
    tokens.push(m);
    return `⟦${idx}⟧`;
  };
  let out = text.replace(FORMULA_TOKEN_RE, (m) => {
    if (!isFormulaToken(m)) return m;
    return take(m);
  });
  // (b) Satuan "X/Y" (RONDE 2): "mol/L" diterjemahkan Google
  // menjadi "perempuan jalang" (terbukti live + staging, dict).
  // Hanya bila salah satu sisi adalah satuan yang dikenal — jadi
  // "and/or" (bukan satuan) tetap diterjemahkan normal.
  out = out.replace(
    /\b[A-Za-zµ]{1,4}\d*\s*\/\s*[A-Za-zµ]{1,4}\d*\b/g,
    (m) => {
      const sides = m.split(/\s*\/\s*/);
      const bare = (s: string): string => s.replace(/[0-9]/g, "");
      if (sides.some((s) => UNIT_WORDS.has(bare(s)))) return take(m);
      return m;
    },
  );
  // (c) Huruf Yunani / mikro lepas (RONDE 2): "α" -> "A", "µ" ->
  // "M", "Δ" -> "D" di Google (terbukti staging). Token yang
  // mengandung huruf Yunani/µ + huruf ASCII berikutnya ("ΔG")
  // di-mask utuh; huruf Yunani di dalam kata Latin ("alpha")
  // tidak kena (bukan karakter Yunani).
  out = out.replace(/[α-ωΑ-Ωµ][A-Za-z]{0,3}/g, (m) => take(m));
  // (d) Simbol keadaan "(s)/(l)/(g)/(aq)" (RONDE 2): "(l)" ->
  // "(aku)" di Google (terbukti live + staging). Tanda kurung +
  // 1-2 huruf kecil di-mask utuh; penanda daftar "(a)"/"(x)"
  // ikut tertahan pun tidak masalah (dikembalikan apa adanya).
  out = out.replace(/\([a-z]{1,2}\)/g, (m) => take(m));
  return { maskedText: out, tokens };
}
/** Satuan yang dikenal (untuk validasi satuan "X/Y" — sisi yang
 *  bukan satuan tidak ikut di-mask). Sengaja peka huruf besar/kecil
 *  ("mol" ya, "Mol" bukan; "L" ya, "l" bukan). */
const UNIT_WORDS = new Set([
  "mol", "mmol", "µmol", "nmol", "pmol", "mg", "g", "kg", "kJ", "J",
  "cal", "kcal", "W", "m", "km", "cm", "mm", "nm", "µm", "mL", "L",
  "dL", "s", "ms", "min", "h", "M", "mM", "µM", "nM", "Pa", "kPa",
  "atm", "Hz", "kHz", "MHz", "N", "eV", "keV", "MeV", "cd", "oz",
  "lb", "ft", "in", "yd", "mi", "gal", "t", "kt",
]);
/** Kembalikan placeholder ke token rumus aslinya. null = output
 *  mesin merusak placeholder (hilang/duplikat) — hasil ditolak. */
function unmaskTranslation(
  translated: string,
  tokens: string[],
): string | null {
  let out = translated;
  const seen = new Set<number>();
  out = out.replace(/⟦(\d+)⟧/g, (m, n: string) => {
    const idx = parseInt(n, 10);
    if (!Number.isFinite(idx) || idx < 0 || idx >= tokens.length)
      return m;
    seen.add(idx);
    return tokens[idx];
  });
  if (seen.size !== tokens.length) return null;
  if (/⟦\d+⟧/.test(out)) return null;
  return out;
}
const ID_FUNCTION_WORDS = new Set([
  "yang", "dan", "di", "ke", "dari", "adalah", "silakan", "untuk",
  "dengan", "ini", "itu", "saya", "kami", "kita", "mereka", "dia",
  "kamu", "anda", "tidak", "juga", "sebagai", "dalam", "pada", "oleh",
  "akan", "bisa", "dapat", "harus", "karena", "jika", "atau", "tetapi",
  "sangat", "lebih", "semua", "setiap", "antara", "setelah", "sebelum",
  "saat", "ketika", "agar", "supaya", "bahwa", "belum", "sudah",
  "sedang", "masih", "ialah", "yakni", "kepada", "hingga", "sampai",
  "serta", "namun", "lalu", "kemudian", "tersebut", "telah",
]);
const ID_STRONG_WORDS = new Set([
  "selamat", "pagi", "siang", "malam", "terima", "kasih", "tolong",
  "maaf", "apa", "kabar", "bagaimana", "silahkan",
  // Label UI Indonesia (ITEM 3, Des 2026): kata-kata ini BUKAN kata
  // Inggris, jadi satu saja sudah cukup menandai teks Indonesia.
  // Tanpa ini label pendek Pijar ("Ubah Alamat Email", "Nomor
  // Peserta/Email/No. Telp", "Kirim Verifikasi") lolos ke mesin
  // yang menganggapnya Inggris dan merusaknya (dulu MyMemory:
  // "Ubah" hilang, "Telp" -> "Telepon", "Login" -> "Masuk"). Daftar ini sengaja
  // TIDAK berisi kata serapan yang juga kata Inggris ("login",
  // "detail", "google") — kata seperti itu tidak membuktikan bahasa.
  "ubah", "alamat", "nomor", "peserta", "telp", "telepon", "masuk",
  "keluar", "simpan", "batal", "batalkan", "lanjut", "kembali",
  "beranda", "profil", "sandi", "pengguna", "sekolah", "siswa",
  "pelajaran", "ujian", "soal", "jawaban", "nilai", "tugas", "jadwal",
  "pengumuman", "kehadiran", "verifikasi", "kirim", "lupa", "ingat",
  "akun", "pengaturan", "bantuan", "cari", "lihat", "mulai", "selesai",
  "kata", "sini", "sana", "situ", "mana",
]);
/* Kata serapan yang ejaannya SAMA persis dalam Bahasa Indonesia dan
 * Inggris, dan yang bentuk Indonesianya memang kata itu sendiri
 * ("Email", bukan "Surel"). Hanya berlaku bila SELURUH teks hanya
 * kata itu saja — "Email me the report" tetap diterjemahkan normal
 * karena bukan teks satu kata. */
const ID_SINGLE_LOANWORDS = new Set(["email"]);
/* Kata fungsi Inggris — TIDAK ada yang merupakan kata Indonesia, jadi
 * kemunculannya membuktikan ada klausa Inggris. Dipakai looksMixedEnglish
 * (di bawah) untuk teks CAMPURAN: soal ujian Inggris yang diberi glos
 * Indonesia dalam kurung, mis. "The past tense (bentuk lampau) of
 * "buy" is …" — deteksi Google (sl=auto) tertipu glos itu dan
 * mengembalikan lang="id", sehingga teks di-skip dan soal tetap Inggris
 * (video user 21:06 WIB 3 Des 2026: soal itu persis yang "gabisa").
 * Ambang >= 2 supaya satu kata serapan tidak memicu (mis. "Email me
 * the report" sudah terdeteksi "en" oleh Google; "Login dengan Google"
 * tidak mengandung satu pun kata di daftar ini). */
const EN_FUNCTION_WORDS = new Set([
  "the", "is", "are", "was", "were", "be", "been", "being", "am",
  "of", "to", "a", "an", "and", "or", "but", "in", "on", "for",
  "with", "by", "at", "from", "as",
  "he", "she", "it", "they", "we", "you", "this", "that", "these",
  "those", "what", "which", "when", "where", "who", "whom", "whose",
  "why", "how", "do", "does", "did", "have", "has", "had", "will",
  "would", "can", "could", "should", "not", "no", "every", "each",
  "some", "any", "all", "my", "your", "his", "her", "their", "our",
]);
function looksMixedEnglish(text: string): boolean {
  const words = text
    .toLowerCase()
    .replace(/[^a-z\s']/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  let n = 0;
  for (const w of words) if (EN_FUNCTION_WORDS.has(w)) n++;
  return n >= 2;
}
function looksIndonesian(text: string): boolean {
  const words = text
    .toLowerCase()
    .replace(/[^a-z\s']/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return false;
  // Satu kata penanda kuat sudah cukup (lihat ID_STRONG_WORDS).
  if (words.some((w) => ID_STRONG_WORDS.has(w))) return true;
  // Label satu kata yang memang sudah bentuk Indonesianya.
  if (words.length === 1 && ID_SINGLE_LOANWORDS.has(words[0])) return true;
  let funcCount = 0;
  let patternCount = 0;
  for (const w of words) {
    if (ID_FUNCTION_WORDS.has(w)) funcCount++;
    if (w.endsWith("nya") || w.startsWith("meng") || w.startsWith("meny"))
      patternCount++;
  }
  // Frasa PENDEK (<= 4 kata): SATU kata fungsi sudah cukup (ITEM 3).
  // Kata fungsi di daftar ini bukan kata Inggris, jadi satu saja
  // sudah membuktikan bahasa — mis. "Login dengan Google". Syarat
  // panjang >= 3 huruf supaya "di"/"ke" (2 huruf, bisa nama orang
  // Inggris seperti "Di Maria") tidak ikut memicu. Aturan lama
  // (>= 2 kata fungsi) tetap berlaku untuk teks yang lebih panjang.
  if (
    words.length <= 4 &&
    words.some((w) => w.length >= 3 && ID_FUNCTION_WORDS.has(w))
  )
    return true;
  return (
    funcCount >= 2 ||
    (funcCount >= 1 && patternCount >= 1) ||
    patternCount >= 2
  );
}
function fetchWithTimeout(
  url: string,
): Promise<{ status: number; body: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  return fetch(url, {
    headers: { "User-Agent": TRANSLATE_UA, Accept: "application/json" },
    redirect: "follow",
    signal: ctrl.signal,
  })
    .then(async (res) => ({ status: res.status, body: await res.text() }))
    .finally(() => clearTimeout(timer));
}

/**
 * Potong teks jadi chunk <= limit, diutamakan di batas kalimat
 * (".", "!", "?", baris baru). Tiap chunk membawa penanda apakah
 * sesudahnya perlu spasi saat digabung kembali (bila potongan berakhir
 * di akhir kalimat, chunk berikut kehilangan spasi pemisahnya).
 */
type Chunk = { text: string; spaceAfter: boolean };
function splitIntoChunks(text: string, limit: number): Chunk[] {
  const chunks: Chunk[] = [];
  let rest = text;
  while (rest.length > limit) {
    const slice = rest.slice(0, limit);
    // Cari batas kalimat terakhir di dalam slice.
    let cut = -1;
    for (let i = slice.length - 1; i >= 0; i--) {
      const c = slice[i];
      if (c === "." || c === "!" || c === "?" || c === "\n") {
        // Batas kalimat hanya bila diikuti spasi/akhir (bukan "Mr." dsb
        // di tengah kata — heuristik sederhana, cukup untuk chunking).
        if (i === slice.length - 1 || slice[i + 1] === " " || slice[i + 1] === "\n") {
          cut = i + 1;
          break;
        }
      }
    }
    if (cut <= 0) cut = limit; // tidak ada batas kalimat: potong keras
    const piece = rest.slice(0, cut);
    const next = rest.slice(cut);
    const spaceAfter = /^\s/.test(next) || /[.!?]$/.test(piece.trimEnd());
    chunks.push({ text: piece, spaceAfter });
    rest = next.replace(/^\s+/, "");
  }
  if (rest.length > 0) chunks.push({ text: rest, spaceAfter: false });
  return chunks;
}
function joinChunks(parts: string[], chunks: Chunk[]): string {
  let out = "";
  for (let i = 0; i < parts.length; i++) {
    if (i > 0 && chunks[i - 1].spaceAfter) out += " ";
    out += parts[i];
  }
  return out;
}

/* ---------- mesin 1 & 3: Google Translate (gtx / dict-chrome-ex) ----------
 * Endpoint & format respons SAMA; hanya parameter client yang beda.
 * client="gtx" = jalur utama; client="dict-chrome-ex" = cadangan
 * kedua (bucket rate-limit terpisah — lihat catatan di header file).
 * Chunk 1500 karakter dipakai untuk keduanya (dict-chrome-ex teruji
 * sampai 1394 karakter dari VM, 3 Des 2026). */
type EngineResult = {
  translated: string;
  sourceLang: string;
  skipped: boolean;
};
async function translateGoogle(
  text: string,
  sl: "auto" | "en",
  client: "gtx" | "dict-chrome-ex",
): Promise<EngineResult | null> {
  const chunks = splitIntoChunks(text, GTX_CHUNK_CHARS);
  const parts: string[] = [];
  // Deteksi bahasa per chunk, lalu voting mayoritas — JANGAN
  // last-chunk-wins (chunk terakhir bisa saja kalimat serapan yang
  // terdeteksi "id" padahal mayoritas chunk Inggris, atau sebaliknya).
  const detectedVotes: string[] = [];
  for (let i = 0; i < chunks.length; i++) {
    if (i > 0) await sleep(UPSTREAM_DELAY_MS);
    const url =
      `https://translate.googleapis.com/translate_a/single` +
      `?client=${client}&sl=${sl}&tl=id&dt=t&q=${encodeURIComponent(chunks[i].text)}`;
    let res: { status: number; body: string };
    try {
      res = await fetchWithTimeout(url);
    } catch {
      return null;
    }
    if (res.status !== 200) return null;
    if (res.body.includes("Sorry")) return null;
    let data: unknown;
    try {
      data = JSON.parse(res.body);
    } catch {
      return null;
    }
    // Bentuk: [[["<terjemahan>", "<asli>", ...], ...], null, "<lang>", ...]
    if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
    const segments = data[0] as unknown[];
    let joined = "";
    for (const seg of segments) {
      if (Array.isArray(seg) && typeof seg[0] === "string") joined += seg[0];
    }
    if (!joined.trim()) return null;
    if (typeof data[2] === "string" && data[2])
      detectedVotes.push(data[2].toLowerCase());
    parts.push(joined);
  }
  const translated = decodeHtmlEntities(joinChunks(parts, chunks));
  let detected = "";
  if (sl === "auto" && detectedVotes.length > 0) {
    const votes = new Map<string, number>();
    for (const v of detectedVotes) votes.set(v, (votes.get(v) ?? 0) + 1);
    let bestN = 0;
    for (const [lang, n] of votes)
      if (n > bestN) {
        bestN = n;
        detected = lang;
      }
  }
  // Teks sudah Bahasa Indonesia: jangan ganti (hemat kuota + teks
  // Pijar sebagian besar memang Indonesia). Hanya bila sl=auto —
  // bila pemanggil menegaskan sl=en, data[2] bukan hasil deteksi.
  if (sl === "auto" && detected.toLowerCase() === "id") {
    // KECUALI teks campuran (looksMixedEnglish): deteksi Google tertipu
    // glos Indonesia di dalam kalimat Inggris ("The past tense (bentuk
    // lampau) of "buy" is …" terdeteksi "id") — ulangi dengan sl=en
    // agar bagian Inggris diterjemahkan; glos Indonesianya dipertahankan
    // Google apa adanya. Tanpa ini soal ujian itu di-skip permanen
    // (skipped:true, di-cache) dan tidak pernah berubah ke Indonesia.
    if (looksMixedEnglish(text)) {
      return translateGoogle(text, "en", client);
    }
    return { translated: text, sourceLang: "id", skipped: true };
  }
  return { translated, sourceLang: detected || sl, skipped: false };
}

/* ---------- per item: cache -> gtx -> dict-chrome-ex -> teks asli ----------
 * fastFirst=true: urutan mesin dict -> gtx (gelombang
 * pertama terjemah halaman DAN terjemah seleksi — lihat komentar urutan
 * mesin di bawah). MyMemory DIHAPUS dari rantai ronde 2 (lihat header):
 * bila kedua jalur Google gagal, item failed:true + teks asli. */
async function translateOne(
  text: string,
  sl: "auto" | "en",
  target: string,
  fastFirst?: boolean,
): Promise<
  TranslationItem & { engine: "google-gtx" | "google-dict" | null }
> {
  const key = `${target}\0${sl}\0${normKey(text)}`;
  const cached = cacheGet(key);
  if (cached) {
    return {
      original: text,
      translated: cached.translated,
      sourceLang: cached.sourceLang,
      failed: cached.failed,
      skipped: cached.skipped,
      engine: cached.failed ? null : cached.source,
    };
  }
  // Backstop rumus (ITEM 2): teks yang seluruhnya rumus kimia
  // (CO2, H2O, 6CO2, H2SO4, C6H12O6, ...) dikembalikan apa adanya
  // tanpa memanggil mesin — MT merusak rumus telanjang ("CO" ->
  // "BERSAMA", "6H" -> "6 jam"). Di-cache supaya pengulangan tidak
  // mengulang pemeriksaan.
  if (isFormulaText(text)) {
    const value: CacheValue = {
      translated: text,
      sourceLang: "",
      failed: false,
      skipped: true,
      source: "google-gtx",
    };
    cacheSet(key, value);
    return {
      original: text,
      translated: text,
      sourceLang: "",
      failed: false,
      skipped: true,
      engine: "google-gtx",
    };
  }
  // Backstop COinS (RONDE 2, ITEM 1 — lanjutan): metadata kutipan, bukan
  // konten — lewati tanpa mesin (lihat isCoinsText). Tanpa ini, string
  // ctx_ver=... gagal di kedua mesin Google dan dihitung gagal.
  if (isCoinsText(text)) {
    const value: CacheValue = {
      translated: text,
      sourceLang: "",
      failed: false,
      skipped: true,
      source: "google-gtx",
    };
    cacheSet(key, value);
    return {
      original: text,
      translated: text,
      sourceLang: "",
      failed: false,
      skipped: true,
      engine: "google-gtx",
    };
  }
  // Heuristik lokal dulu: teks Indonesia dilewati tanpa upstream.
  if (looksIndonesian(text)) {
    const value: CacheValue = {
      translated: text,
      sourceLang: "id",
      failed: false,
      skipped: true,
      source: "google-gtx",
    };
    cacheSet(key, value);
    return {
      original: text,
      translated: text,
      sourceLang: "id",
      failed: false,
      skipped: true,
      engine: "google-gtx",
    };
  }
  // FIX-FV: urutan mesin. Default: gtx -> dict-chrome-ex.
  // (Riwayat: dulu gtx -> MyMemory -> dict-chrome-ex; MyMemory yang
  // kedua membuat bulk selalu jatuh ke MyMemory saat kuotanya masih
  // ada — kualitas kasar ala TM, tes singkat live mengembalikan
  // source mymemory. dict = backend Google yang sama dengan bucket
  // terpisah, kualitas jauh di atas MyMemory, dan terbukti menangani
  // bulk di staging. Ronde 2: MyMemory DIHAPUS dari rantai —
  // buktinya mengembalikan "Tenaga Ahli" untuk "energy" dan "panas"
  // untuk "water" (lihat header) — jadi rantai kini hanya dua jalur
  // Google.) fastFirst (gelombang pertama terjemah halaman +
  // terjemah seleksi): dict -> gtx.
  // Alasan terukur (3 Des 2026, curl langsung dari egress sandbox):
  // gtx 429 3/3 (0,7-1,0 dtk), dict-chrome-ex 200 3/3 (0,5-0,8 dtk)
  // — dan di live 3 Des 18:0x WIB: rantai default 8/8 google-dict
  // ~2,1 dtk vs fastFirst 8/8 google-dict ~0,9 dtk (ronde 2: ~1,9 dtk
  // vs ~1,5 dtk). Saat gtx kena rate-limit, tiap item dingin membayar
  // 1 percobaan gagal sebelum dict berhasil. dict-first tidak pernah
  // lebih lambat dari rantai default (dict = backend Google yang sama,
  // bucket terpisah) dan jauh lebih cepat saat gtx 429.
  // fastFirst TIDAK mengubah rantai global: bulk/potongan/OCR tetap
  // memakai urutan default; hanya gelombang pertama + seleksi yang
  // menandai fastFirst: true di body request.
  type EngineName = "dict" | "gtx";
  const order: readonly EngineName[] = fastFirst
    ? ["dict", "gtx"]
    : ["gtx", "dict"];
  // Masking rumus di dalam kalimat (RONDE 2): token rumus ("H2O",
  // "2 H", "H+", "6CO2", ...) diganti placeholder sebelum dikirim
  // ke mesin, dikembalikan sesudahnya. Tanpa ini "H" lepas di
  // ujung kalimat diterjemahkan "jam". Bila placeholder rusak di
  // output mesin, hasil itu ditolak (coba mesin berikut).
  const masking = maskFormulas(text);
  const effText = masking.maskedText;
  const hasMask = masking.tokens.length > 0;
  for (const eng of order) {
    const r =
      eng === "gtx"
        ? await translateGoogle(effText, sl, "gtx")
        : await translateGoogle(effText, sl, "dict-chrome-ex");
    if (!r) continue;
    let finalText = r.translated;
    if (hasMask) {
      if (r.skipped) {
        // Mesin melewati teks (terdeteksi Indonesia): translated
        // adalah input bermask — kembalikan ke teks asli.
        finalText =
          unmaskTranslation(r.translated, masking.tokens) ?? text;
      } else {
        const un = unmaskTranslation(r.translated, masking.tokens);
        if (un === null) continue; // placeholder rusak -> mesin gagal
        finalText = un;
      }
    }
    // Validasi junk (RONDE 2): output yang mengandung frasa sampah
    // TM yang terbukti ("Tenaga Ahli", "SKK Migas") dianggap gagal
    // dari mesin ini — coba mesin berikut, jangan ditempel dan
    // jangan di-cache.
    if (!r.skipped && isJunkTranslation(finalText)) continue;
    const source: CacheValue["source"] =
      eng === "gtx" ? "google-gtx" : "google-dict";
    const value: CacheValue = {
      translated: finalText,
      sourceLang: r.sourceLang,
      failed: false,
      skipped: r.skipped,
      source,
    };
    cacheSet(key, value);
    return {
      original: text,
      translated: finalText,
      sourceLang: r.sourceLang,
      failed: false,
      skipped: r.skipped,
      engine: source,
    };
  }
  // Fallback akhir: teks asli, jangan dikosongkan. Tidak di-cache
  // (kegagalan upstream bisa sementara; percobaan berikut boleh coba lagi).
  return {
    original: text,
    translated: text,
    sourceLang: sl === "auto" ? "" : sl,
    failed: true,
    skipped: false,
    engine: null,
  };
}

/* ---------- handler ---------- */
export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      {
        status: "error",
        translations: [],
        source: "google-gtx",
        message: "Badan permintaan bukan JSON yang valid.",
      } satisfies TranslateResponse,
      { status: 400 },
    );
  }
  const obj = (body ?? {}) as {
    texts?: unknown;
    target?: unknown;
    source?: unknown;
    fastFirst?: unknown;
  };
  // FIX-FV: fastFirst=true dari gelombang pertama terjemah halaman
  // dan dari terjemah seleksi (client app/page.tsx) — urutan mesin
  // dict-first untuk request itu saja; semua pemanggil lain memakai
  // rantai default.
  const fastFirst = obj.fastFirst === true;
  const target = typeof obj.target === "string" ? obj.target : "id";
  if (target !== "id") {
    return NextResponse.json(
      {
        status: "error",
        translations: [],
        source: "google-gtx",
        message: 'Target terjemahan hanya mendukung "id" (Bahasa Indonesia).',
      } satisfies TranslateResponse,
      { status: 400 },
    );
  }
  const sourceRaw = typeof obj.source === "string" ? obj.source : "auto";
  if (sourceRaw !== "auto" && sourceRaw !== "en") {
    return NextResponse.json(
      {
        status: "error",
        translations: [],
        source: "google-gtx",
        message: 'Bahasa sumber hanya mendukung "en" atau "auto".',
      } satisfies TranslateResponse,
      { status: 400 },
    );
  }
  const sl: "auto" | "en" = sourceRaw;
  if (!Array.isArray(obj.texts) || obj.texts.length === 0) {
    return NextResponse.json(
      {
        status: "error",
        translations: [],
        source: "google-gtx",
        message: "Tidak ada teks untuk diterjemahkan. Kirim texts berisi 1–100 teks.",
      } satisfies TranslateResponse,
      { status: 400 },
    );
  }
  if (obj.texts.length > MAX_ITEMS) {
    return NextResponse.json(
      {
        status: "error",
        translations: [],
        source: "google-gtx",
        message: `Terlalu banyak teks (maks. ${MAX_ITEMS} teks per permintaan).`,
      } satisfies TranslateResponse,
      { status: 400 },
    );
  }
  const texts: string[] = [];
  let total = 0;
  for (const t of obj.texts) {
    if (typeof t !== "string" || !t.trim()) {
      return NextResponse.json(
        {
          status: "error",
          translations: [],
          source: "google-gtx",
          message: "Setiap teks harus berupa string yang tidak kosong.",
        } satisfies TranslateResponse,
        { status: 400 },
      );
    }
    // COinS dikecualikan dari batas panjang (lihat isCoinsText): metadata
    // itu dilewati tanpa mesin di translateOne, jadi panjangnya tidak
    // boleh menggagalkan satu request penuh.
    if (t.length > MAX_ITEM_CHARS && !isCoinsText(t)) {
      return NextResponse.json(
        {
          status: "error",
          translations: [],
          source: "google-gtx",
          message: `Ada teks yang terlalu panjang (maks. ${MAX_ITEM_CHARS} karakter per teks).`,
        } satisfies TranslateResponse,
        { status: 400 },
      );
    }
    total += isCoinsText(t) ? 0 : t.length;
    texts.push(t);
  }
  if (total > MAX_TOTAL_CHARS) {
    return NextResponse.json(
      {
        status: "error",
        translations: [],
        source: "google-gtx",
        message: `Total teks terlalu panjang (maks. ${MAX_TOTAL_CHARS} karakter per permintaan).`,
      } satisfies TranslateResponse,
      { status: 400 },
    );
  }

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown";
  if (rateLimited(ip)) {
    return NextResponse.json(
      {
        status: "error",
        translations: [],
        source: "google-gtx",
        code: "rate_limited",
        message: "Terlalu banyak permintaan terjemahan. Coba lagi sebentar lagi.",
      } satisfies TranslateResponse,
      {
        status: 429,
        headers: {
          // 1 token terisi per 2 dtk — itulah waktu sampai 1 request
          // berikutnya bisa dilayani (bukan 60 dtk: itu waktu bucket
          // penuh, dan menunggu selama itu akan menabrak watchdog
          // 90 dtk klien; klien tetap membatasi Retry-After yang
          // diterimanya maks 10 dtk per langkah backoff).
          "Retry-After": "2",
          "Cache-Control": "no-store",
        },
      },
    );
  }

  // Worker pool paralel + budget (DESAIN §D1): 6 worker, tiap worker
  // mengambil indeks berikut; jeda 150 ms antar item DI DALAM satu
  // worker tetap dipertahankan. Bila deadline lewat, item yang belum
  // diproses dikembalikan failed:true TANPA memanggil translateOne
  // lagi. Urutan hasil dipertahankan (tulis ke results[i]).
  // results diisi placeholder gagal dulu supaya tidak ada slot kosong
  // bila worker berhenti di tengah jalan.
  // CIRCUIT BREAKER (RONDE 2, ITEM 1): bila upstream sedang mati /
  // 429 massal, tiap item membayar 2 percobaan gagal sebelum
  // failed:true — satu batch 80 item bisa membakar seluruh budget
  // 25 dtk untuk percobaan yang sia-sia, dan runner mengulang ronde
  // yang sama berkali-kali (inilah macet diam-diam di 21%/25% live:
  // progres tidak bergerak sementara tiap ronde mengulang kegagalan
  // yang sama). Sesudah 8 item BERTURUT-TURUT gagal total, sisa item
  // request ini langsung failed:true TANPA upstream — request kembali
  // dalam hitungan detik (status partial), runner me-retry sekali di
  // akhir run dengan backoff, dan bila upstream masih mati, toast
  // akhir jujur "sebagian gagal" tampil alih-alih run menggantung.
  // Sukses satu item me-reset hitungan (kegagalan tersebar bukan
  // badai). Ambang 8: cukup besar supaya 1-2 item sulit (teks aneh)
  // tidak mematikan batch, cukup kecil supaya badai berhenti cepat.
  const deadline = Date.now() + REQUEST_BUDGET_MS;
  const breaker = { consecutiveFailures: 0, tripped: false };
  const results: (TranslationItem & {
    engine: "google-gtx" | "google-dict" | null;
  })[] = texts.map((t) => ({
    original: t,
    translated: t,
    sourceLang: sl === "auto" ? "" : sl,
    failed: true,
    skipped: false,
    engine: null,
  }));
  let nextIdx = 0;
  const workers = Array.from(
    { length: Math.min(ITEM_CONCURRENCY, texts.length) },
    async () => {
      let firstInWorker = true;
      for (;;) {
        const i = nextIdx++;
        if (i >= texts.length) return;
        if (Date.now() > deadline) return; // placeholder gagal tetap
        if (breaker.tripped) return; // placeholder gagal tetap
        if (!firstInWorker) await sleep(UPSTREAM_DELAY_MS);
        firstInWorker = false;
        try {
          const r = await translateOne(texts[i], sl, target, fastFirst);
          results[i] = r;
          if (r.failed) {
            breaker.consecutiveFailures += 1;
            if (breaker.consecutiveFailures >= 8) breaker.tripped = true;
          } else {
            breaker.consecutiveFailures = 0;
          }
        } catch {
          // translateOne seharusnya tidak throw (mesin mengembalikan
          // null saat gagal) — bila tetap throw, biarkan placeholder
          // gagal supaya satu item tidak menggagalkan request.
          breaker.consecutiveFailures += 1;
          if (breaker.consecutiveFailures >= 8) breaker.tripped = true;
        }
      }
    },
  );
  await Promise.all(workers);
  const translations: TranslationItem[] = results.map(
    ({ original, translated, sourceLang, failed, skipped }) => ({
      original,
      translated,
      sourceLang,
      failed,
      skipped,
    }),
  );
  const failedCount = results.filter((r) => r.failed).length;
  const engines = new Set(
    results.filter((r) => r.engine).map((r) => r.engine as string),
  );
  const allSkipped = results.length > 0 && results.every((r) => r.skipped);
  const source: TranslateSource =
    engines.size === 1
      ? ( [...engines][0] as TranslateSource)
      : engines.size > 1
        ? "mixed"
        : allSkipped
          ? "google-gtx"
          : "mixed";
  const status: TranslateStatus =
    failedCount === 0
      ? "ok"
      : failedCount === results.length
        ? "error"
        : "partial";
  const resp: TranslateResponse = {
    status,
    translations,
    source,
    ...(status !== "ok"
      ? {
          message:
            failedCount === results.length
              ? "Terjemahan gagal — layanan terjemahan tidak dapat dihubungi. Teks asli ditampilkan."
              : "Sebagian teks gagal diterjemahkan dan ditampilkan dalam bahasa aslinya.",
        }
      : {}),
  };
  return NextResponse.json(resp, {
    headers: { "Cache-Control": "no-store" },
  });
}
