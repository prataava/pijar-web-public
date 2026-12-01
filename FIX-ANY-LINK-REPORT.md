# FIX — Link apa pun di tab baru + perbaikan total kelancaran navigasi

Tanggal: 1 Des 2026 (~18:00 WIB). Repo: `prataava/pijar-web-public`, branch `main`.
Live: https://pijar-web-public.vercel.app/

## Yang berubah

### 1. Link apa pun di tab baru (FITUR 1)
- Address bar + tab baru menerima URL apa pun (dengan/tanpa skema, mis.
  `wikipedia.org`, `https://example.com`) dan membukanya DI DALAM web,
  di frame yang sama. Kata biasa → pencarian Google (lewat relay juga).
- Proxy digeneralisasi: route baru `/web/<host>/[...path]`
  (`app/web/[...parts]/route.ts`) + `proxyToGenericHost` di `lib/proxy.ts` —
  strip X-Frame-Options/CSP, tulis ulang URL absolut ke bentuk relay,
  inject shim (mode generik di `lib/bridge-shim.ts`). Pemetaan host Pijar
  yang sudah ada tetap diutamakan dan tidak rusak.
- `app/page.tsx`: model tab dua jenis (`pijar` | `web`), `resolveAddress`,
  placeholder "Cari atau ketik alamat web", tab baru langsung fokus ke
  address bar (sinkron di handler klik — supaya keyboard iPhone muncul),
  menu titik tiga tertutup setelah toggle "Situs desktop".
- `middleware.ts`: `/web` dikecualikan dari rewrite path virtual Pijar.
- Pengaman: hanya http/https; tolak localhost, `*.localhost`/`*.local`/
  `*.internal`, IP privat/loopback/link-local (termasuk 169.254.169.254),
  self-loop; redirect upstream divalidasi ulang per hop; respons dibatasi
  10 MB (413 bila lebih). **Catatan risiko: situs ini publik — siapa pun
  yang punya link bisa memakai relay ini, kuota/bandwidth Vercel bisa
  terpakai pihak lain. Jangan klaim aman sepenuhnya.**

### 2. Perbaikan total kelancaran navigasi (keluhan user: "Nilai" lambat)
Tiga akar masalah, semuanya terbukti dengan pengukuran (bukan asumsi):
1. **Handler klik shim capture-phase memaksa full reload iframe** pada tiap
   klik link — diperbaiki: pindah ke bubble phase + lewati bila
   `defaultPrevented` (router sudah menangani), hanya klik kiri polos.
   Catatan jujur: menu Pijar ("Nilai") memakai link *relatif* + React
   Router, jadi shim lama tidak pernah mengganggu "Nilai" secara langsung;
   penyebab "Nilai" lambat yang terukur adalah poin 3.
2. **Double-rewrite di mode generik (bug parah):** klik link di situs
   generik me-relay ulang URL yang sudah same-origin →
   `/web/localhost:3100/web/...` → HTTP 400, halaman tidak pernah tampil
   (Wikipedia >30 dtk tidak selesai). Diperbaiki: URL same-origin dilewati
   apa adanya (juga memperbaiki `fetch`/XHR relatif).
3. **Bundle ~1 MB tanpa kompresi/cache:** `main.1.23.3.js` 998.839 B,
   2,0–3,6 dtk per fetch, tanpa `Cache-Control`. Diperbaiki: aset
   fingerprinted → `Cache-Control: public, max-age=31536000, immutable`;
   proxy minta gzip ke upstream + decode sebelum rewrite (leg upstream
   ~264 KB). Jebakan: gzip manual di route handler TIDAK BISA — Next.js 15
   selalu menghapus `Content-Encoding`/`Content-Length` (FORBIDDEN_HEADERS);
   kompresi ke browser adalah tugas edge — terverifikasi live Vercel
   menyajikan bundle dengan `Content-Encoding: br`, 267.672 B.
   Non-tekstual yang upstream-nya kirim terkompresi kini di-dekompresi dulu
   sebelum diteruskan (alasan yang sama). Respons 206/Content-Range tidak
   pernah di-rewrite; 304/204 diteruskan dengan header (ETag terjaga).
   HTML/JSON/API/data user/autentikasi TIDAK PERNAH di-cache panjang.

### 3. Perbaikan SRI (ditemukan saat verifikasi)
Proxy me-rewrite isi file JS sehingga hash SRI jadi basi dan browser
menolak script (terbukti: reCAPTCHA Google terblokir,
`solveSimpleChallenge is not defined`).
- `stripIntegrityAttrs`: hapus atribut `integrity=` dari HTML yang di-proxy.
- `stripJSIntegrity`: netralkan assignment `.integrity=` bernilai hash SRI
  di dalam JS yang di-proxy (`po.integrity='sha384-…'` di enterprise.js →
  `po.__proxySRI=''`), plus `setAttribute("integrity", …)` dan key object
  literal. Diterapkan untuk HTML + JavaScript saja — TIDAK untuk JSON
  (supaya data tidak rusak).

### 4. Minor lain
- Selisih rounding 1 px tinggi iframe saat Chrome UI di-hide
  (`border-bottom-width: 0` di `.chrome-hidden .toolbar`) — terverifikasi
  selisih tepat 0 di 1280×720.
- iOS Safari auto-zoom: `.addr-input` 16px di ≤480px (desktop tidak berubah).
- Fokus tab baru sinkron di handler klik (P2 dari verifikasi minor).
- `research/` TIDAK disentuh (keputusan file `research/main.1.23.3.js`
  masih menunggu user).

## Pengukuran SEBELUM → SESUDAH (Playwright, `scripts/measure-smooth.cjs`)

| Skenario | Sebelum | Sesudah |
|---|---|---|
| Bundle dingin (`main.1.23.3.js`) | 2.029 ms (rentang 2.029–3.620) | 1.058 ms |
| Bundle hangat | 1.710 ms (1.526–2.554) | 560 ms (+ `immutable`) |
| Login dingin → input username tampil | 3.281 ms (2.670–4.978) | 1.679 ms |
| Login warm reload → input username | — | 549 ms |
| Wikipedia klik → artikel "Indonesia" | tidak pernah tampil (400) | 1.815 ms |
| Klik link router absolut | full reload dipaksa | client-side, tanpa reload (marker hidup) |
| example.com load di dalam web | — | 640 ms |

## Gate (tree gabungan, sebelum push)

- `npx tsc --noEmit`: 0 error. `npm run build`: OK.
- `scripts/test-any-link.cjs`: **24/24 ALL GREEN** (example.com, wikipedia.org,
  Google search, kembali ke login Pijar, toggle desktop menutup menu,
  hide-chrome 1280×720 pas, localhost/127.0.0.1/10.0.0.1 → 400,
  0 page error, 0 console error dari kode kita).
- `scripts/test-stay-smooth-hide.cjs` (regresi): **62/62 ALL GREEN**.
- `scripts/measure-smooth.cjs`: angka di atas, di tree gabungan.
- Verifikasi independen agen paralel: any-link staging (npm ci + build +
  22/24 — 2 gagal itulah yang memicu perbaikan SRI level JS di atas),
  minor 48/48 di staging, smoothness dengan patch terpisah.
- Kerja paralel: 3 agen (verifikasi, smoothness, minor+responsif) —
  patch digabung oleh koordinator, gate diulang di tree gabungan.

## Push

- Batch 1 — `f24e8678cb5ce9323ad6d7b5b7ec1953c7825a64`: kode inti
  (`lib/proxy.ts`, `lib/bridge-shim.ts`, `app/page.tsx`, `app/globals.css`,
  `middleware.ts`, `app/web/[...parts]/route.ts`).
- Batch 2 — `7fd61281e57df714264ce018896a6c0a5a65d0d9`: harness + laporan
  (`scripts/test-any-link.cjs`, `scripts/measure-smooth.cjs`,
  `VERIFY-ANYLINK-REPORT.md`, `VERIFY-SMOOTH-REPORT.md`,
  `VERIFY-MINORS-REPORT.md`).
- Batch 3 — laporan ini (`FIX-ANY-LINK-REPORT.md`).
- Remote terverifikasi: `list_commits` menunjukkan kedua commit di atas
  `20a3c36`; hash-diff 8/8 file byte-identik dengan remote.

## Verifikasi live (https://pijar-web-public.vercel.app/, setelah deploy)

- `/` → 200, placeholder "Cari atau ketik alamat web" ada.
- `/web/example.com/` → 200, teks example.com ada, tanpa X-Frame-Options.
- `/web/wikipedia.org/` → 200, "Wikipedia" ada.
- `/pijar/portal/smaspergcikinijakarta/login` → 200, mereferensikan bundle.
- `/web/localhost/` dan `/web/127.0.0.1/` → 400 (setelah redirect 308
  normalisasi trailing slash).
- `main.1.23.3.js` live → 200, `Content-Encoding: br`,
  `Cache-Control: public, max-age=31536000, immutable`.
- Verifikasi visual live-browser (klik menu "Nilai" pasca-login dsb.) adalah
  tugas parent — subagent tidak bisa memakai browser.

## Batasan jujur

- **Timing klik menu "Nilai" pasca-login TIDAK DIUKUR** — tanpa kredensial,
  tanpa login disubmit. Yang terukur: login lebih cepat, bundle hangat
  praktis gratis, klik router tidak lagi dipaksa reload. Apakah "Nilai"
  terasa instan setelah user login di live harus diverifikasi user sendiri /
  lewat browser task, karena navigasi "Nilai" juga menunggu API skor Pijar
  (latensi upstream di luar kendali proxy). Load pertama masih didominasi
  latensi upstream Pijar (~0,8–1,2 dtk hanya untuk HTML login); HTML tidak
  boleh di-cache.
- Google Search lewat relay: Google mem-bot-check IP datacenter — kadang
  mengembalikan halaman `/sorry/` + reCAPTCHA (di HP user dengan IP
  residensial biasanya hasil normal). Di halaman `/sorry/` itu masih ada
  error `solveSimpleChallenge is not defined` (2x saat tes, tercatat
  eksplisit sebagai pengecualian upstream): fungsi itu tidak didefinisikan
  di script halaman mana pun maupun di `recaptcha__en.js` (0 kemunculan di
  file aslinya); halaman tetap tampil dan form captcha ada. Bukan bug
  aplikasi.
- Situs JS berat mungkin tidak tampil sempurna lewat proxy; sesi login
  situs pihak ketiga mungkin tidak bertahan penuh (cookie di-rewrite ke
  origin relay; situs yang mengunci cookie ke domain aslinya bisa gagal).
- Login akun Pijar asli tetap belum diuji (user yang mengetes).
- Error `ERR_TUNNEL_CONNECTION_FAILED` di console sandbox (50–70x per run)
  adalah aset Pijar non-Pijar (CDN Alibaba OSS + `apis.google.com`) yang
  di-load langsung browser dan diblokir egress VM ini — di HP user jalan;
  bukan regresi.
- Alert secret-scanning GitHub (kunci API Google di
  `research/main.1.23.3.js`) masih TERBUKA dan menunggu keputusan user —
  `research/` tidak disentuh.
