# FIX-PROXY-AUDIT — Laporan kerja agen perbaikan proxy

- **Tanggal:** 1 Des 2026, ~19:30–20:20 WIB
- **Tugas:** Perbaiki temuan `AUDIT-TOTAL.md` (P0-1, P1-1, P1-2, P1-3, P1-9, P1-13)
  + 3 perbaikan performa `PERF-BASELINE.md` (R1, R4, R6) — semuanya di `lib/proxy.ts`
  (+ R6 butuh satu baris `next.config.ts`, lihat bawah).
- **File yang diubah (hanya ini):**
  - `lib/proxy.ts` — 845 → 1.159 baris (semua perbaikan di bawah)
  - `next.config.ts` — + `skipTrailingSlashRedirect: true` (R6; 308 berasal dari
    router Next.js, bukan dari `lib/proxy.ts`, jadi tidak bisa diperbaiki dari proxy)
  - `scripts/test-proxy-audit.cjs` — BARU (suite uji untuk semua perbaikan ini)
  - Laporan ini.
- **Tidak disentuh:** `lib/bridge-shim.ts`, `app/page.tsx`, `research/`, semua test
  yang sudah ada, tidak ada push. Tidak ada pembelian/kredensial.

## Ringkasan hasil

| Temuan | Perbaikan | Status |
|---|---|---|
| P0-1 cookie Pijar bocor ke host arbitrer | Strip `Cookie` + `Authorization` di jalur generik; `Set-Cookie` generik di-scope `Path=/web/<host>`; jalur Pijar tidak berubah | ✅ unit + live sebagian (lihat batasan) |
| P1-1 SSRF guard bypass (bentuk IP) | `numericIPv4Octets`: normalisasi desimal/oktal/hex/pendek/integer-tunggal sebelum cek | ✅ 22 bentuk → 400 (unit + live) |
| P1-2 redirect Pijar tanpa validasi | `redirect: "manual"` + validasi tiap hop ke `*.pijarsekolah.id`, redirect dikembalikan ke browser | ✅ unit (stubbed fetch); live: tidak ada redirect upstream yang terpicu |
| P1-3 komposisi rewrite siswa → 404 | Urutan dibalik: `rewriteRootRelativeUrls` dulu, baru `rewriteTextUrls` | ✅ unit + live (bundle exam 200) |
| P1-9 proxy Pijar tanpa batas ukuran | Cap 10 MB (sama dengan generik): `Content-Length` + `readCapped` + stream wrapper | ✅ unit (413); live: tidak ada resource Pijar >10 MB untuk dipicu |
| P1-13 meta CSP tidak di-strip | `stripMetaCSP` di HTML Pijar + generik, sebelum inject shim | ✅ unit (stubbed fetch) |
| R1 aset tak-berversi diunduh ulang | Short-cache 1 jam + SWR untuk `main.css`, `1916.css`, `firebase.js`, font — Pijar saja, bukan `immutable` | ✅ unit + live (header terverifikasi) |
| R4 `/s.js` 404 + shim 34 KB tiap load | Short-circuit 404 kosong tanpa fetch upstream (portal saja) | ✅ unit + live (0 byte, 0 fetch di log) |
| R6 redirect 308 trailing-slash `/web/*` | `skipTrailingSlashRedirect: true` di `next.config.ts` | ✅ live staging (`/web/example.com/` → 200) |

## Detail per temuan

### P0-1 — Cookie sesi Pijar bocor ke host arbitrer (PALING SERIUS)
- **Akar:** `proxyToGenericHost` meneruskan semua header kecuali `HOP_HEADERS`;
  `Cookie` tidak ada di daftar itu. Cookie `ps_rf`/`ps_exprf` ber-`Path=/` di origin
  aplikasi ikut terkirim pada setiap `/web/<host>/…` dan diteruskan mentah ke situs
  mana pun. Arah sebaliknya: `Set-Cookie` situs generik hanya dihapus `Domain`-nya,
  sehingga bisa mendarat di origin aplikasi dan menimpa cookie Pijar.
- **Perbaikan (`lib/proxy.ts`):**
  - `GENERIC_STRIP_HEADERS` (:150) = `HOP_HEADERS` + `cookie` + `authorization`;
    dipakai di `proxyToGenericHost` (:723-727) sebagai pengganti `HOP_HEADERS`.
  - `rewriteSetCookie(value, pathOverride?)` (:320): dengan `pathOverride`,
    `Path` upstream diganti `Path=/web/<host>` — cookie situs generik tetap
    berfungsi di dalam relay host itu, tapi tidak pernah terkirim ke `/pijar/*`
    dan tidak bisa menimpa cookie Pijar (`Path=/`). Dipakai di jalur generik
    (:~800); jalur Pijar memanggil tanpa override, perilaku cookie Pijar
    tidak berubah.
- **Bukti:** unit test (stubbed fetch) — header `Cookie`/`Authorization` tidak
  ada pada request ke upstream generik; `Set-Cookie: ps_rf=EVIL; Path=/;
  Domain=example.com` keluar sebagai `ps_rf=EVIL; Path=/web/example.com;
  SameSite=Lax`; jalur Pijar tetap meneruskan `Cookie`. Live run 1:
  `GET /web/httpbin.org/cookies/set?probe=1` → `Set-Cookie: ...;
  Path=/web/httpbin.org` (302). Lihat "Batasan jujur" untuk bukti echo live.

### P1-1 — SSRF guard bypass via bentuk IP non-desimal
- **Akar:** `isAllowedGenericHost` hanya kenal IPv4 desimal 4-oktet; `0177.0.0.1`
  (oktal), `127.1`, `2130706433`, `0x7f000001` lolos lalu resolve ke 127.0.0.1.
- **Perbaikan:** `numericIPv4Octets()` (:501) — bila SEMUA label host berupa
  digit desimal atau `0x`-hex, host itu diperlakukan sebagai IP numerik dan
  di-parse dengan semantik `inet_aton` (oktal bila awalan `0`, hex bila `0x`,
  bentuk pendek 1–3 bagian, integer 32-bit tunggal). Hasilnya dicek terhadap
  daftar privat/loopback/reserved/link-local/CGNAT/dokumentasi; nama yang
  *kelihatan* numerik tapi tidak valid (mis. `08.0.0.1`, `1.2.3.4.5`) ditolak
  langsung. Nama DNS biasa tidak tersentuh. Tambahan: `localhost.localdomain`
  dan `ip6-localhost` ikut ditolak.
- **Bukti:** unit 22 bentuk → ditolak, 6 host publik → diizinkan. Live
  (staging, tanpa trailing slash — lihat catatan): 16 bentuk → 400, termasuk
  `0177.0.0.1`, `127.1`, `2130706433`, `0x7f000001`, `0x7f.0.0.1`, `08.0.0.1`,
  `1.2.3.4.5`, `3232235521` (=192.168.0.1), `100.64.0.1`; kontrol `8.8.8.8` →
  302 (redirect upstream yang sah), `1.1.1.1` → 301, `example.com` → 200.
  Catatan: dengan trailing slash (`/web/0177.0.0.1/`) Next.js menjawab 308
  dulu sebelum route handler berjalan — browser lalu mengikuti ke bentuk
  tanpa slash dan mendapat 400. Setelah R6, 308 itu hilang.

### P1-2 — Proxy Pijar `redirect: "follow"` tanpa validasi hop
- **Perbaikan:** `redirect: "manual"` (:947-956) + blok penanganan 3xx (:1032):
  `Location` yang targetnya `*.pijarsekolah.id` (cek via `isPijarHost()`,
  dipakai juga oleh `rewriteLocation`) dikembalikan ke browser dengan
  `Location` sudah ditulis-ulang ke relay; target di luar Pijar / tidak
  bisa di-parse / bukan http(s) → 502 JSON. Redirect tidak pernah diikuti
  server-side lagi, jadi tidak ada lagi kemungkinan cookie ikut ke host
  redirect (pertanyaan terbuka di audit terjawab: tidak ada follow, tidak
  ada penerusan).
- **Bukti:** unit (stubbed fetch) — 302 siswa→siswa dikembalikan 302 dengan
  `Location: /smaspergcikinijakarta/login`; 302 ke `exam.pijarsekolah.id`
  → `/pijar-api/exam/cbt/x`; 302 ke `evil.example.com` → 502 tanpa header
  `Location`; 302 relatif → tetap di relay. Live: tidak ditemukan URL Pijar
  yang me-redirect (portal root, `/smaspergcikinijakarta`,
  `/pijar-api/exam`, `/pijar-api/exam/cbt` semua 200) — jalur ini
  terverifikasi di level unit saja (lihat batasan).

### P1-3 — Komposisi rewrite salah (siswa absolut → 404 di exam)
- **Akar:** `rewriteTextUrls` mengubah `https://siswa.pijarsekolah.id/foo`
  menjadi `/foo`, lalu `rewriteRootRelativeUrls` mem-prefix `/foo` menjadi
  `/pijar-api/exam/foo` di halaman exam → 404.
- **Perbaikan:** urutan dibalik di `proxyToUpstream` — root-relative dulu
  (saat URL absolut masih absolut), baru `rewriteTextUrls` (hasilnya `/foo`
  adalah path portal yang benar dan tidak di-prefix ulang, karena tidak ada
  langkah prefix setelahnya). Komentar `ORDER MATTERS` di kode.
- **Bukti:** unit — HTML exam berisi link absolut siswa + aset root-relative:
  keluar sebagai `href="/smaspergcikinijakarta/login"` (bukan
  `/pijar-api/exam/...`), `src="/pijar-api/exam/main.2.13.0.abc.js"`,
  `href="/pijar-api/exam/cbt/x"`. Live — bundle exam
  `/pijar-api/exam/main.2.13.0.9894093c2645168efed8.js` → 200 (1.014.821 B);
  shell exam tidak mengandung `/pijar-api/exam/smaspergcikinijakarta`.
  (3 kemunculan string `siswa.pijarsekolah.id` di shell adalah isi shim
  sendiri — peta `RELAYS` + `SCHOOL_CANONICAL` — bukan URL yang lolos rewrite.)

### P1-9 — Proxy Pijar tanpa batas ukuran respons
- **Perbaikan:** `MAX_PIJAR_BYTES = 10 MB` (:486), sama dengan generik.
  `Content-Length > 10 MB` → 413 langsung; body tekstual/terkompresi dibaca
  via `readCapped`; body non-tekstual tanpa `Content-Length` di-stream
  lewat wrapper `capReadableStream()` (:656) yang menggagalkan stream
  begitu melewati batas; bila `Content-Length` ada dan ≤ batas, stream
  langsung seperti sebelumnya. Error memakai format JSON Pijar
  (`pijarBlocked()`, :643).
- **Bukti:** unit — `Content-Length` 11 MB → 413; body 11 MB tanpa
  `Content-Length` → 413. Live: tidak ada resource Pijar >10 MB yang bisa
  dipakai sebagai pemicu (bundle terbesar ~1 MB) — penegakan live tidak
  terpicu, hanya jalurnya yang sama dengan yang teruji di unit.

### P1-13 — Meta CSP tidak di-strip
- **Perbaikan:** `stripMetaCSP()` (:306) menghapus tag
  `<meta http-equiv="Content-Security-Policy">` (dan varian `-report-only`,
  segala urutan atribut, ber-quote/tanpa-quote) dari HTML yang di-proxy —
  di `proxyToUpstream` dan `proxyToGenericHost`, sebelum inject shim.
- **Bukti:** unit — HTML dengan dua meta CSP (satu `http-equiv` dulu, satu
  `content` dulu) keluar tanpa tag meta CSP dan shim tetap ter-inject di
  kedua jalur. Live: tidak ada halaman Pijar/generik yang terkonfirmasi
  membawa meta CSP untuk diuji end-to-end (login Pijar yang tersimpan di
  `research/` memang tidak memakainya, sesuai audit).

### R1 — Cache-kan aset Pijar tak-berversi
- **Perbaikan:** `isShortCacheAsset()` (:463) + parameter `allowShortCache`
  di `applyStaticCache()` (:433) — hanya untuk jalur Pijar: `main.css`,
  `1916.css`, `firebase.js`, dan font (`*.woff/woff2/ttf/otf`) mendapat
  `Cache-Control: public, max-age=3600, stale-while-revalidate=86400`.
  BUKAN `immutable` (nama tak-berversi bisa berubah isi). `ETag`/
  `Last-Modified` upstream tetap diteruskan (tidak pernah di-strip), jadi
  revalidasi tetap bisa 304. Jalur generik TIDAK mendapat short-cache ini
  (file situs asing bisa berubah kapan saja) — diuji eksplisit.
- **Bukti:** unit + live — `main.css` → `public, max-age=3600,
  stale-while-revalidate=86400` + `last-modified` diteruskan;
  `ubuntu-latin-400.woff2` sama; bundle `main.1.23.3.js` tetap
  `public, max-age=31536000, immutable`.

### R4 — Short-circuit `/s.js`
- **Perbaikan:** di awal `proxyToUpstream` (:923), bila path persis `s.js`
  dan host-nya portal (`siswa.pijarsekolah.id`), langsung `404` kosong —
  tanpa fetch upstream, tanpa shim. Dibatasi ke portal saja supaya host
  Pijar lain yang (secara hipotetis) menyajikan `/s.js` sungguhan tidak
  terganggu.
- **Bukti:** unit — 404 tanpa fetch (`fetched=false`), body 0 byte.
  Live — `/pijar/portal/s.js` → 404, 0 byte, dan 0 kemunculan `s.js` di
  log server staging.

### R6 — Redirect 308 trailing-slash di `/web/*`
- **Akar (terkonfirmasi live):** `/web/example.com/` → `308` ke
  `/web/example.com` — redirect normalisasi trailing-slash Next.js, yang
  berjalan SEBELUM route handler, jadi tidak bisa diperbaiki dari
  `lib/proxy.ts`. (Efek sampingnya: host yang diblokir pun sempat
  mendapat 308 dulu sebelum 400.)
- **Perbaikan:** `skipTrailingSlashRedirect: true` di `next.config.ts`
  (opsi top-level resmi Next 15.5). Kedua bentuk kini dilayani langsung
  oleh handler yang sama.
- **Bukti (staging, rebuild + restart):** `/web/example.com/` → 200,
  `/web/example.com` → 200, `/pijar/portal/smaspergcikinijakarta/login/`
  (trailing slash) → 200. Suite penuh setelah perubahan: hijau (lihat bawah).
  Catatan: tree asli belum di-build ulang dengan config ini (instruksi:
  jangan build di tree asli) — deploy berikutnya harus build ulang.

## Verifikasi

- **Lokasi:** salinan tree di `/tmp/pijar-proxy-staging` (symlink
  `node_modules`), TIDAK PERNAH build di tree asli. Server staging masih
  jalan di `http://localhost:3102` (build berisi semua perbaikan + R6)
  untuk pengecekan ulang parent.
- **`npx tsc --noEmit`:** 0 error. **`npm run build`:** 0 error
  (dijalankan 2x: sebelum dan sesudah R6).
- **Suite baru `scripts/test-proxy-audit.cjs`** (unit + live, tanpa
  kredensial; cookie "Pijar" di tes adalah nilai sintetis `TESTSECRET-…`):
  - Bagian A (unit, `fetch` di-stub): 26 cek.
  - Bagian B (live, HTTP mentah + Playwright): 20 cek.
  - **Run terakhir: 44/46 lolos, 1 skip, 2 "gagal" yang keduanya artefak
    httpbin yang tidak bisa dihubungi** (relay mengembalikan 502 karena
    upstream timeout — bukan kebocoran; logika cek sudah diubah menjadi
    SKIP bila echo host mengembalikan non-200, karena tidak ada yang bisa
    disimpulkan dari situ). Rincian run ada di `/tmp/proxy-audit-run4.log`
    (run 2: `/tmp/proxy-audit-run2.log`).
  - Cek live yang lolos: semua bentuk IP bypass → 400, R6 (200 tanpa 308),
    R4, R1 (3 header), bundle exam 200, shell exam bersih, login form
    Pijar tampil di browser (smoke), Set-Cookie generik ter-scope live
    (run 1: `Path=/web/httpbin.org`).

## Batasan jujur (yang belum terbukti)

1. **Bukti echo live untuk arah request P0-1 belum didapat.** Empat echo
   host (`httpbin.org`, `postman-echo.com`, `httpbingo.org`,
   `nghttp2.org/httpbin`) semuanya timeout (>45–60 dtk) lewat egress
   proxy sandbox saat pengujian, sementara `example.com` dan upstream
   Pijar tetap merespons. Yang terbukti: (a) unit — objek header persis
   yang diteruskan ke `fetch` tidak mengandung `Cookie`/`Authorization`
   (bukti langsung pada jalur kode); (b) live arah respons — `Set-Cookie`
   generik ter-scope `Path=/web/httpbin.org` (run 1). Server live yang
   diuji menjalankan bundle yang sama dengan yang diuji unit-nya. Parent
   bisa mengulang cek echo dari browser task (di luar sandbox).
2. **P1-2 jalur redirect sama-host belum terpicu live** — tidak ada URL
   Pijar yang me-redirect di antara yang dicoba. Validasi hop + blokir
   asing teruji di level unit (stubbed fetch). Perilaku login/ujian
   (yang tidak me-redirect) teruji live via smoke.
3. **Penerusan cookie jalur Pijar** terverifikasi dari kode (blok header
   `proxyToUpstream` tidak berubah) + smoke login; uji sesi penuh butuh
   kredensial asli — tidak dilakukan.
4. **Cap P1-9 untuk stream tanpa `Content-Length`** (`capReadableStream`)
   hanya teruji di level unit (body tekstual); tidak ada resource Pijar
   besar tanpa `Content-Length` untuk memicu jalur streaming live.
5. **Suite lama tidak di-run ulang** (`test-any-link`, `test-anti-detect`,
   `test-stay-smooth-hide`) — suite baru ini hanya meng-cover perbaikan
   proxy. Disarankan satu run regresi penuh setelah hardening mendarat.
6. **Tree asli belum di-build ulang** dengan `next.config.ts` baru (R6) —
   deploy berikutnya wajib build ulang; staging sudah membuktikan
   config-nya valid (`tsc` + `build` 0 error di sana).

## Insiden selama pengerjaan (dicatat jujur)

- **Saya sempat mematikan server agen lain.** Saat me-restart server
  staging saya, saya memakai `pkill -f "next-server"` — pola itu cocok
  dengan shell saya sendiri (proses saya ikut mati) dan mematikan server
  `next start` agen hardening (port 3000, tree asli) serta server staging
  agen desktop (port 3101). Saya langsung me-restart keduanya dengan
  perintah yang sama seperti semula; keduanya kembali menjawab 200.
  Pelajaran: jangan pernah `pkill` pola lebar — matikan hanya PID yang
  diketahui. (Server-server itu tampaknya sudah di-restart lagi oleh
  agen pemiliknya sesudahnya; saat laporan ini ditulis, port 3101
  dijawab server staging desktop dan port 3000 dijawab staging lain —
  bukan urusan saya lagi.)
- **Server staging saya sendiri (3102) sekali mati mendadak** di tengah
  run tes (log berakhir begitu saja setelah dua timeout httpbin; memori
  sistem saat itu ~7 GB terpakai dari 7,9 GB, swap terpakai — kemungkinan
  OOM-kill di tengah banyak server/build paralel). Saya restart dan
  run ulang selesai.
- **Port bentrok:** percobaan pertama memakai port 3101 yang ternyata
  sudah dipakai server staging agen desktop — hasil tes pertama itu
  (yang sempat menunjukkan 502 untuk IP bypass) sebenarnya mengenai
  server orang lain dan TIDAK VALID; semua angka di laporan ini berasal
  dari run di port 3102 (server saya sendiri, terverifikasi via
  `/proc/<pid>/cwd`).
