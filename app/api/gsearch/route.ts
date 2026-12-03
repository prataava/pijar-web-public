// GET /api/gsearch?q=...&hl=id
//
// Pencarian untuk bottom sheet "Cari di Google" (app/page.tsx, GSheet).
// Latar belakang (Des 2026, diuji 3 agen + uji penentu 2 Des):
//  - Google lewat relay Vercel SELALU kena /sorry/ (IP egress datacenter
//    diblokir/rate-limit Google) dan parse server-side hanya menghasilkan
//    shell JS kosong — Google tidak bisa diandalkan dari server.
//  - Bing langsung (bukan lewat relay) JUGA tidak stabil untuk query
//    Indonesia dari IP datacenter: mkt=id-ID/cc=id selalu mengembalikan
//    shell kosong 0 hasil; tanpa mkt hasilnya sering salah bahasa
//    (Spanyol) atau salah query total, bahkan hasil pornografi untuk
//    query polos ("fotosintesis", "sejarah indonesia") — BUKAN salah
//    relay (hasil sama persis via direct dan via relay).
// Karena itu route ini:
//  1. memakai Brave Search API (JSON resmi) BILA env
//     BRAVE_SEARCH_API_KEY dipasang — lihat CONFIG di bawah;
//  2. memakai Wikipedia bahasa Indonesia (OpenSearch API resmi, tanpa
//     key) sebagai sumber utama untuk query Indonesia: hasilnya
//     diutamakan di atas Bing karena Bing untuk query Indonesia sering
//     mengembalikan hasil Spanyol / salah query / pornografi;
//  3. fallback ke scrape Bing langsung server-side (RSS dulu, lalu HTML)
//     dengan filter KEAMANAN + RELEVANSI yang ketat: hasil pornografi
//     dan hasil yang judulnya tidak mengandung satu pun kata kunci
//     query DIBUANG; bila setelah filter tidak ada hasil -> status
//     "empty" (sheet menampilkan pesan jujur + tombol "Buka di tab
//     baru"), bukan hasil query-salah.
//  4. Bila hasil gabungan masih < 3, fallback kata-per-kata: tiap kata
//     kunci query dicari terpisah (Wikipedia dulu, lalu Bing) —
//     frasa multi-kata seperti "perangkat fotosintesis" yang 0 hasil
//     sebagai frasa utuh masih bisa mengembalikan artikel kata
//     terpentingnya ("Fotosintesis").
//  5. TIDAK PERNAH memakai Google (akan kena /sorry/ juga).
//
// Perbaikan Item 4 (3 Des 2026, bukti tes langsung dari VM ini):
//  - RSS Bing sering hanya mengembalikan 1 item sampah (link ke
//    pencarian Bing itu sendiri) dan kode lama langsung return —
//    HTML yang berisi 10 hasil tidak pernah dicoba. Sekarang item
//    RSS yang link-nya bing.com dibuang; bila tidak ada item RSS yang
//    bisa dipakai, lanjut ke HTML.
//  - Query frasa ("soal matematika") di Bing hanya mengembalikan
//    definisi kamus kata "soal" (judul cocok 1 kata pendek) —
//    sekarang hasil Bing untuk query multi-kata harus cocok >= 1 kata
//    KUAT (panjang >= 5 huruf) atau >= 2 kata.
//  - Hasil berdomain Indonesia (.id / id.wikipedia.org) didahulukan
//    dalam urutan (bonus skor) di atas hasil Spanyol.
//
// CONFIG — Brave Search API (perbaikan sesungguhnya, butuh persetujuan
// user karena signup meminta kartu kredit):
//  1. Buka https://brave.com/search/api/ -> "Get started" / signup
//     (akun Brave) — siapkan kartu kredit untuk verifikasi (paket gratis
//     $5/bulan ~1.000 pencarian; kartu tidak langsung ditagih).
//  2. Di dashboard Brave Search API, buat subscription Free, salin
//     token API (header X-Subscription-Token).
//  3. Di Vercel (project siswa-pijarsekolah): Settings -> Environment
//     Variables -> tambah BRAVE_SEARCH_API_KEY = <token> (Production)
//     -> Redeploy. JANGAN pernah kirim/paste token lewat chat.
//  4. Setelah redeploy, route ini otomatis memakai Brave (source:
//     "brave" di respons) dan Bing hanya jadi fallback bila Brave gagal.
//  Alternatif: Bing Web Search API (tier gratis terbatas, butuh key)
//  belum diimplementasikan — Brave sudah cukup sebagai pengganti resmi.
//
// Batasan: q <= 500 karakter; timeout fetch 8 dtk per percobaan;
// cache in-memory 60 dtk per query; rate-limit sederhana 30 req/menit
// per IP; cookie/session TIDAK diteruskan ke Bing/Brave.

import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FETCH_TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 60_000;
const CACHE_MAX_ENTRIES = 200;
const RATE_LIMIT_PER_MIN = 30;
const RATE_WINDOW_MS = 60_000;
const MAX_RESULTS = 10;

const BING_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

export type GSearchStatus = "ok" | "empty" | "blocked" | "error";
export type GSearchResult = {
  title: string;
  url: string;
  snippet: string;
  displayUrl: string;
};
export type GSearchResponse = {
  status: GSearchStatus;
  query: string;
  results: GSearchResult[];
  // "wikipedia": semua hasil dari Wikipedia bahasa Indonesia;
  // "mixed": gabungan Wikipedia + Bing; "brave"/"bing" seperti dulu.
  // CATATAN: footer sheet (app/page.tsx) saat ini hanya membedakan
  // "brave" vs lainnya ("Bing") — label untuk "wikipedia"/"mixed"
  // perlu satu baris penyesuaian di sana supaya jujur; displayUrl
  // tiap hasil sudah menunjukkan domain aslinya.
  source: "brave" | "bing" | "wikipedia" | "mixed";
  message?: string;
};

/* ---------- cache + rate-limit in-memory (per instance server) ---------- */
const cache = new Map<string, { at: number; body: GSearchResponse }>();
const rateHits = new Map<string, number[]>();

function cacheGet(key: string): GSearchResponse | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.body;
}
function cacheSet(key: string, body: GSearchResponse) {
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

/* ---------- util teks ---------- */
function stripTags(s: string): string {
  return s
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, n) => {
      const cp = Number(n);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => {
      const cp = parseInt(n, 16);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : "";
    })
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
/** Normalisasi untuk pencocokan relevansi: huruf kecil + buang aksen
 *  ("fotosíntesis" -> "fotosintesis") + buang karakter non-huruf/angka. */
function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function queryTokens(query: string): string[] {
  const words = norm(query)
    .split(" ")
    .filter((w) => w.length >= 3);
  if (words.length > 0) return words;
  return norm(query)
    .split(" ")
    .filter(Boolean);
}
function displayUrlOf(raw: string): string {
  try {
    const u = new URL(raw);
    const path = (u.pathname + u.search).replace(/\/$/, "");
    const shown = `${u.hostname}${path}`;
    return shown.length > 64 ? `${shown.slice(0, 61)}...` : shown;
  } catch {
    return raw.length > 64 ? `${raw.slice(0, 61)}...` : raw;
  }
}

/* ---------- filter keamanan + relevansi ---------- */
// Domain pornografi / dewasa yang pernah muncul di hasil Bing untuk
// query polos — dibuang total, jangan pernah tampil di sheet (aplikasi
// sekolah). Daftar kata juga menangkap judul/cuplikan berbahasa
// Indonesia/Inggris yang eksplisit.
const BLOCKED_HOSTS = [
  "xnxx.com",
  "pornhub.com",
  "xhamster.com",
  "xvideos.com",
  "eporner.com",
  "redtube.com",
  "youporn.com",
  "javhd.com",
];
const BLOCKED_WORDS = [
  "bokep",
  "pornhub",
  "xnxx",
  "xhamster",
  "xvideos",
  "eporner",
  "redtube",
  "youporn",
  "jav",
  "hentai",
  "porn",
  "sex video",
  "video dewasa",
  "situs dewasa",
  "ngewe",
  "memek",
  "kontol",
  "tetek",
  "telanjang",
];
function isSafe(r: GSearchResult): boolean {
  let host = "";
  try {
    host = new URL(r.url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (BLOCKED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return false;
  const hay = norm(`${r.title} ${r.url} ${r.snippet}`);
  // "jav" hanya diblokir sebagai kata utuh (bukan bagian kata lain).
  if (/\bjav\b/.test(hay)) return false;
  return !BLOCKED_WORDS.filter((w) => w !== "jav").some((w) =>
    hay.includes(norm(w)),
  );
}
/** Hasil lolos bila JUDUL mengandung >= 1 kata kunci query (min. 3
 *  huruf). Kecocokan URL saja TIDAK cukup: URL Bing sering mengandung
 *  kata umum ("login", "google") sehingga hasil query-salah total
 *  ("Login dengan Google" -> "Lupa AI") lolos lewat URL. Ini membuang
 *  hasil query-salah ala Bing ("soal matematika" -> "Aktivasi Windows
 *  10", "fotosintesis" -> hasil acak) sehingga sheet menampilkan status
 *  empty, bukan hasil menyesatkan. Diurutkan: makin banyak kata kunci
 *  cocok (judul berbobot 2x, URL 1x), makin atas.
 *
 *  Aturan tambahan (Item 4, 3 Des 2026):
 *  - Query multi-kata: hasil harus cocok >= 1 kata KUAT (panjang
 *    >= 5 huruf) ATAU >= 2 kata. Tanpa ini, frasa seperti
 *    "soal matematika" lolos lewat definisi kamus kata "soal" saja
 *    ("soal - Wiktionary", "SOAL | English translation") yang bukan
 *    soal matematika. Query 1 kata / tanpa kata kuat memakai aturan
 *    lama (>= 1 kata).
 *  - Bonus urutan untuk domain Indonesia: host id.wikipedia.org atau
 *    *.id naik (+6) supaya hasil Indonesia tampil di atas hasil
 *    Spanyol Bing yang topiknya sama. */
function filterRelevant(results: GSearchResult[], query: string): GSearchResult[] {
  const tokens = queryTokens(query);
  const strongTokens = tokens.filter((t) => t.length >= 5);
  const seen = new Set<string>();
  const scored: { r: GSearchResult; score: number }[] = [];
  for (const r of results) {
    if (!r.title || !r.url) continue;
    if (!/^https?:\/\//i.test(r.url)) continue;
    let host = "";
    try {
      host = new URL(r.url).hostname.toLowerCase();
    } catch {
      continue;
    }
    if (host === "www.bing.com" || host === "bing.com") continue;
    if (seen.has(r.url)) continue;
    seen.add(r.url);
    if (!isSafe(r)) continue;
    const titleN = norm(r.title);
    const urlN = norm(`${host} ${r.url}`);
    let titleScore = 0;
    let urlScore = 0;
    let matchedTokens = 0;
    let matchedStrong = 0;
    for (const t of tokens) {
      const inTitle = titleN.includes(t);
      const inUrl = urlN.includes(t);
      if (inTitle) {
        titleScore += 2;
        matchedTokens += 1;
        if (strongTokens.includes(t)) matchedStrong += 1;
      } else if (inUrl) {
        urlScore += 1;
      }
    }
    if (titleScore === 0) continue;
    if (
      tokens.length >= 2 &&
      strongTokens.length > 0 &&
      matchedStrong === 0 &&
      matchedTokens < 2
    ) {
      continue;
    }
    let score = titleScore + urlScore;
    if (host === "id.wikipedia.org" || host.endsWith(".id")) score += 6;
    scored.push({ r, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, MAX_RESULTS).map((s) => s.r);
}

/* ---------- fetch helper ---------- */
async function fetchText(
  url: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers,
      redirect: "follow",
      signal: ctrl.signal,
    });
    const body = await res.text();
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- Brave Search API (resmi, bila key dipasang) ---------- */
async function searchBrave(
  query: string,
): Promise<{ results: GSearchResult[]; error?: string } | null> {
  const key = process.env.BRAVE_SEARCH_API_KEY;
  if (!key) return null;
  try {
    const url =
      `https://api.search.brave.com/res/v1/web/search` +
      `?q=${encodeURIComponent(query)}&count=${MAX_RESULTS}` +
      `&search_lang=id&text_decorations=false&safe_search=strict`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { Accept: "application/json", "X-Subscription-Token": key },
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) return { results: [], error: `brave-http-${res.status}` };
    const json = (await res.json()) as {
      web?: { results?: { title?: string; url?: string; description?: string }[] };
    };
    const results: GSearchResult[] = (json.web?.results ?? [])
      .filter((x) => x?.title && x?.url)
      .map((x) => ({
        title: stripTags(x.title ?? ""),
        url: x.url as string,
        snippet: stripTags(x.description ?? "").slice(0, 220),
        displayUrl: displayUrlOf(x.url as string),
      }));
    return { results };
  } catch (e) {
    return { results: [], error: `brave-error-${e instanceof Error ? e.message : "unknown"}` };
  }
}

/* ---------- Bing scrape (fallback): RSS dulu, lalu HTML ---------- */
function decodeBingUrl(u: string): string {
  // Bing membungkus target: /ck/a?...&u=<base64(url)>&ntb=1
  const m = /[?&]u=([^&]+)/.exec(u);
  if (m) {
    try {
      const decoded = Buffer.from(decodeURIComponent(m[1]), "base64").toString("utf8");
      if (/^https?:\/\//i.test(decoded)) return decoded;
    } catch {
      // jatuh ke URL apa adanya
    }
  }
  return u.replace(/&amp;/g, "&");
}
function parseBingRss(xml: string): GSearchResult[] {
  const out: GSearchResult[] = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml)) !== null) {
    const seg = m[1];
    const t = /<title>([\s\S]*?)<\/title>/i.exec(seg);
    const l = /<link>([\s\S]*?)<\/link>/i.exec(seg);
    const d = /<description>([\s\S]*?)<\/description>/i.exec(seg);
    if (!t || !l) continue;
    const title = stripTags(t[1]);
    const url = stripTags(l[1]);
    if (!title || !url) continue;
    // Item pertama RSS Bing selalu sampah: judul = query itu sendiri
    // dengan link ke pencarian Bing (bukan hasil). Item seperti ini
    // dibuang di sini supaya tidak menahan fallback ke HTML (Item 4).
    let host = "";
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      continue;
    }
    if (host === "www.bing.com" || host === "bing.com") continue;
    out.push({
      title,
      url,
      snippet: stripTags(d?.[1] ?? "").slice(0, 220),
      displayUrl: displayUrlOf(url),
    });
  }
  return out;
}
function parseBingHtml(html: string): GSearchResult[] {
  const out: GSearchResult[] = [];
  const blockRe = /<li class="b_algo[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;
  let b: RegExpExecArray | null;
  while ((b = blockRe.exec(html)) !== null) {
    const seg = b[1];
    const a = /<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(seg);
    if (!a) continue;
    const sn =
      /<div class="b_caption"[^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i.exec(seg) ||
      /<p[^>]*>([\s\S]*?)<\/p>/i.exec(seg);
    const title = stripTags(a[2]);
    const url = decodeBingUrl(a[1]);
    if (!title || !url) continue;
    out.push({
      title,
      url,
      snippet: sn ? stripTags(sn[1]).slice(0, 220) : "",
      displayUrl: displayUrlOf(url),
    });
  }
  return out;
}
function looksBlocked(html: string, status: number): boolean {
  if (status === 403 || status === 429) return true;
  const low = html.toLowerCase();
  return (
    low.includes("unusual traffic") ||
    low.includes("verify you are human") ||
    (low.includes("captcha") && low.includes("bing")) ||
    low.includes("our systems have detected unusual")
  );
}
async function searchBing(
  query: string,
): Promise<{ results: GSearchResult[]; blocked: boolean; rawCount: number }> {
  const q = encodeURIComponent(query);
  // Tanpa mkt/setlang: mkt=id-ID & cc=id SELALU mengembalikan shell
  // kosong 0 hasil dari IP datacenter (diuji langsung + via relay).
  const common = {
    "User-Agent": BING_UA,
    "Accept-Language": "id-ID,id;q=0.9,en;q=0.8",
    Accept: "text/html,application/xhtml+xml",
  };
  // 1) RSS — ringan (~5 KB), judul/link/deskripsi bersih.
  try {
    const rss = await fetchText(`https://www.bing.com/search?q=${q}&format=rss`, common);
    if (rss.status === 200) {
      const parsed = parseBingRss(rss.body);
      if (parsed.length > 0) return { results: parsed, blocked: false, rawCount: parsed.length };
    } else if (looksBlocked(rss.body, rss.status)) {
      return { results: [], blocked: true, rawCount: 0 };
    }
  } catch {
    // lanjut ke HTML
  }
  // 2) HTML biasa.
  try {
    const html = await fetchText(`https://www.bing.com/search?q=${q}`, common);
    if (html.status !== 200) {
      return { results: [], blocked: looksBlocked(html.body, html.status), rawCount: 0 };
    }
    if (looksBlocked(html.body, html.status)) {
      return { results: [], blocked: true, rawCount: 0 };
    }
    const parsed = parseBingHtml(html.body);
    return { results: parsed, blocked: false, rawCount: parsed.length };
  } catch {
    return { results: [], blocked: false, rawCount: 0 };
  }
}

/* ---------- Wikipedia bahasa Indonesia (OpenSearch, tanpa key) ----------
 * Sumber utama untuk query Indonesia (Item 4, 3 Des 2026): Bing
 * untuk query Indonesia terbukti mengembalikan hasil Spanyol, salah
 * query total, atau pornografi — sementara OpenSearch id.wikipedia.org
 * mengembalikan artikel Indonesia yang tepat untuk "fotosintesis",
 * "sejarah indonesia", "biologi", "matematika" (diuji langsung).
 * API resmi Wikimedia, gratis tanpa key; User-Agent deskriptif wajib
 * menurut kebijakan Wikimedia. Deskripsi opensearch selalu kosong,
 * jadi snippet diisi label jujur "Artikel Wikipedia bahasa Indonesia."
 * Bila frasa utuh 0 hasil ("soal matematika", "perangkat
 * fotosintesis"), dicoba kata-per-kata; hasil kata-per-kata hanya
 * dipakai bila judulnya mengandung kata TERPANJANG query — tanpa ini,
 * "perangkat fotosintesis" akan mengembalikan "Perangkat lunak"
 * (perangkat lunak = software, bukan fotosintesis). */
const WIKI_UA =
  "siswa-pijarsekolah/1.0 (https://siswa-pijarsekolah.vercel.app/; school search sheet)";
const WIKI_MAX = 5;

async function searchWikipediaId(
  query: string,
  limit: number,
): Promise<GSearchResult[]> {
  try {
    const url =
      `https://id.wikipedia.org/w/api.php?action=opensearch` +
      `&search=${encodeURIComponent(query)}&limit=${limit}` +
      `&namespace=0&format=json`;
    const { status, body } = await fetchText(url, {
      "User-Agent": WIKI_UA,
      Accept: "application/json",
    });
    if (status !== 200) return [];
    const json = JSON.parse(body) as unknown;
    if (!Array.isArray(json) || json.length < 4) return [];
    const titles = json[1] as unknown;
    const urls = json[3] as unknown;
    if (!Array.isArray(titles) || !Array.isArray(urls)) return [];
    const out: GSearchResult[] = [];
    for (let i = 0; i < titles.length && i < urls.length; i += 1) {
      const title = typeof titles[i] === "string" ? (titles[i] as string) : "";
      const link = typeof urls[i] === "string" ? (urls[i] as string) : "";
      if (!title || !/^https?:\/\//i.test(link)) continue;
      out.push({
        title,
        url: link,
        snippet: "Artikel Wikipedia bahasa Indonesia.",
        displayUrl: displayUrlOf(link),
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** Wikipedia untuk satu query: frasa utuh dulu (maks. 5); bila 0 hasil
 *  dan query multi-kata, coba kata-per-kata (maks. 3 per kata) dengan
 *  syarat judul mengandung kata terpanjang query. Hasil tetap
 *  disaring filter keamanan + relevansi oleh pemanggil. */
async function searchWikipediaIdForQuery(query: string): Promise<GSearchResult[]> {
  const full = await searchWikipediaId(query, WIKI_MAX);
  if (full.length > 0) return full.slice(0, WIKI_MAX);
  const tokens = queryTokens(query);
  if (tokens.length < 2) return [];
  const longest = [...tokens].sort((a, b) => b.length - a.length)[0];
  const longestN = norm(longest);
  const seen = new Set<string>();
  const out: GSearchResult[] = [];
  for (const tok of tokens) {
    const perWord = await searchWikipediaId(tok, 3);
    for (const r of perWord) {
      if (seen.has(r.url)) continue;
      seen.add(r.url);
      if (!norm(r.title).includes(longestN)) continue;
      if (!isSafe(r)) continue;
      out.push(r);
      if (out.length >= WIKI_MAX) return out;
    }
  }
  return out;
}

/* ---------- handler ---------- */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const query = (sp.get("q") ?? "").replace(/\s+/g, " ").trim();
  if (!query) {
    return NextResponse.json(
      { status: "error", query: "", results: [], source: "bing", message: "Kueri kosong." } satisfies GSearchResponse,
      { status: 400 },
    );
  }
  if (query.length > 500) {
    return NextResponse.json(
      { status: "error", query, results: [], source: "bing", message: "Kueri terlalu panjang (maks. 500 karakter)." } satisfies GSearchResponse,
      { status: 400 },
    );
  }
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown";
  if (rateLimited(ip)) {
    return NextResponse.json(
      { status: "error", query, results: [], source: "bing", message: "Terlalu banyak pencarian. Coba lagi sebentar lagi." } satisfies GSearchResponse,
      { status: 429 },
    );
  }
  const cacheKey = norm(query);
  const cached = cacheGet(cacheKey);
  if (cached) {
    return NextResponse.json(cached, { headers: { "Cache-Control": "no-store" } });
  }

  // 1) Brave bila key tersedia.
  const brave = await searchBrave(query);
  if (brave) {
    const filtered = filterRelevant(brave.results, query);
    const body: GSearchResponse =
      filtered.length > 0
        ? { status: "ok", query, results: filtered, source: "brave" }
        : brave.error
          ? { status: "error", query, results: [], source: "brave", message: "Pencarian gagal. Coba lagi." }
          : { status: "empty", query, results: [], source: "brave", message: `Tidak ada hasil untuk "${query}".` };
    // Bila Brave gagal total, jangan langsung error — jatuh ke Bing.
    if (body.status !== "error") {
      cacheSet(cacheKey, body);
      return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
    }
    console.warn("[gsearch] Brave gagal (%s), fallback ke Bing", brave.error);
  }

  // 2) Wikipedia bahasa Indonesia + Bing scrape, paralel.
  //    Wikipedia diutamakan (di atas) karena untuk query Indonesia
  //    Bing sering mengembalikan hasil Spanyol / salah query / pornografi.
  const [wikiRaw, bing] = await Promise.all([
    searchWikipediaIdForQuery(query),
    searchBing(query),
  ]);
  const wiki = filterRelevant(wikiRaw, query);
  const bingFiltered = bing.blocked ? [] : filterRelevant(bing.results, query);

  // Gabung: Wikipedia dulu, lalu Bing; dedupe URL; maks. 10.
  const merged: GSearchResult[] = [];
  const seenUrls = new Set<string>();
  const wikiUrls = new Set(wiki.map((r) => r.url));
  const bingUrls = new Set<string>();
  for (const r of [...wiki, ...bingFiltered]) {
    if (seenUrls.has(r.url)) continue;
    seenUrls.add(r.url);
    merged.push(r);
    if (!wikiUrls.has(r.url)) bingUrls.add(r.url);
    if (merged.length >= MAX_RESULTS) break;
  }

  // 3) Fallback kata-per-kata (Bing) bila hasil masih < 3 dan query
  //    multi-kata: cari tiap kata kunci terpisah, saring terhadap
  //    query asli (aturan kata kuat di filterRelevant tetap berlaku).
  if (merged.length < 3) {
    const tokens = queryTokens(query);
    if (tokens.length >= 2 && !bing.blocked) {
      const byLength = [...tokens]
        .sort((a, b) => b.length - a.length)
        .slice(0, 2);
      const perWord = await Promise.all(byLength.map((t) => searchBing(t)));
      for (const pw of perWord) {
        if (pw.blocked) continue;
        for (const r of filterRelevant(pw.results, query)) {
          if (seenUrls.has(r.url)) continue;
          seenUrls.add(r.url);
          merged.push(r);
          bingUrls.add(r.url);
          if (merged.length >= MAX_RESULTS) break;
        }
        if (merged.length >= MAX_RESULTS) break;
      }
    }
  }

  let body: GSearchResponse;
  if (merged.length > 0) {
    const hasWiki = merged.some((r) => wikiUrls.has(r.url));
    const hasBing = merged.some((r) => bingUrls.has(r.url));
    body = {
      status: "ok",
      query,
      results: merged,
      source: hasWiki && hasBing ? "mixed" : hasWiki ? "wikipedia" : "bing",
    };
  } else if (bing.blocked) {
    body = {
      status: "blocked",
      query,
      results: [],
      source: "bing",
      message: "Bing memblokir pencarian ini dari server. Coba lagi, atau buka hasilnya sebagai tab.",
    };
  } else {
    body = {
      status: "empty",
      query,
      results: [],
      source: "mixed",
      message: `Tidak ada hasil yang relevan untuk "${query}" di Wikipedia maupun Bing.`,
    };
  }
  cacheSet(cacheKey, body);
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
