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
//  2. CADANGAN: MyMemory —
//     GET https://api.mymemory.translated.net/get
//       ?q=<teks>&langpair=en|id
//     Parse responseData.translatedText. Batas keras 500 karakter/query
//     (lebih dari itu -> 403 QUERY LENGTH LIMIT); kuota anonim per IP.
//  3. Fallback akhir per item: kembalikan teks asli + failed:true
//     (JANGAN kosongkan teks — halaman/seleksi tetap terbaca).
// LibreTranslate TIDAK dipakai: instance resmi sekarang wajib key,
// semua instance komunitas yang dicoba mati (502/timeout). Lingva
// juga gagal (503 / Cloudflare).
//
// Pola disalin dari app/api/gsearch/route.ts (struktur yang sama):
// runtime="nodejs", dynamic="force-dynamic", validasi pesan Indonesia,
// cache in-memory, rate-limit 30 req/menit/IP -> 429, timeout 8 dtk
// per percobaan, respons selalu Cache-Control: no-store.
// Beda dari gsearch: cache TTL 1 jam (terjemahan deterministik,
// bukan hasil search yang cepat basi) dan maks 500 entri.
// Cookie/session TIDAK diteruskan ke provider terjemah.

import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FETCH_TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 jam
const CACHE_MAX_ENTRIES = 500;
const RATE_LIMIT_PER_MIN = 30;
const RATE_WINDOW_MS = 60_000;
const MAX_ITEMS = 50;
const MAX_ITEM_CHARS = 500;
const MAX_TOTAL_CHARS = 8_000;
// Chunk upstream: gtx aman sampai ~2000 karakter (teruji), tapi
// potong per ~1500 agar aman dari batas panjang URL; MyMemory keras
// di 500 karakter.
const GTX_CHUNK_CHARS = 1500;
const MYMEMORY_CHUNK_CHARS = 500;
// Jeda antar request upstream agar tidak memicu 429 Google di masa
// depan (IP egress Vercel shared).
const UPSTREAM_DELAY_MS = 150;

const TRANSLATE_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

export type TranslateStatus = "ok" | "partial" | "error";
export type TranslateSource = "google-gtx" | "mymemory" | "mixed";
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
};

/* ---------- cache + rate-limit in-memory (per instance server) ---------- */
type CacheValue = {
  translated: string;
  sourceLang: string;
  failed: boolean;
  skipped: boolean;
  source: "google-gtx" | "mymemory";
};
const cache = new Map<string, { at: number; body: CacheValue }>();
const rateHits = new Map<string, number[]>();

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
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const hits = (rateHits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  hits.push(now);
  rateHits.set(ip, hits);
  return hits.length > RATE_LIMIT_PER_MIN;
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
/** Decode HTML entity di hasil terjemahan mentah (MyMemory kadang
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
 * Google/MyMemory (hemat kuota + tidak salah terdeteksi sebagai Inggris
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
 * ("Good morning", "Hello world") tidak ikut ter-skip. */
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
]);
function looksIndonesian(text: string): boolean {
  const words = text
    .toLowerCase()
    .replace(/[^a-z\s']/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return false;
  // Satu kata penanda kuat sudah cukup (lihat ID_STRONG_WORDS).
  if (words.some((w) => ID_STRONG_WORDS.has(w))) return true;
  let funcCount = 0;
  let patternCount = 0;
  for (const w of words) {
    if (ID_FUNCTION_WORDS.has(w)) funcCount++;
    if (w.endsWith("nya") || w.startsWith("meng") || w.startsWith("meny"))
      patternCount++;
  }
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

/* ---------- mesin 1: Google Translate gtx ---------- */
type EngineResult = {
  translated: string;
  sourceLang: string;
  skipped: boolean;
};
async function translateGtx(
  text: string,
  sl: "auto" | "en",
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
      `?client=gtx&sl=${sl}&tl=id&dt=t&q=${encodeURIComponent(chunks[i].text)}`;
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
    return { translated: text, sourceLang: "id", skipped: true };
  }
  return { translated, sourceLang: detected || sl, skipped: false };
}

/* ---------- mesin 2: MyMemory ---------- */
async function translateMyMemory(text: string): Promise<EngineResult | null> {
  // Heuristik lokal yang sama seperti jalur gtx: jangan pernah
  // menerjemahkan teks yang sudah Indonesia lewat MyMemory (jalur ini
  // sebelumnya selalu sourceLang:"en", skipped:false).
  if (looksIndonesian(text)) {
    return { translated: text, sourceLang: "id", skipped: true };
  }
  const chunks = splitIntoChunks(text, MYMEMORY_CHUNK_CHARS);
  const parts: string[] = [];
  for (let i = 0; i < chunks.length; i++) {
    if (i > 0) await sleep(UPSTREAM_DELAY_MS);
    const url =
      `https://api.mymemory.translated.net/get` +
      `?q=${encodeURIComponent(chunks[i].text)}&langpair=en|id`;
    let res: { status: number; body: string };
    try {
      res = await fetchWithTimeout(url);
    } catch {
      return null;
    }
    if (res.status === 429) return null;
    if (res.status !== 200) return null;
    if (res.body.includes("MYMEMORY WARNING")) return null;
    let data: unknown;
    try {
      data = JSON.parse(res.body);
    } catch {
      return null;
    }
    const obj = data as {
      responseData?: { translatedText?: string };
      responseStatus?: number;
      quotaFinished?: boolean;
    };
    if (obj.responseStatus === 429 || obj.quotaFinished) return null;
    const t = obj.responseData?.translatedText;
    if (!t || !t.trim()) return null;
    if (t.includes("MYMEMORY WARNING")) return null;
    parts.push(t);
  }
  return {
    translated: decodeHtmlEntities(joinChunks(parts, chunks)),
    sourceLang: "en",
    skipped: false,
  };
}

/* ---------- per item: cache -> gtx -> MyMemory -> teks asli ---------- */
async function translateOne(
  text: string,
  sl: "auto" | "en",
  target: string,
): Promise<TranslationItem & { engine: "google-gtx" | "mymemory" | null }> {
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
  const gtx = await translateGtx(text, sl);
  if (gtx) {
    const value: CacheValue = {
      translated: gtx.translated,
      sourceLang: gtx.sourceLang,
      failed: false,
      skipped: gtx.skipped,
      source: "google-gtx",
    };
    cacheSet(key, value);
    return {
      original: text,
      translated: gtx.translated,
      sourceLang: gtx.sourceLang,
      failed: false,
      skipped: gtx.skipped,
      engine: "google-gtx",
    };
  }
  const mem = await translateMyMemory(text);
  if (mem) {
    const value: CacheValue = {
      translated: mem.translated,
      sourceLang: mem.sourceLang,
      failed: false,
      skipped: mem.skipped,
      source: "mymemory",
    };
    cacheSet(key, value);
    return {
      original: text,
      translated: mem.translated,
      sourceLang: mem.sourceLang,
      failed: false,
      skipped: mem.skipped,
      engine: "mymemory",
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
  };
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
        message: "Tidak ada teks untuk diterjemahkan. Kirim texts berisi 1–50 teks.",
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
    if (t.length > MAX_ITEM_CHARS) {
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
    total += t.length;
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
        message: "Terlalu banyak permintaan terjemahan. Coba lagi sebentar lagi.",
      } satisfies TranslateResponse,
      { status: 429 },
    );
  }

  const results: (TranslationItem & {
    engine: "google-gtx" | "mymemory" | null;
  })[] = [];
  for (let i = 0; i < texts.length; i++) {
    // Jeda antar item agar burst satu request tidak menghantam
    // upstream sekaligus (item pertama tidak perlu jeda).
    if (i > 0) await sleep(UPSTREAM_DELAY_MS);
    results.push(await translateOne(texts[i], sl, target));
  }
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
