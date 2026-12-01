# VERIFY — Perbaikan kelancaran navigasi web Pijar publik ("smooth")

Tanggal: 1 Des 2026, ~17:30–18:00 WIB.
Lingkup: salinan staging `~/workspace/pijar-web-public-staging-smooth`
(server lokal `npm start` port 3100, build produksi Next.js 15).
Patch: `~/workspace/pijar-web-public-smooth.patch`
(3 file: `lib/proxy.ts`, `lib/bridge-shim.ts`, `scripts/measure-smooth.cjs` baru).
Repo utama TIDAK diubah kecuali file laporan ini; TIDAK ada push.

## Ringkasan

Keluhan user: mencet menu "Nilai" di dalam portal loadingnya lama; maunya
langsung cepat, super lancar, super smooth.

Hasil: tiga akar masalah terbukti dan diperbaiki, satu hipotesis terbantahkan.

1. **Handler klik shim (capture phase) MEMAKSA full reload** pada link absolut
   yang sebenarnya ditangani router secara client-side — terbukti di halaman
   uji mock (klik link absolut Pijar yang ditangani router → full reload,
   marker JS hilang). Diperbaiki: pindah ke bubble phase + lewati bila
   `defaultPrevented`. Catatan penting: menu Pijar ("Nilai" dkk.) memakai
   link RELATIF + React Router, jadi shim lama tidak pernah mengganggu menu
   itu secara langsung — tapi perbaikan ini tetap menghilangkan satu sumber
   full reload untuk semua link absolut, dan WAJIB untuk mode generik.
2. **Double-rewrite di mode generik (bug nyata, parah):** klik link apa pun di
   situs generik (mis. Wikipedia) dinavigasikan shim ke
   `/web/localhost:3100/web/en.wikipedia.org/...` → HTTP 400, halaman tidak
   pernah tampil. Penyebab: `relayUrl` me-relay ulang URL yang sudah
   berupa path relay same-origin. Diperbaiki: URL same-origin dilewati
   apa adanya (juga memperbaiki `fetch`/XHR relatif yang kena nasib sama).
3. **Bundle ~1 MB tanpa kompresi dan tanpa cache:** `main.1.23.3.js`
   998.839 byte ditransfer utuh tiap full load (2,0–3,6 detik) dan tanpa
   `Cache-Control`. Diperbaiki: aset fingerprinted (versi/hash di nama file)
   kini `Cache-Control: public, max-age=31536000, immutable`; proxy minta
   `Accept-Encoding: gzip` ke upstream (leg server→upstream jadi ~264 KB)
   dan men-decode sebelum rewrite. Kompresi ke browser TIDAK dilakukan
   manual di route handler — lihat jebakan di bawah.

## Angka SEBELUM vs SESUDAH

Semua waktu diukur di sandbox ini (egress lewat proxy, latensi upstream
bervariasi antar run — rentang 5 run baseline dicantumkan). Skrip ukur:
`scripts/measure-smooth.cjs` (ada di patch).

| Skenario | SEBELUM (run formal 10:43 + rentang 5 run) | SESUDAH (2 run) |
|---|---|---|
| Bundle `main.1.23.3.js` — fetch dingin (curl, identity) | 2.029 ms (rentang 2.029–3.620 ms), 998.839 B, tanpa `Cache-Control`, tanpa `Content-Encoding` | 1.220 / 1.076 ms, 998.839 B, `Cache-Control: public, max-age=31536000, immutable` |
| Bundle — fetch hangat (ke-2, curl) | 1.710 ms (rentang 1.526–2.554 ms), 998.839 B | 603 / 567 ms |
| Halaman login — sampai input username tampil (Playwright, dingin) | 3.281 ms (rentang 2.670–4.978 ms) | 1.810 / 1.637 ms |
| Halaman login — reload hangat | 711 ms (rentang 592–711 ms) | 716 / 615 ms |
| example.com — load lewat relay | 1.177 ms (rentang 576–1.177 ms) | 555 / 647 ms |
| Wikipedia — load artikel Jakarta | 5.762 ms (rentang 3.637–5.762 ms) | 2.255 / 1.811 ms |
| Wikipedia — klik link artikel → "Indonesia" | TIDAK PERNAH tampil (klik → `/web/localhost:3100/...` → 400; >30 dtk) | 1.892 / 1.648 ms sampai heading "Indonesia" tampil (full reload — benar untuk situs MPA seperti Wikipedia) |
| Klik link ditangani router — relatif (`/nilai`) | client-side, tanpa reload (marker hidup) | sama (tidak berubah) |
| Klik link ditangani router — absolut Pijar | FULL RELOAD dipaksa shim (marker hilang, URL pindah ke `/smaspergcikinijakarta/tugas`) | client-side, tanpa reload (router jalan, marker hidup) |

Catatan angka: fetch bundle "dingin" SESUDAH masih ~1,1 detik karena
upstream Pijar sendiri lambat dari sandbox ini (HTML login saja 0,8–1,2 dtk
di server). Yang hilang adalah pengulangan: dengan `immutable`, browser
tidak mengunduh ulang bundle sama sekali pada kunjungan berikut (fetch
hangat 567–603 ms itu pun masih didominasi latensi upstream untuk HTML;
bundle-nya sendiri 0 ms dari disk cache).

## Verdict hipotesis (diuji satu per satu, bukan asumsi)

1. **Handler klik shim capture + `location.assign` → full reload.**
   TERBUKTI untuk link absolut (mock SPA + shim asli). Untuk menu Pijar
   ("Nilai") TIDAK RELEVAN langsung: dari bundle `main.1.23.3.js` terbukti
   SPA memakai React Router (`basename` + `history.pushState`, rute
   `path:"/nilai"` dkk.) dan menu me-render link RELATIF — `relayUrl`
   mengembalikan null untuk itu, shim tidak ikut campur. Jadi "Nilai"
   lambat BUKAN karena shim; penyebab yang tersisa dan terukur adalah
   bundle 1 MB + tanpa cache pada tiap full load (mis. toggle mode desktop
   me-reload iframe, dan load pertama). Lihat "Batasan jujur".
2. **Proxy mem-buffer body tekstual + `Accept-Encoding: identity`.**
   TERBUKTI: bundle 998.839 B, 2,0–3,6 dtk per fetch, tanpa kompresi.
   Perbaikan: upstream kini diminta gzip (leg upstream ~264 KB, terbukti
   via `gzip -c` lokal), decode di proxy, dan `immutable` untuk aset
   berversi. Jebakan yang ditemukan saat implementasi: JANGAN gzip manual
   di route handler — Next.js 15 SELALU menghapus `Content-Encoding` dan
   `Content-Length` dari respons route handler (`FORBIDDEN_HEADERS` di
   `node_modules/next/dist/server/send-response.js`, terlepas dari
   `compress: true/false`). Percobaan pertama saya (gzip manual) terbukti
   mengirim byte gzip berlabel JS polos (`curl --compressed` tetap
   menerima data gzip) — itu akan merusak halaman, jadi dihapus sebelum
   pengukuran SESUDAH. Kompresi ke browser adalah tugas hosting edge:
   TERBUKTI live, `https://pijar-web-public.vercel.app/main.1.23.3.js`
   disajikan Vercel dengan `Content-Encoding: br`, 267.672 byte.
   Konsekuensi yang ikut ditangani: body non-tekstual yang upstream-nya
   kirim terkompresi kini di-dekompresi dulu sebelum diteruskan (kalau
   tidak, header encoding-nya ikut ter-strip dan byte-nya korup).
   Efek samping kecil: upstream TIDAK mengirim `ETag` untuk respons gzip
   (hanya untuk identity; terverifikasi langsung ke
   `siswa.pijarsekolah.id`) — tidak masalah karena `immutable` membuat
   revalidasi tidak diperlukan untuk aset berversi; `Last-Modified` tetap
   ada untuk revalidasi `If-Modified-Since` pada file lain.
3. **Tidak ada caching aset statis fingerprinted.** TERBUKTI (header
   `Cache-Control` kosong). Diperbaiki seperti di atas. Yang TIDAK
   di-cache lama: HTML, JSON/API, file tanpa versi di nama (`main.css`,
   `firebase.js`), respons apa pun dengan `Set-Cookie`, dan semua
   non-GET — sengaja, supaya tidak ada risiko data user/autentikasi
   basi. Respons 304/204 diteruskan apa adanya (ETag lolos) dan
   respons 206/Content-Range tidak pernah di-rewrite.
4. **Refetch data berlebihan saat navigasi.** TIDAK TERBUKTI ada jalur
   lain: stay-put shield sudah memblokir refetch on-focus React Query
   (suite stay 62/62 hijau sebelum dan sesudah). Navigasi SPA "Nilai"
   hanya memanggil API skor lewat proxy (JSON kecil, rewrite murah);
   tidak ada yang bisa dioptimasi di sini tanpa login.

## Yang diubah (isi patch)

- `lib/proxy.ts`
  - `Accept-Encoding: gzip` ke upstream (dulu `identity`); decode via
    sniffing magic byte gzip/zlib (`decodeUpstreamBytes` /
    `decodeUpstreamText`) — tahan terhadap fetch layer yang sudah/tidak
    men-dekompresi.
  - `Cache-Control: public, max-age=31536000, immutable` hanya untuk
    GET 200, tanpa `Set-Cookie`, `content-type` bukan HTML/JSON, nama
    file mengandung versi/hash (`main.1.23.3.js`, `app.ab12cd34.css`).
  - Non-tekstual terkompresi upstream di-dekompresi dulu (alasan
    `FORBIDDEN_HEADERS`, di atas); 304/204 diteruskan; 206/range
    tidak di-rewrite.
  - Penggabungan perbaikan SRI terbaru dari tree utama
    (`stripJSIntegrity` + call site-nya; fungsi itu sendiri sudah ada
    di tree utama, patch hanya membawa pemakaian di jalur baru —
    tepatnya 2 baris call site; fungsi tidak diduplikasi).
  - Komentar dokumen diperbarui.
- `lib/bridge-shim.ts`
  - `relayUrl`: URL yang sudah same-origin dikembalikan `null`
    (tidak di-relay ulang) — memperbaiki double-rewrite generik
    untuk klik DAN `fetch`/XHR.
  - Handler klik: capture (`true`) → bubble (`false`); lewati bila
    `e.defaultPrevented` (router sudah menangani); hanya klik kiri
    polos (lewati tombol lain + Ctrl/Meta/Shift/Alt agar perilaku
    new-tab native tetap jalan); `target=_blank` tetap diintersepsi
    (tetap di dalam app, seperti perilaku lama).
  - Batasan yang diketahui: router yang me-listen di `document`
    bubble phase DAN terdaftar setelah shim tetap bisa keduluan shim
    (urutan listener pada target yang sama). React Router (listen di
    container root, di bawah document) tidak kena — ini kasus Pijar.
- `scripts/measure-smooth.cjs` (baru): harness pengukuran A–D yang
  dipakai untuk tabel di atas (login, bundle curl, navigasi generik,
  klik router mock). Perhatian: ekstraksi shim di skrip ini harus
  MENGEVALUASI template literal (`eval` pada literal), bukan
  memotong teks mentahnya — teks mentah mengandung `\\.` yang ganda
  dan akan mematikan semua regex host Pijar di shim uji (kesalahan ini
  sempat membuat skenario D memberi hasil palsu "semua baik-baik saja"
  pada draf awal; sudah diperbaiki dan hasil D di atas memakai shim
  yang benar).

Tidak diubah: `research/`, kebijakan host (aset non-Pijar seperti
`oss-ap-southeast-5.aliyuncs.com` dan `apis.google.com` tetap di-load
langsung browser — di sandbox gagal `ERR_TUNNEL_CONNECTION_FAILED`, di
HP user asli jalan; mengubahnya jadi relay semua host adalah trade-off
bandwidth Vercel vs ketahanan dan di luar keluhan navigasi lambat, jadi
tidak dilakukan), `next.config.ts` (tetap default; `compress: false`
sempat dicoba dan dibatalkan — tidak berpengaruh pada
`FORBIDDEN_HEADERS`), tidak ada push.

## Regresi (suite yang sudah ada, lawan staging :3100)

- `scripts/test-stay-smooth-hide.cjs`: **62/62 ALL GREEN** (stay-put,
  smooth, hide-chrome, desktop UA, responsif). 72 console error
  `ERR_TUNNEL_CONNECTION_FAILED` adalah noise upstream yang sudah ada
  (aset non-Pijar di sandbox), bukan dari perubahan ini.
- `scripts/test-any-link.cjs` (versi terbaru dari tree utama):
  **24/24 ALL GREEN**. 2 page error `solveSimpleChallenge is not
  defined` muncul dan DITOLERANSI sesuai desain tes terbaru (error
  upstream halaman Google /sorry/).
- `npx tsc --noEmit`: bersih. `npm run build`: OK.

## Batasan jujur — baca sebelum klaim selesai

- **Timing klik menu "Nilai" pasca-login TIDAK DIUKUR.** Tidak ada
  kredensial yang dipakai dan tidak ada login yang di-submit dalam
  tugas ini. Yang terukur: load login lebih cepat (dingin 3,3 → 1,6–1,8
  dtk), bundle hangat praktis gratis (cache immutable), dan klik yang
  ditangani router tidak lagi dipaksa full reload. Apakah "Nilai"
  terasa instan setelah user login di live, HARUS diverifikasi user
  sendiri di live / lewat browser task parent — terutama karena
  navigasi "Nilai" juga menunggu API skor Pijar (latensi upstream,
  di luar kendali proxy ini).
- Angka sandbox ≠ angka HP user: egress sandbox lambat dan
  `ERR_TUNNEL_CONNECTION_FAILED` untuk aset non-Pijar hanya terjadi
  di sandbox. Di produksi, Vercel edge menambahkan kompresi Brotli
  (terverifikasi live 267 KB) sehingga load pertama live seharusnya
  lebih cepat dari angka staging di atas.
- Load pertama (dingin) masih didominasi latensi upstream Pijar
  (~0,8–1,2 dtk hanya untuk HTML login). Tidak ada yang bisa
  dilakukan proxy untuk itu tanpa caching HTML — dan HTML TIDAK
  boleh di-cache (data user/autentikasi).
- Wikipedia tetap full reload per klik — benar, karena Wikipedia
  adalah MPA (bukan SPA); yang diperbaiki adalah kliknya kini
  mendarat di URL yang benar dalam ~1,6–1,9 dtk, bukan 400.
