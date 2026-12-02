# FIX-HISTORY-BACK — history.back()/forward() di dalam iframe

**Tanggal:** 1 Des 2026, ~23:16–00:40 WIB.
**Tree:** `~/workspace/pijar-web-public`, HEAD main 3227b7a3 + opsi (c)/R1/R3/R4 +
allowFullScreen + nav-guard (belum di-push; manifest BLOCKED menunggu keputusan v3).
**Status: SELESAI, terverifikasi 15/15 di staging lokal. TIDAK di-push.**

## Ringkasan

`history.back()` di dalam iframe rusak lewat **tiga akar masalah yang berbeda**,
semuanya direproduksi dan dibuktikan dengan Playwright + log network sebelum
diperbaiki:

1. **Shim membajak traversal** (`lib/bridge-shim.ts`): Navigation API
   `"navigate"` listener me-rewrite destinasi traversal back/forward ke URL
   hibrida `/web/en.wikipedia.org/smaspergcikinijakarta/login` — persis URL
   yang dilaporkan baseline.
2. **Parent me-re-navigasi iframe di setiap sinkronisasi tab**
   (`app/page.tsx`): `src` iframe dihitung ulang dari `tab.path` di setiap
   render, sehingga tiap navigasi in-iframe diikuti reload duplikat +
   entri history duplikat — satu `back()` mendarat di halaman yang sama,
   dan `forward()` mati karena entrinya terpotong.
3. **Shim memblokir listener `popstate`** (`lib/bridge-shim.ts`): router
   client-side SPA Pijar tidak pernah mendengar back/forward — URL berubah
   tapi halaman tetap me-render rute lama (portal: Lupa Password → back →
   URL `/login` tapi form reset tetap tampil).

## Diagnosis + bukti

### Metode

Playwright headless Chromium, production build (`npm run build` + `next start`)
di `http://localhost:3222` (port staging lama 3210/3211 tidak disentuh),
viewport 1280×720. Probe diagnostik di `/tmp/probe-back-diag.cjs`,
`/tmp/probe-back-v4.cjs`, `/tmp/probe-back-v5.cjs`, `/tmp/probe-back-v6.cjs`
(log lengkap: `/tmp/probe-back-diag*.log`, `/tmp/probe-back-v4*.log`,
`/tmp/probe-back-v6-run2.log`). Salinan pristine HEAD dipakai sebagai kontrol
di `http://localhost:3223` (hanya dibaca/dijalankan, tidak diubah).

### Bukti 1 — shim membajak traversal (URL hibrida)

Reproduksi deterministik (probe v6, pristine maupun tree saat ini):

- `history.back()` ke-2 (target = entri login) mengeluarkan request yang
  **benar** dulu: `REQ-DOC /smaspergcikinijakarta/login`.
- Dalam detik yang sama, request **hibrida** menyusul:
  `REQ-DOC /web/en.wikipedia.org/smaspergcikinijakarta/login`, lalu parent
  me-re-set `.../login?__pijar_desktop=1`.
- Keadaan akhir: `href=http://localhost:3223/web/en.wikipedia.org/smaspergcikinijakarta/login`,
  `heading=(no-heading)`, macet tanpa konten. Persis laporan baseline
  (`history.length` 4→6 di run baseline; di run ini 4, tergantung duplikat).
- Spy Navigation API membuktikan event-nya: `navigate:traverse`,
  `dest=http://localhost:3223/web/en.wikipedia.org/wiki/Jakarta`,
  `cancelable:false` (traversal tercatat di dokumen lama). Dan untuk klik
  link: `navigate:push`, `cancelable:true` — spy-nya valid.
- Penyebab di kode: listener `window.navigation.addEventListener("navigate")`
  memanggil `relayLocation(dest)` untuk SEMUA navigasi. Untuk destinasi
  same-origin `/smaspergcikinijakarta/login`, `relayUrl()` mengembalikan
  `null` lalu `prefixRootRelative()` menempelkan relay base halaman saat
  ini (`/web/en.wikipedia.org`) → hibrida. `e.preventDefault()` tidak
  berpengaruh (event traverse tidak cancelable), tapi
  `window.location.assign(mapped)` tetap jalan dan membajak traversal yang
  sedang berlangsung. Destinasi traversal ke `/web/...` lolos tanpa
  perubahan (sudah berawalan `/web/`), sehingga hanya traversal yang
  keluar dari relay saat ini — persis back() ke entri login, halaman
  pertama setiap tab — yang terkorupsi.

### Bukti 2 — parent me-re-navigasi iframe (entri duplikat, forward mati)

Log network (semua run, pristine + tree saat ini) menunjukkan pola yang sama
di setiap navigasi in-iframe:

- Klik link Indonesia: `REQ-DOC /web/en.wikipedia.org/wiki/Indonesia`
  (klik), lalu ~1–3 dtk kemudian
  `REQ-DOC /web/en.wikipedia.org/wiki/Indonesia?__pijar_desktop=1`
  (parent me-re-set `src`).
- `back()` yang mendarat di Jakarta diikuti
  `REQ-DOC /web/en.wikipedia.org/wiki/Jakarta?__pijar_desktop=1`.
- Akibat: `history.length` tumbuh 4→5 sebelum `back()` dipanggil, sehingga
  `back()` mendarat di entri duplikat Indonesia (halaman yang sama,
  tidak terlihat bergerak — run pristine: `back()` no-op total 15 dtk,
  `histLen=5`, tidak ada request Jakarta sama sekali). Setelah traversal
  `back()` commit, re-set parent mendorong entri baru yang **memotong
  entri forward** — `history.forward()` lalu no-op selama 8 dtk (run 3222
  pertama, terverifikasi). Mekanisme: `iframeSrc(tab)` selalu menempelkan
  `?__pijar_desktop=1`, sementara dokumen yang dimuat tidak punya param
  itu (shim men-strip-nya), jadi tiap sinkronisasi `tab.path` mengubah
  string `src` dan React me-navigasi ulang iframe. Sisi proxy dan shim
  `prefixRootRelative` **bukan** penyebab: tidak ada request hibrida dari
  proxy (semua redirect Wikipedia di-rewrite dengan benar) dan tidak ada
  `pushState`/`replaceState` dari halaman Wikipedia yang memanggil path
  Pijar (spy `__navSpy` kosong).

### Bukti 3 — shim memblokir `popstate` (router portal membeku)

- Full-run: klik "Lupa Password?" (router SPA, tanpa document request) →
  `back()` → `href=/smaspergcikinijakarta/login` tapi diagnostik dokumen
  menunjukkan `readyState=complete`, `title="Lupa Password - Pijar Sekolah"`,
  body masih form reset password, 30 dtk tanpa `LOGIN-FORM`.
- Bundle portal (`research/main.1.23.3.js`, hanya dibaca) mengandung router
  `history` yang mendaftarkan listener `"popstate"` + `"hashchange"` dan
  membaca `history.state`. Shim memblokir registrasi `popstate` untuk
  window/document (`__blockedListener`), jadi router tidak pernah mendengar
  back/forward. Di run terisolasi V5d sempat lolos karena klik Lupa terjadi
  saat SPA belum boot (navigasi full-document, bukan router pushState) —
  menjelaskan mengapa cacat ini intermiten.

## Perubahan

### 1. `lib/bridge-shim.ts` — traversal tidak pernah di-rewrite

- `:1436` — di dalam listener `navigation.addEventListener("navigate")`:
  `if(e.navigationType === "traverse") return;` sebelum pemetaan apa pun.
  Navigasi programatik (`push`/`replace`: assign/replace/href=/klik) tetap
  dipetakan ke relay seperti sebelumnya. Komentar penjelas di `:1425-1435`
  + header §9 (`:160-168`) dan §6b (`:1353-1361`).
- `:556` — di `__blockedListener`: `if(type === "popstate") return true;`
  menjadi `if(type === "popstate" && isExamPage()) return true;`.
  Blokir `popstate` kini **hanya di halaman ujian** (relay
  `/pijar-api/exam` + `EXAM_HOSTS`, pola yang sama dengan hold
  `requestFullscreen` opsi (c)). Portal dan semua halaman generik lain
  mendapatkan kembali `popstate` sehingga router SPA bekerja. Pertahanan
  Back-button trap tetap utuh tepat di tempat ia dibutuhkan. Komentar
  diperbarui di `:68-72`, `:506-511`, `:1358-1360`.

### 2. `app/page.tsx` — `src` iframe dipisah dari `tab.path`

- `:34` — `Tab` mendapat field `src: string` (URL yang terakhir diminta
  parent), dengan komentar akar masalah.
- `:74` (`newTab`), `:716` (`navigateActive`), `:769` (`reloadActive`),
  `:1085` (toggle mode desktop), `:499` (restore session) — satu-satunya
  tempat `src` ditulis. `iframeSrc()` kini menerima `Target`
  (`{kind, host, path}`), bukan `Tab`.
- `:984` — render memakai `src={tab.src}`, bukan lagi
  `src={iframeSrc(tab, desktopMode)}`.
- Sinkronisasi dari iframe (poll 300 ms, `onLoad`, `postMessage`
  `pijar-nav`) hanya mengubah `kind/host/path` (pill + judul) — tidak
  pernah menyentuh `src`, jadi laporan basi/transien paling buruk hanya
  mengacaukan pill sesaat dan tidak bisa lagi membatalkan navigasi atau
  membuat entri duplikat. Komentar known-issue diperbarui di `:632-642`.
- Perilaku yang dipertahankan: `navigateActive` (address bar/Home) tetap
  menulis `src` + guard pending-nav; `reloadActive` membaca halaman yang
  SEDANG tampil dari `contentWindow` (bukan `src` basi) sebelum menaikkan
  `reloadKey`; toggle mode desktop menulis ulang `src` semua tab dari
  path tersinkron + param baru; restore session menghitung ulang `src`
  dari path tersimpan (tidak dipercaya dari storage).
- Tidak ada perubahan di `lib/proxy.ts`, `middleware.ts`, atau `research/`.

### 3. `lib/bridge-shim.min.ts` — regenerasi

- `node scripts/minify-shim.cjs` → 66.139 → 22.969 chars, marker 27/27 OK.
- **HASH SHIM BERUBAH: `5d1668e239ce` → `fea6c762c6d0`.**
  Hash lama masih tercantum di dokumen checklist/runbook
  (`VERIFY-LIVE-OPTION-C-CHECKLIST.md`, `VERIFY-FROM-ZERO-RUNBOOK.md`,
  `VERIFY-FROM-ZERO-REPORT.md`, `VERIFY-FROM-ZERO-REPORT-2.md`,
  `PUSH-MANIFEST-OPTION-C-DRAFT.md`, `SCAN-ASESMEN-KETAT-V4.md`,
  `STRICT-GAP-AUDIT.md`, `FIX-NAV-GUARD-WORKER.md`) — dokumen-dokumen
  itu TIDAK diubah di sini (manifest push sedang BLOCKED menunggu
  keputusan v3; mengedit hash di dalamnya akan merusak catatan
  verifikasi opsi (c)). **Referensi hash di dokumen-dokumen tersebut
  harus diperbarui ke `fea6c762c6d0` saat push disiapkan**, dan gate
  yang memverifikasi hash (`/shim.js?v=<hash>` + header `x-shim-hash`)
  harus dijalankan ulang terhadap hash baru.
- `npx tsc --noEmit` bersih.

## Verifikasi (staging lokal, port 3222, build baru)

Server: `next start -p 3222` (PID wrapper 41472, child 41493), shim
ter-serve terverifikasi `x-shim-hash: fea6c762c6d0` + mengandung `traverse`.
Probe: `/tmp/probe-back-verify.cjs` (Jakarta → Indonesia → back/forward →
back ×2 ke login → forward ×2 → portal Home/`/nilai`/Lupa Password/back).

**15/15 PASS** (run terakhir; V5d sempat FAIL 2× sebelum perbaikan #3,
lalu PASS setelahnya):

| Check | Hasil |
|---|---|
| Login tampil | PASS |
| Jakarta via address bar (`histLen=3`) | PASS |
| Indonesia via klik link (`histLen=4`) | PASS |
| V0 — tanpa re-navigasi parent setelah klik (0 request `Indonesia?param`) | PASS |
| V1 — `back()` → Jakarta tampil (~0,8–1,0 dtk) | PASS |
| V0b — tanpa re-navigasi parent setelah `back()` (0 request `Jakarta?param`) | PASS |
| V2 — `forward()` → Indonesia tampil (~1,2–1,8 dtk) | PASS |
| V3a — `back()` → Jakarta lagi | PASS |
| V3b — `back()` → Login Pijar tampil, **tanpa URL hibrida** | PASS |
| V4a — `forward()` → Jakarta tampil | PASS |
| V4b — `forward()` → Indonesia tampil | PASS |
| V5a — Home → login | PASS |
| V5b — `/nilai` via address bar → login (redirect, tanpa hibrida) | PASS |
| V5c — halaman Lupa Password tampil | PASS |
| V5d — `back()` portal → form login tampil | PASS |

Catatan V5d: sebelum perbaikan #3, check ini FAIL 2/2 di full-run (URL
sudah `/login` tapi form tidak muncul 30 dtk — router membeku), sementara
lolos di run terisolasi (navigasi full-document). Setelah perbaikan #3:
PASS (router me-render ulang).

### Regresi

- `scripts/test-any-link.cjs --base=http://localhost:3222`:
  **24/24 ALL GREEN**.
- `scripts/test-stay-smooth-hide.cjs --base=http://localhost:3222`:
  **62/62 ALL GREEN**.
- `scripts/test-desktop-scale.cjs --base=http://localhost:3222`:
  **50 PASS, 0 FAIL** (toggle mode desktop + scale, jalur `src` baru).
- `scripts/test-fake-all-detect.cjs`: **FATAL di section A1 pada build
  baru DAN pada kontrol pristine** (server 3223): situs ketat tidak
  kunjung load (`address-bar attempt 1 did not land`), upstream langsung
  200 tapi fetch via relay menggantung >30 dtk malam ini. **Bukan
  regresi**: gagal identik di kedua build, sebelum satu pun perilaku
  anti-detect tersentuh (halaman tidak pernah load). Perubahan di sini
  tidak mengubah perilaku halaman ujian — blokir `popstate` tetap aktif
  di sana (`isExamPage()`), dan skip-traversal adalah no-op untuk URL
  relay ujian. Perlu diuji ulang saat fetch relay ke situs ketat normal
  kembali.
- Noise `ERR_TUNNEL_CONNECTION_FAILED` di console (puluhan, di semua
  suite) adalah flakiness egress proxy upstream yang sudah dikenal,
  ditoleransi oleh suite itu sendiri.

## Yang TIDAK dilakukan

- Tidak push (sesuai tugas). Tree berisi perubahan yang belum di-push.
- Tidak menyentuh `research/` maupun keputusan alert secret-scanning.
- Server staging lama di 3210/3211 tidak disentuh (tidak pernah
  dimatikan; server verifikasi berjalan di 3222).

## Sisa / rekomendasi

1. Perbarui referensi hash shim `5d1668e239ce` → `fea6c762c6d0` di
   checklist/runbook saat push disiapkan (lihat §3 di atas).
2. Uji ulang `test-fake-all-detect` saat relay ke situs ketat normal —
   FATAL A1 saat ini bersifat upstream, tapi suite itu adalah penjaga
   perilaku anti-detect dan harus hijau sebelum push.
3. Sisa batas yang diketahui (bukan regresi): `location.assign()` dengan
   path root-relative portal (mis. `/smaspergcikinijakarta/login`) dari
   dalam halaman generik masih akan di-prefix oleh shim menjadi hibrida
   — tidak ada kode halaman yang melakukan itu (satu-satunya pemicu yang
   teramati adalah traversal, kini diperbaiki). Bila suatu hari muncul,
   perbaikannya adalah pengecualian path portal di `prefixRootRelative`.
