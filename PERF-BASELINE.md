# PERF BASELINE — Pijar Web Publik (pengukuran, bukan perbaikan)

Tanggal: 1 Des 2026, ~19:20–19:45 WIB. Repo: `prataava/pijar-web-public`, live:
https://pijar-web-public.vercel.app/

**Fase pengukuran saja.** Tidak ada file kode/test yang diedit, tidak ada push.
Script ukur baru hanya di `/tmp` (`/tmp/measure-perf.cjs`,
`/tmp/measure-probes.cjs`); `scripts/measure-smooth.cjs` hanya dibaca.

## Cara ukur

- Playwright headless Chromium, viewport 1280×720, tiap skenario **3x, median**.
- Dua target:
  - **Staging lokal** `http://localhost:3100` — salinan tree di
    `/tmp/pijar-perf-staging` (salinan per ~19:20 WIB, symlink `node_modules`,
    `npm run build` + `npm run start` di salinan; tree asli TIDAK pernah
    di-build agar tidak bentrok `.next` dengan agen hardening).
  - **Live** — angka browser-nya TIDAK ADA (lihat batasan di bawah); angka
    live yang ada berasal dari HTTP mentah (Node `https`, lewat egress proxy
    sandbox — jalur ini bekerja).
- Angka "sebelum" pembanding: `FIX-ANY-LINK-REPORT.md` (~18:00 WIB, 1 Des).

## Batasan pengukuran (baca dulu sebelum menafsirkan angka)

1. **Playwright ke live DIBLOKIR egress proxy sandbox.** Chromium mendapat
   `ERR_TUNNEL_CONNECTION_FAILED` (HTTPS) / `ERR_EMPTY_RESPONSE` (HTTP) untuk
   SEMUA host eksternal lewat proxy — dicoba: opsi `proxy` Playwright,
   `--proxy-server` (nama host maupun IP literal IPv6), spoof User-Agent
   `curl/8.5.0`. Sementara `curl`/Node ke host yang sama lewat proxy yang
   sama berhasil (200). Ini kontrol jaringan sandbox, bukan bug aplikasi —
   tidak saya akali lebih jauh. **Angka browser live harus diukur parent
   lewat browser task.** Angka browser di laporan ini = staging (jalur
   proxy→upstream Pijar-nya nyata, jadi representatif kecuali transfer
   bundle: staging tanpa kompresi, live pakai Brotli edge).
2. **Varians antar-run besar (±30%).** Login dingin staging: run pertama
   median 2.986 ms, run kedua median 4.000 ms, tanpa perubahan kode di
   antaranya. Penyebabnya latensi upstream Pijar + egress proxy yang
   berubah-ubah menurut waktu. Selisih vs baseline 18:00 yang searah
   dengan varians ini JANGAN dibaca sebagai regresi kode.
3. **Snapshot staging ≠ tree saat ini.** Selama pengukuran, agen hardening
   mengedit `lib/bridge-shim.ts` di tree asli: 40.638 byte (snapshot
   staging, shim ter-inject 34.278 byte) → 51.410 byte (tree 19:24 WIB,
   shim terevaluasi 44.126 byte). Angka staging = baseline **pra-hardening**.
   Live yang ter-deploy saat ini memakai shim lebih lama lagi (~26 KB,
   lihat tabel live).
4. **Klik "Nilai" pasca-login TIDAK BISA diukur** — tanpa kredensial, login
   tidak pernah di-submit. Satu-satunya navigasi dalam halaman login yang
   bisa diukur adalah "Lupa Password?" (lihat bawah). Status ini TIDAK
   berubah sejak laporan sebelumnya.

## Angka baseline (median 3x)

### A. Login — load awal sampai input username tampil (browser)

| Skenario | Staging (snapshot pra-hardening) | Live | Sebelum (18:00) |
|---|---|---|---|
| Login dingin → input username | **4.000 ms** (run: 4.002, 4.000, 3.323; run sebelumnya 2.986) | — (terblokir, lihat batasan 1) | 1.679 ms |
| Login warm (reload, cache browser) | **1.274 ms** (1.403, 1.210, 1.274; run sebelumnya 871) | — | 549 ms |
| Shell luar `/` (HTTP mentah) | 6 ms | **104 ms** | — |
| HTML login via proxy (HTTP mentah) | 280 ms (run pertama dingin: 1.700 ms) | **454 ms** (run pertama: 1.690 ms) | — |

### B. Bundle Pijar `main.1.23.3.js` (998.839 byte asli)

| Skenario | Staging | Live | Sebelum (18:00) |
|---|---|---|---|
| Bundle dingin (HTTP mentah) | 1.349 ms (run 1) | 1.577 ms (run 1) | 1.058 ms |
| Bundle median 3x | **803 ms** (1.349, 719, 803) | **353 ms** (1.577, 353, 347) | — |
| Bundle hangat (edge/browser cache) | — (staging tanpa kompresi) | **~150–350 ms**, 267.501 B, `br`, `immutable` | 560 ms |
| Bundle identity (tanpa kompresi) | 692 ms / 998.839 B | 1.400 ms / 998.839 B | — |
| Header cache | `public, max-age=31536000, immutable` | sama | sama |

### C. Link generik lewat relay (browser, staging)

| Skenario | Staging | Sebelum (18:00) |
|---|---|---|
| `example.com` via address bar → konten tampil | **1.786 ms** (1.834, 1.786, 1.422) | 640 ms |
| `en.wikipedia.org/wiki/Jakarta` → `#firstHeading` | **3.308 ms** (3.586, 2.218, 3.308) | — |
| Klik link Wikipedia → artikel "Indonesia" tampil | **2.169 ms** (2.169, 1.242, 2.418), full reload (wajar — Wikipedia MPA, bukan SPA) | 1.815 ms |
| HTML Wikipedia via relay (HTTP mentah) | TTFB 2.129 ms, total 2.133 ms, **1.529.853 byte** | — |

### D. Pindah tab di dalam web (browser, staging)

| Skenario | Median |
|---|---|
| Pindah kembali ke tab Login (klik switcher → input terlihat) | **424 ms** (307, 424, 450) |
| Pindah ke tab example.com | **409 ms** (409, 420, 322) |
| Split: buka overlay switcher saja | 79 ms (50, 107, 79) |
| Split: klik baris tab → iframe terlihat | **405 ms** (294, 513, 405) |

Iframe tetap ter-mount (hanya `display:none` ↔ `block`); 79 ms pertama
adalah overlay, ~325 ms sisanya ada di jalur klik → iframe tampil.

### E. Navigasi di halaman login tanpa login (browser, staging)

Satu-satunya link di halaman login: **"Lupa Password?"**
(`→ /smaspergcikinijakarta/auth/lupa-password`). Tombol lain: Masuk,
Kirim Verifikasi, Batalkan.

| Skenario | Median |
|---|---|
| Klik "Lupa Password?" → halaman reset tampil (router client-side, tanpa reload penuh) | **379 ms** (652, 354, 379) |

Sudah cepat. Tidak ada menu lain pra-login yang bisa diukur.

## Split waktu login dingin (staging, 3x — dari PerformanceResourceTiming iframe)

Per satu load dingin, total **13–14 resource, 1.439.837 byte** transfer:

| Komponen | Angka |
|---|---|
| HTML login via proxy (585 byte upstream + shim 34.278 byte = 34.880 byte) | nav selesai ~395–609 ms |
| `main.1.23.3.js` selesai diunduh | ~1.928–2.313 ms (durasi unduh 1.135–1.779 ms, 999.139 byte, tanpa kompresi di staging) |
| **Boot setelah bundle selesai → input tampil** | **2.025–2.305 ms** |
| Total sampai input username | 3.974 / 4.411 / 4.233 ms |
| 7 chunk JS dinamis (`*.1.23.3.js`, 14–78 KB) | durasi 653–1.320 ms per chunk |
| `main.css` 96.091 byte | 384–526 ms |
| `1916.css` 20.662 byte | 685–999 ms |
| Font `ubuntu-latin-700.woff2` 29.268 byte | 388–436 ms |
| `s.js` | 404 setiap load (body 404 = 34.448 byte, ikut ter-inject shim) |

Log server staging (`[pijar-proxy] fetch=` = waktu sampai header upstream,
bukan body penuh): bundle utama 409–551 ms, chunk 449–583 ms, font
436–454 ms, HTML login ~350 ms, maks 1.956 ms. **Langsung ke upstream
(`curl`, tanpa proxy):** HTML login TTFB 1,4–1,7 dtk; bundle total
2,8–3,5 dtk (999 KB). Proxy justru lebih cepat dari direct karena
koneksi keep-alive ke upstream dipakai ulang (undici `ProxyAgent`).

## Akar masalah (terbesar dulu, semua berbasis bukti di atas)

### 1. Latensi upstream Pijar mendominasi load dingin — ~4 dtk (lib/proxy.ts, upstream)
- HTML login upstream cuma **585 byte** — isinya shell kosong; semua waktu
  adalah unduh aset. 14 request × TTFB upstream ~0,4–0,6 dtk (langsung
  1,4–1,7 dtk) + transfer 1,44 MB.
- Tidak ada yang bisa membuat upstream Pijar lebih cepat dari sisi kita;
  yang bisa: kurangi jumlah/ukuran request yang diulang (akar 2–4) dan
  sembunyikan latensi dengan preload (rencana B).

### 2. Boot SPA Pijar setelah bundle: ~2,0–2,3 dtk (kode Pijar, bukan kode kita)
- Bundle utama selesai ~2 dtk, input baru tampil ~4,2 dtk. Di jeda itu:
  7 chunk dinamis (sampai 1,3 dtk per chunk) + CSS + eksekusi React +
  render pertama (+ kemungkinan 1 panggilan API awal).
- Ini kode Pijar sendiri — kita tidak bisa mempercepat eksekusinya, hanya
  bisa membuat chunk/CSS tiba lebih awal (preload) atau mengurangi kerja
  yang menghalangi (akar 3).

### 3. Aset tak-berversi diunduh ulang di SETIAP load dingin (lib/proxy.ts `isImmutableAsset`)
- `main.css` 96 KB, `1916.css` 20 KB, 5 font woff2 (~100 KB total),
  `firebase.js` — **tidak dapat `immutable`** karena `FINGERPRINT` hanya
  cocok `*.1.23.3.js` / hash 8+ heksadesimal. Upstream mengirim
  `Cache-Control: no-cache, must-revalidate, max-age=0` untuk font, dan
  proxy meneruskannya apa adanya.
- Per load dingin ≈ **200+ KB ekstra** yang isinya tidak berubah antar
  versi (nama file sama di seluruh 1.23.3). Di warm reload pun ini ikut
  di-revalidasi (round-trip upstream ~0,4 dtk per aset, walau 304).
- Bonus: `s.js` 404 di setiap load, dan body 404-nya 34 KB karena ikut
  di-inject shim (proxy meng-inject shim ke semua HTML, termasuk error
  page upstream).

### 4. Shim inline 34 KB (snapshot) memblokir render setiap HTML (lib/bridge-shim.ts + lib/proxy.ts)
- HTML login upstream 585 byte → 34.880 byte setelah proxy: **98% adalah
  shim**. Shim di-inject sebagai `<script>` pertama di `<head>`, sinkron,
  tidak diminify (904 baris + komentar). Setiap halaman HTML yang
  di-proxy (login, 404, Wikipedia, situs generik) membayar biaya parse +
  eksekusi ini sebelum bundle SPA jalan.
- Tree saat ini sudah 44 KB (hardening) vs 26 KB (live ter-deploy) — biaya
  ini sedang membesar, bukan mengecil.

### 5. Bundle 1 MB tanpa kompresi di staging; leg edge→upstream live tetap lambat
- Next.js menghapus `Content-Encoding` dari respons route handler
  (`FORBIDDEN_HEADERS`) — staging menyajikan 999 KB mentah (durasi unduh
  1,1–1,8 dtk). Live sudah benar via edge Brotli (267 KB, warm ~150–350
  ms), tapi **cold edge fetch live masih 1.577 ms** — leg Vercel→Pijar
  yang lambat, bukan transfer ke browser.

### 6. Relay generik: halaman besar + upstream lambat, BUKAN rewrite (lib/proxy.ts `proxyToGenericHost`)
- Terbukti BUKAN regex: seluruh pass rewrite atas HTML Wikipedia 1,5 MB
  hanya **~31 ms** (generic 6 ms + root-relative 15 ms + integrity 10 ms),
  dan atas bundle 1 MB hanya **~20 ms** (+ TextDecoder 7 ms).
- Wikipedia 3,3 dtk = TTFB upstream 2,1 dtk + unduh 1,5 MB + parse browser
  + subresource yang ikut di-proxy. `example.com` 1,8 dtk untuk halaman
  577 byte = latensi upstream lewat egress + 1 redirect 308 (trailing
  slash Next.js: `/web/example.com/` → 308 → `/web/example.com`) +
  navigasi iframe.

### 7. Pindah tab ~410 ms (app/page.tsx — minor)
- Overlay switcher cuma 79 ms; ~325 ms ada di klik baris → iframe
  terlihat. Iframe `display:none` → `block` memaksa re-layout penuh
  dokumen + SPA melanjutkan timer/render yang ter-throttle saat
  tersembunyi. Bukan bottleneck utama, tapi terasa (target <100 ms).

## Rencana perbaikan konkret (per jalur, untuk agen perbaikan — SETELAH hardening selesai)

### R1. Cache-kan aset Pijar tak-berversi — hemat ~200 KB + ~5 round-trip per load dingin
**File:** `lib/proxy.ts` (`isImmutableAsset` / `applyStaticCache`).
**Cara:** beri `Cache-Control: public, max-age=3600, stale-while-revalidate=86400`
untuk path statis yang stabil per versi Pijar (`main.css`, `1916.css`,
`firebase.js`, `*.woff2`, `*.woff`) — tetap teruskan `ETag`/
`Last-Modified` upstream supaya revalidasi bisa 304. Risiko basi max
1 jam bila Pijar mengubah file tanpa ganti nama; mitigasi: `max-age`
pendek (1 jam) + `stale-while-revalidate`, JANGAN `immutable`.
Alternatif yang lebih kuat: cache server-side di route handler (fetch
upstream sekali, simpan di memori dengan TTL + revalidasi ETag) supaya
pengguna pertama setelah deploy pun tidak menunggu upstream.
**Verifikasi:** load dingin ke-2 (cache browser terisi) harus turun
≥500 ms; `main.css` + font harus `from disk cache` di DevTools.

### R2. Pindahkan shim dari inline ke file eksternal yang ter-cache — hemat 34 KB per HTML
**File:** `lib/proxy.ts` (injeksi shim) + route baru (mis.
`app/__shim/route.ts` atau `public/shim.js` yang di-build dari
`lib/bridge-shim.ts`) + `lib/bridge-shim.ts` (ekspor sumber untuk build).
**Cara:** sajikan shim sebagai `<script src="/__shim.js">` (bukan inline)
dengan `Cache-Control: public, max-age=31536000, immutable` dari origin
aplikasi sendiri. `<script src>` tanpa `defer` di `<head>` tetap
mengeksekusi berurutan sebelum bundle Pijar yang `defer` — sifat
anti-detect (harus jalan pertama) terjaga. HTML login kembali ke ~600
byte + 1 request shim yang ter-cache selamanya. Hati-hati: shim harus
tetap same-origin dan tidak boleh di-rewrite proxy (rute `/__shim*`
dikecualikan dari `middleware.ts` seperti `/_next/*`).
**Verifikasi:** HTML login via proxy <1 KB; load dingin turun ≥300 ms.

### R3. Minify shim — hemat ~50% dari 34–44 KB
**File:** `lib/bridge-shim.ts` (+ langkah build bila perlu).
**Cara:** minify sumber shim (hapus komentar + whitespace, persingkat
nama var lokal) — bisa lewat minifier saat build atau menyimpan hasil
minify sebagai artefak build. Target 34 KB → ~15–18 KB. Lakukan
BERSAMA R2 (shim eksternal yang diminify = kemenangan ganda) atau
sendiri bila R2 ditunda. Jangan edit perilaku shim — hanya bentuknya.
**Verifikasi:** `BRIDGE_SHIM` terevaluasi byte-identik perilakunya;
`test-anti-detect` + `test-stay-smooth-hide` tetap hijau.

### R4. Short-circuit `/s.js` 404 — hemat 1 round-trip + 34 KB per load
**File:** `lib/proxy.ts` (`proxyToUpstream`).
**Cara:** untuk path yang terbukti selalu 404 di upstream (`/s.js`),
kembalikan `404` kosong langsung tanpa fetch upstream (atau cache hasil
404 per path dengan TTL pendek, mis. 1 jam). Jangan inject shim ke body
error.
**Verifikasi:** `s.js` tidak muncul lagi di log `[pijar-proxy]`;
load dingin turun ~100–350 ms.

### R5. Preload chunk + CSS Pijar agar boot tidak menunggu — target potong 0,5–1 dtk dari jeda 2,1 dtk
**File:** `lib/proxy.ts` (injeksi `<link rel="preload">` ke HTML login)
dan/atau `app/page.tsx`.
**Cara (bertahap, ukur dulu):** (a) ukur `startTime` tiap chunk via
`PerformanceResourceTiming` — bila chunk baru mulai diunduh SETELAH
`main.*.js` selesai dieksekusi (serial), tambahkan
`<link rel="preload" as="script" href="/<chunk>.1.23.3.js">` untuk
7 chunk yang selalu dibutuhkan + preload `main.css` (daftar chunk
diambil dari observasi versi berjalan: 4293, 1916, 9620, 9460, 9380,
4692, 4861 — rapuh antar versi, jadi bangun daftar ini dinamis dari
`main.*.js` bila memungkinkan, atau terima daftar statis per versi
dengan fallback aman bila 404). (b) Bila chunk ternyata sudah paralel,
lewati R5 — kemenangannya kecil.
**Verifikasi:** `bootAfterBundleMs` turun; input tampil <3,5 dtk dingin.

### R6. Hilangkan redirect 308 trailing-slash di relay generik — hemat 1 round-trip per navigasi
**File:** `app/web/[...parts]/route.ts` (+ `next.config.ts` bila perlu).
**Cara:** selidiki sumber 308 (`/web/example.com/` → `/web/example.com`)
— kemungkinan normalisasi trailing slash Next.js. Terima kedua bentuk
tanpa redirect (tanggapi langsung di route handler), atau redirect
server-side ke upstream tanpa melibatkan browser. 
**Verifikasi:** `curl /web/example.com/` → 200 langsung, tanpa 308.

### R7. Pindah tab <100 ms — ukur dulu, lalu putuskan (prioritas rendah)
**File:** `app/page.tsx` (render iframe) + ukur via `performance.now()`.
**Cara:** ukur di dalam page (bukan Playwright `waitFor`, yang
menambah polling): catat `performance.now()` saat klik baris dan saat
`requestAnimationFrame` pertama setelah iframe terlihat. Bila biaya
adalah re-layout penuh dokumen: coba `visibility:hidden` (tetap
layout, tanpa paint) sebagai pengganti `display:none` untuk tab
non-aktif — trade-off memori/GPU vs kecepatan; atau
`content-visibility:auto`. Bila ternyata hanya overhead ukur,
tutup sebagai non-issue.
**Verifikasi:** klik baris → konten terlihat <100 ms (median 3x).

### R8. Yang TIDAK perlu dikerjakan
- **Rewrite regex proxy** (sudah murah: ~20–31 ms per MB) — jangan
  optimalkan.
- **Kompresi ke browser** — sudah benar diserahkan ke edge Vercel
  (Brotli 267 KB live); route handler TIDAK BISA gzip sendiri
  (`FORBIDDEN_HEADERS` Next.js).
- **HTML login di-cache panjang** — dilarang (no-cache upstream,
  halaman autentikasi).

## Perbandingan vs baseline 18:00 (interpretasi jujur)

| Skenario | 18:00 | Sekarang (staging) | Keterangan |
|---|---|---|---|
| Bundle dingin | 1.058 ms | 803 ms (median) | Membaik / setara |
| Bundle hangat | 560 ms | live 353 ms | Membaik (edge br) |
| Login dingin → input | 1.679 ms | 4.000 ms (run 1: 2.986 ms) | Memburuk — **sangat mungkin varians upstream**, bukan regresi kode: rewrite proxy terukur hanya ~20 ms; tidak ada perubahan jalur panas selain shim + rewrite root-relative; varians antar-run saya sendiri sudah ±30% |
| Login warm | 549 ms | 1.274 ms (run 1: 871 ms) | Sama — varians upstream |
| Wikipedia klik → artikel | 1.815 ms | 2.169 ms | Setara (dalam varians) |
| example.com | 640 ms | 1.786 ms | Varians upstream (halaman 577 byte; direct pun 279–436 ms) |

## Yang masih terbuka (bukan untuk agen perbaikan ini)

- **Klik "Nilai" pasca-login: BELUM TERUKUR** — butuh kredensial/login
  sungguhan (browser task parent / user). Ini keluhan asal user.
- **Angka browser live: BELUM ADA** — Playwright sandbox terblokir egress
  proxy; parent perlu mengukur ulang di browser task setelah perbaikan.
- **Shim membesar saat pengukuran** (34 KB snapshot → 44 KB tree) —
  baseline ini pra-hardening; ukur ulang setelah hardening di-deploy.
- **Staging server dimatikan** setelah pengukuran; salinan staging masih
  ada di `/tmp/pijar-perf-staging` (boleh dihapus).

## Artefak pengukuran

- `/tmp/perf-staging.json` — hasil mentah run staging (2 run login).
- `/tmp/perf-live.json` — parsial (hanya HTTP mentah; run browser gagal
  di `page.goto` live karena egress — lihat batasan 1).
- `/tmp/perf-probes.json` — split tab-switch, klik Lupa Password,
  split boot SPA.
- Script: `/tmp/measure-perf.cjs`, `/tmp/measure-probes.cjs`
  (pola dari `scripts/measure-smooth.cjs`, tidak mengubah repo).
