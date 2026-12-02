# Laporan Bugfix — Hasil Pencarian Google di Bottom Sheet (GSearch)

Tanggal: 2 Des 2026. Repo lokal: `~/workspace/pijar-web-public` (snapshot tanpa `.git` — commit/branch tidak bisa diverifikasi lokal; parent yang push).
Live: https://siswa-pijarsekolah.vercel.app/ (Vercel `siswa-pijarsekolah`, main 0de49ca sebelum perubahan ini).
Status: SELESAI, gate hijau mobile + desktop. **TIDAK DI-PUSH** (butuh kartu persetujuan user).

## 1. Hasil uji penentu Bing (Langkah 1)

5 query × 2 ulangan × (dengan `mkt=id-ID&setlang=id&cc=id` / tanpa mkt) × (langsung dari VM ini / via relay `/web/` live).
Ringkasan: **Bing langsung JUGA tidak stabil / salah konten — ketidakstabilan BUKAN dari relay.**

| Query | Langsung, mkt=id-ID | Langsung, tanpa mkt | Via relay, tanpa mkt |
|---|---|---|---|
| wikipedia | 200, 92 KB, 0 hasil (shell) | 200, 7 hasil, relevan 5/5 | 200, 7 hasil, relevan |
| fotosintesis | 200, 92 KB, 0 hasil | 200, 10 hasil, **0/5 relevan — PORNOGRAFI** ("bokep" XNXX/Pornhub) | 200, 10 hasil, Spanyol |
| soal matematika | 200, 92 KB, 0 hasil | 200, 10 hasil, definisi kamus "soal" saja; ulangan lain "Aktivasi Windows 10" | 200, 7–10 hasil, sama |
| sejarah indonesia | 200, 92 KB, 0 hasil | 200, 10 hasil, **pornografi** (KASKUS "Bokep Jepang" dll.) | 200, 0 hasil |
| photosynthesis (EN) | 200, 92 KB, 0 hasil | 200, 10 hasil, relevan 5/5, stabil | 200, 10 hasil, relevan |

Probe ronde 2 (tambahan): `cc=id` saja → 0 hasil; `setlang=id` saja → hasil Spanyol;
`mkt=en-US` → hasil Spanyol; `format=rss` → 10 item, sama persis dengan HTML (Spanyol untuk
"fotosintesis", 0 item untuk "sejarah indonesia", definisi "soal" untuk "soal matematika");
UA mobile → 0 hasil; DuckDuckGo html/lite langsung → 202, 0 hasil (diblokir).
Shell `mkt=id-ID` (92 KB, judul "fotosintesis - Mencari", `lang=id`) berisi `b_results`
tapi 0 `b_algo` — shell kosong, bukan halaman diblokir (tanpa penanda captcha).

**Kesimpulan:** hasil langsung dan via relay IDENTIK (sampai ke urutan yang sama) → bukan
cache relay. Bing dari IP datacenter: (a) pasar `id-ID` selalu shell kosong, (b) tanpa mkt
hasil sering berbahasa Spanyol / salah query total / pornografi, (c) berubah antar ulangan.
Dipakai jalur **Bing scrape + filter ketat** sesuai instruksi (bukan karena Bing bagus,
melainkan karena tidak ada jalur gratis lain yang bekerja — lihat §4).

## 2. Jalur yang dipakai

`GET /api/gsearch?q=...&hl=id` → JSON `{ status, query, results[], source, message? }`:

- **Brave Search API dulu** bila env `BRAVE_SEARCH_API_KEY` ada (JSON resmi,
  `safe_search=strict`); bila Brave gagal → fallback Bing. Bila key belum ada → langsung Bing.
- **Bing scrape langsung server-side** (bukan lewat `/web/`): RSS dulu (`format=rss`,
  ringan ~5 KB, judul/link bersih), bila 0 item → HTML (`b_algo`, tanpa mkt/setlang).
  Timeout 8 dtk per percobaan, tanpa cookie/session.
- **Filter keamanan + relevansi (kunci):**
  - Blocklist pornografi/dewasa (domain: xnxx/pornhub/xhamster/xvideos/eporner/dll.;
    kata: bokep, pornhub, jav, hentai, porn, "video dewasa", dll.) — hasil dibuang total.
  - Relevansi: **judul WAJIB mengandung ≥1 kata kunci query** (normalisasi tanpa aksen,
    jadi "fotosintesis" cocok dengan "Fotosíntesis"). Kecocokan URL saja TIDAK cukup
    (temuan E2E: "Login dengan Google" sempat lolos hasil "Lupa AI" lewat kata "login" di URL).
  - Tolak URL non-http(s) dan host bing.com; dedupe; maks. 10 hasil; urutkan by skor
    (judul 2x, URL 1x).
  - 0 hasil sesudah filter → `empty` (bukan hasil salah); HTTP 403/429 atau penanda
    bot-check → `blocked`; gagal fetch → `error`.
- Cache in-memory 60 dtk/query (maks. 200 entri); rate-limit 30 req/menit/IP; q ≤ 500 karakter.

**Sheet (`app/page.tsx`):** iframe Google DIGANTI daftar hasil UI sendiri (judul tebal
maks. 2 baris, displayUrl, cuplikan 2–3 baris, kartu = `<button>`). Klik kartu → tab biasa
di dalam web via relay `/web/<host>/<path>`. Label jujur "Hasil dari Bing" (atau "Hasil
dari Brave"). Loading → skeleton; empty/blocked/error → pesan + "Coba lagi" (re-fetch)
+ "Buka di tab baru" (**pencarian Bing**, bukan Google — Google kena `/sorry/` juga).
Peek, X, gelembung "Cari di Google | Salin" dipertahankan. Peek → buka lagi TIDAK
mem-fetch ulang (hasil dipertahankan; fetch tidak dibatalkan saat peek — lihat catatan
di kode soal guard `gsearchLatestRef`).

**Perubahan yang TIDAK direncanakan tapi TERBUKTI perlu:** `middleware.ts` me-rewrite
SEMUA path non-excluded ke `/pijar/portal/...` — `/api/gsearch` ikut ter-rewrite dan
mengembalikan HTML Pijar, bukan JSON. Ditambah pengecualian eksak `pathname ===
"/api/gsearch"` (+ komentar). Tidak ada perubahan di `app/web/[...parts]/route.ts`,
`lib/proxy.ts`, atau `research/`.

## 3. File berubah

| File | Perubahan |
|---|---|
| `app/api/gsearch/route.ts` | BARU (492 baris): route Brave → Bing scrape + filter + cache + rate-limit |
| `app/page.tsx` | Sheet iframe → daftar hasil + fetch effect + `openBingSearchInNewTab` + `openGsheetResult`; hapus deteksi `/sorry/`/iframe |
| `app/globals.css` | CSS baru `.gsheet-body`, `.gsheet-result*`, `.gsheet-source`, `.gsheet-skeleton`; hapus `.gsheet-frame-wrap iframe` |
| `middleware.ts` | Pengecualian `"/api/gsearch"` dari rewrite portal |

## 4. Gate (dari nol)

- `tsc --noEmit`: **0 error**. `npm run build`: **OK** (`ƒ /api/gsearch` terdaftar).
- Smoke HTTP staging (port 3107, sudah dimatikan per-PID): `/` 200; `/api/gsearch`
  mengembalikan JSON `ok` untuk wikipedia/photosynthesis/sejarah indonesia;
  `empty` untuk query yang Bing-nya sampah; 400 tanpa q / q 501 karakter.
- E2E Playwright (Chromium cache lokal, bukan live browser): **mobile Pixel 5 14/14
  PASS; desktop 1280×800 14/14 PASS** (desktop run pertama 16/17 — gate (i) 2/3
  karena undian Bing; run ulang 14/14). Rincian: (i) 3+ query Indonesia hasil nyata
  & relevan ("Lupa Password" 9–10 hasil, "Login dengan Google" 3–5 hasil: Sign in -
  Google Accounts/Login.gov/Instagram, "Nomor Peserta" 8 hasil); (ii) klik hasil →
  tab baru di dalam web (host lupa.art / accounts.google.com, frames 2→3, sheet
  tertutup); (iii) empty/blocked via intersepsi: pesan + "Coba lagi" (request API baru
  terbukti) + "Buka di tab baru" → tab `/web/www.bing.com/search?q=...`;
  (iv) peek (ciutkan → ketuk → buka lagi) + X; (v) login termuat (form Masuk/Password),
  address-bar `example.com` → navigasi + konten tampil, toggle mode desktop (badge
  DESKTOP hilang/muncul), hide-Chrome + restore via FAB.
- Catatan gate: (a) Bing fluktuatif antar panggilan — query yang sama bisa `ok` di satu
  run dan `empty` di run lain; sheet TIDAK PERNAH menampilkan hasil salah/pornografi
  di semua run (filter bekerja; "Ubah Alamat Email"/"Nomor Peserta"/"Ingat Saya"
  sesekali `empty` — perilaku yang ditangani, bukan bug). (b) Console errors
  `ERR_TUNNEL_CONNECTION_FAILED` + satu 500/401 adalah noise lama (aset upstream Pijar
  lewat proxy VM; sudah ada sebelum perubahan ini). (c) Login kredensial TIDAK diuji
  submit (hanya form termuat) — tidak ada kredensial di tangan agen ini.
- Dua temuan selama gate (sudah diperbaiki, keduanya dari skrip tes BUKAN produk —
  dibuktikan dengan skrip debug `debug-bubble.js`): (1) race gelembung basi (poll
  300 ms) — skrip tes kini menunggu query sheet == frasa; (2) `activeFrame` memakai
  `frames().at(-1)` — salah sesudah tab ke-2 dibuka; kini memakai `iframe:visible`.

## 5. Rekomendasi CONFIG — Brave Search API (perbaikan sesungguhnya)

Bing scrape adalah perban: hasil benar hanya ~60–70% panggilan untuk query Indonesia,
sisanya `empty`. Brave Search API memberi JSON resmi yang stabil.

1. Buka https://brave.com/search/api/ → signup akun Brave (**siapkan kartu kredit** —
   paket gratis $5/bulan ≈ 1.000 pencarian; kartu untuk verifikasi, tidak langsung ditagih).
2. Di dashboard Brave Search API → buat subscription **Free** → salin token API.
3. Vercel → project `siswa-pijarsekolah` → Settings → Environment Variables → tambah
   `BRAVE_SEARCH_API_KEY` = `<token>` (Production) → **Redeploy**.
4. JANGAN pernah kirim/paste token lewat chat. Sesudah redeploy, route otomatis memakai
   Brave (`source: "brave"` di respons) dan Bing hanya jadi fallback bila Brave gagal.
   Tidak ada perubahan kode yang dibutuhkan — struktur + komentar sudah ada di
   `app/api/gsearch/route.ts`.

Alternatif yang TIDAK direkomendasikan: Google Programmable Search API (tertutup untuk
pelanggan baru, mati total 1 Jan 2027); Bing Web Search API (tier gratis terbatas,
belum diimplementasikan — Brave sudah cukup).
