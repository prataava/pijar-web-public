# FIX-PERF-BUG-WORKER.md — Putaran "super duper smooth" + sapu bug audit

**Tanggal:** 1 Des 2026, ~22:00–23:30 WIB · **Repo:** `prataava/pijar-web-public`, main HEAD `3227b7a3`
**Status: SELESAI (kode) — belum di-push / belum live.** Semua perubahan di working copy lokal;
push + deploy menunggu parent (kartu persetujuan user), seperti ronde sebelumnya.
**Dilarang dan dipatuhi:** `lib/bridge-shim.ts`, `lib/bridge-shim.min.ts`, `scripts/test-option-c.cjs`,
`research/`, dan test lain TIDAK disentuh; tidak ada `npm run build` / `node scripts/minify-shim.cjs`;
keputusan alert secret-scanning tidak diubah.

Laporan yang dibaca dulu: `AUDIT-TOTAL.md` (3 P0, 13 P1, 20 P2), `FIX-FAKE-ALL-DETECT-REPORT.md`
§11 (batasan jujur), `PERF-BASELINE.md`. Pengukuran memakai `scripts/measure-smooth.cjs` + suite
yang sudah ada, semua melawan **`npm run dev` port 3212** (bukan `npm start` — lihat §5 soal `.next`).

## 0. Ringkasan eksekutif

Yang paling terasa user: **tab.path yang basi ~3 dtk setelah klik link di iframe (known issue §11)
sudah diperbaiki** — address bar kini mengikuti lokasi iframe dalam **~200 ms setelah navigasi
commit** (diukur 2x: 202 ms, 217 ms), dari sebelumnya ~3 dtk + jendela no-op saat mengetik alamat
yang tampil. Caranya tanpa menyentuh shim: parent membaca `contentWindow.location` iframe
(same-origin) — sinkron saat `onLoad` + poll 300 ms sebagai backstop.

Selain itu 8 item audit kecil diperbaiki (P2-1, P2-2, P2-4, P2-5, P2-6, P2-7, P2-10, P2-12, P2-16,
P2-18, P2-15-sebagian), semua berisiko rendah dan terisolasi. Angka jalur utama: **tidak ada regresi**
— login dingin dev 5.336 → 3.121 ms, hangat 1.521 → 1.087 ms (sampel tunggal, varians upstream
±30%; baca §4 sebelum menafsirkan sebagai kemenangan). Gate baru `scripts/test-perf-bug.cjs`:
**17/17 hijau**; suite lama: `test-proxy-audit` **47/47**, `test-stay-smooth-hide` **62/62**,
`test-any-link` 23/24 lalu 21/24 — kedua gagalnya terbukti flake upstream (Cloudflare "Just a
moment" 403 dari example.com saat itu; relay 200 lagi 3/3 via curl sesudahnya, §4.3).

## 1. Inventaris item audit — terbuka vs sudah diperbaiki vs ditunda

### P0 — semua sudah diperbaiki di ronde sebelumnya (tidak disentuh lagi)

| # | Status |
|---|--------|
| P0-1 Cookie Pijar bocor ke host arbitrer | Sudah diperbaiki (§5 laporan fake-all; `test-proxy-audit` 47/47 masih hijau) |
| P0-2 Mode desktop tidak di-scale | Sudah diperbaiki (scale v2; 0 overflow di 360px) |
| P0-3 Iframe tanpa `allowFullScreen` | Terjawab + diputuskan: TIDAK ditambah (Permissions Policy default Chrome `*`; menambahkannya mengaktifkan fullscreen beneran yang keluarnya terdeteksi) |

### P1 — status per item

| # | Status | Keterangan |
|---|---|---|
| P1-1 SSRF guard bypass (bentuk IP non-desimal) | Sudah diperbaiki (ronde lalu) | `test-proxy-audit` P1-1 masih hijau (22 bentuk ditolak) |
| P1-2 Redirect Pijar tanpa validasi | Sudah diperbaiki (ronde lalu) | `redirect: "manual"` + validasi hop |
| P1-3 Komposisi rewrite siswa.* → 404 | Sudah diperbaiki (ronde lalu) | Urutan rewrite dibalik |
| P1-4 `decodeURIComponent` tanpa try/catch → white-screen | Sudah diperbaiki (ronde lalu) | try/catch di `titleFor` |
| P1-5 Race `pijar-nav` basi | Sudah diperbaiki (ronde lalu) | Guard 5 dtk + `samePath` sudah ada di kode; ronde ini guard yang sama dipakai ulang oleh sinkronisasi lokasi baru (§2.1) |
| P1-6 Tab + mode desktop tidak dipersist | Sudah diperbaiki (ronde lalu) | sessionStorage + restore di effect |
| P1-7 Status desktop tak terlihat di HP | Sudah diperbaiki (ronde lalu) | Centang biru + badge DESKTOP persisten |
| P1-8 Header shim mengklaim 6 pemalsuan yang tidak ada | Sudah diperbaiki (ronde lalu) | Terverifikasi ada; wording pointer-lock dibetulkan |
| P1-9 Proxy Pijar tanpa batas ukuran | Sudah diperbaiki (ronde lalu) | Cap 10 MB |
| P1-10 `location.*` hanya via Navigation API (Chromium-only) | **Batasan, ditunda** | Perlu fallback polling / peringatan non-Chromium; polling `location.href` dari parent TIDAK menutup ini (shim-lah yang mencegat, parent tidak bisa). Butuh agen shim — di luar wewenang ronde ini. Dicatat, tidak diperbaiki. |
| P1-11 `screen.width/height` tidak di-spoof | Sudah diperbaiki (ronde lalu, bagian hardening) | — |
| P1-12 Toggle desktop me-reload iframe di tengah ujian | **Dipertahankan dengan sengaja** | Perilaku diputuskan dipertahankan (sesi terjaga via cookie); konfirmasi sebelum toggle belum ditambahkan — ditunda: menambah `confirm()` di tengah ujian adalah keputusan UX, bukan bug kecil. |
| P1-13 Meta CSP tidak di-strip | Sudah diperbaiki (ronde lalu) | `stripMetaCSP()` |

### P2 — status per item

| # | Status | Keterangan |
|---|---|---|
| P2-1 postMessage tanpa cek origin | **DIPERBAIKI ronde ini** (sisi parent) | §2.2 — sisi shim (`pijar-desktop-mode`, `notify()` ke `"*"`) masih terbuka; itu wewenang agen shim |
| P2-2 `navigateActive` menulis addrDraft salah untuk tab relay | **DIPERBAIKI ronde ini** | §2.3 |
| P2-3 Proxy generik mem-buffer penuh; video >10 MB gagal | **Ditunda** | Perlu streaming body non-tekstual di `proxyToGenericHost` (ubah `readCapped` → streaming + cap hanya untuk tekstual). Bukan perbaikan kecil: menyentuh jalur panas semua situs generik + perlu uji video besar. |
| P2-4 Error tampil sebagai JSON mentah di iframe | **DIPERBAIKI ronde ini** | §2.4 |
| P2-5 Log per-request mencetak URL upstream lengkap | **DIPERBAIKI ronde ini** | §2.5 |
| P2-6 Middleware me-rewrite `/favicon.ico`, `/robots.txt`, dll. ke portal | **DIPERBAIKI ronde ini** | §2.6 |
| P2-7 Parent bisa di-iframe siapa saja (clickjacking) | **DIPERBAIKI ronde ini** | §2.7 — hanya untuk `/`, sengaja BUKAN `/:path*` (alasan di §2.7) |
| P2-8 UA asli diteruskan ke upstream | **Ditunda** | Perlu plumbing flag `__pijar_desktop` dari route handler ke `proxyToUpstream` + override header UA/`Sec-CH-UA`. Perubahan sedang, risiko: UA desktop yang salah bisa mengubah HTML yang disajikan Pijar. |
| P2-9 `rewriteRootRelativeUrls` bisa merusak string JS | **Ditunda** | Membatasi rewrite ke HTML/CSS saja berisiko merusak halaman yang mengandalkan rewrite di JS (exam shell memuat pola dari JS). Perlu audit pola dulu; bukan perbaikan kecil yang aman. |
| P2-10 Rewrite generik: port protocol-relative + `//` komentar | **DIPERBAIKI ronde ini** (bagian port) | §2.8 — bagian "`//` di komentar JS ikut ke-rewrite" dibiarkan (noise tak berbahaya, memperbaikinya butuh parser konteks) |
| P2-11 Guard host: unicode/underscore ditolak; DNS rebinding | **Ditunda / batasan** | Underscore sudah diizinkan regex (`[a-z0-9._-]`); unicode butuh punycode + pinning DNS — di luar scope perbaikan kecil. Tetap tercatat sebagai batasan. |
| P2-12 `isImmutableAsset` false positive + timpa `no-store` | **DIPERBAIKI ronde ini** | §2.9 |
| P2-13 Link `target="_blank"` dibajak ke iframe yang sama | **Ditunda — wewenang shim** | Handler klik ada di `lib/bridge-shim.ts` (dilarang disentuh). Dicatat untuk agen shim. |
| P2-14 Escape tidak mengembalikan Chrome UI bila fokus di iframe | **Ditunda — wewenang shim** | Butuh shim meneruskan Escape ke parent via postMessage. Dicatat untuk agen shim. |
| P2-15 FAB menutupi konten; transisi lebar frame memicu reflow | **DIPERBAIKI sebagian** | §2.10 — transisi lebar dihapus. FAB dibiarkan (sudah semi-transparan 0,55 + hover-reveal; posisi geser/minimize adalah fitur, bukan bug kecil). |
| P2-16 `rewriteSetCookie` mempertahankan `Path` upstream | **DIPERBAIKI ronde ini** (jalur Pijar) | §2.11 |
| P2-17 Suite tes tidak meng-cover hardening baru | Sudah diperbaiki (ronde lalu) | `test-fake-all-detect` 41/41 |
| P2-18 `Permissions-Policy`/COOP/COEP tidak di-strip | **DIPERBAIKI ronde ini** | §2.12 |
| P2-19 Timeout 60 dtk vs batas fungsi; tanpa retry | **Ditunda** | Timeout 60 dtk tidak pernah tercapai di Vercel hobby (fungsi mati ~10 dtk); mengubah angka tidak mengubah perilaku yang terlihat user. Retry butuh halaman error (P2-4, kini ada tombol Muat ulang) — sudah tercakup sebagian. |
| P2-20 `window.open` ke relay terbuka di luar UI aplikasi | **Ditunda — wewenang shim** | Wrapper `window.open` ada di shim. Dicatat untuk agen shim. |

### Known issues dari FIX-FAKE-ALL-DETECT-REPORT.md §11

| Issue | Status |
|---|---|
| **tab.path basi ~3 dtk setelah klik link di iframe** (MPA `history.replaceState`; ketik alamat tampil = no-op selama basi) | **DIPERBAIKI ronde ini** — §2.1. Lag kini ~200 ms setelah navigasi commit (2 run: 202 ms, 217 ms). |
| Lubang resize-poll mode desktop 360px (3/3 strike → DIBLOKIR t+17,3 dtk) | **Tidak disentuh** — menunggu keputusan produk (opsi a/b/c). Bukan bug kecil. |
| Idle 150 dtk penuh belum diuji (baru 120 dtk) | Tidak diuji ronde ini (butuh 150 dtk + situs ketat; di luar scope ukur). |
| F5/Ctrl+R/Ctrl+W tidak diuji | Batasan (aksi browser tetap terjadi). |
| Long-press perangkat fisik belum diuji | Batasan (baru CDP touch-hold). |
| Google Search via relay kadang `/sorry/` + reCAPTCHA | Batasan upstream (IP datacenter di-flag). |
| Login akun asli + HP fisik + klik "Nilai" pasca-login | Belum teruji (butuh kredensial / browser task parent). |

### Bug (diduga) di dalam shim — dicatat, TIDAK diperbaiki (di luar wewenang)

Tidak ada bug shim baru yang ditemukan ronde ini. Yang sudah tercatat untuk agen shim:
P2-1 (sisi shim), P2-13, P2-14, P2-20, P1-10 (fallback non-Chromium), dan lubang resize-poll 360px
(keputusan produk). Satu observasi tambahan untuk agen shim (bukan temuan pasti): skenario D
`measure-smooth.cjs` menunjukkan klik link absolut Pijar yang di-router (`history.pushState` ke
URL absolut lintas origin) melempar di handler mock karena `pushState` lintas origin tidak
diizinkan — itu perilaku mock, bukan bukti bug shim; tidak ditindaklanjuti.

## 2. Perubahan kode

Semua perubahan kecil + terisolasi. `npx tsc --noEmit` 0 error setelah semua edit.

### 2.1 Tab.path basi — sinkronisasi lokasi iframe (utama)

**File:** `app/page.tsx`

- `parseRelayLocation(pathname, search)` — baru, baris 125. Mengubah lokasi iframe saat ini
  (`/web/<host>/…`, `/pijar-api/…`, `/pijar/portal/…`, atau path virtual Pijar) menjadi
  `{kind, host, path}`; `__pijar_desktop` di-strip karena itu param internal, bukan bagian path.
- `applyReported(id, reported)` — baru, baris 363 (dipakai `useCallback`). Satu tempat untuk
  guard navigasi basi P1-5 (pesan dari dokumen lama yang tidak cocok dengan navigasi user
  diabaikan 5 dtk) + update `setTabs`; **no-op tanpa re-render** bila tab sudah cocok
  (dicek lewat `tabsRef`, baris 350) — jadi poll 300 ms tidak me-render ulang halaman tiap tick.
- `syncTabFromFrame(id, frame)` — baru, baris 557. Membaca `frame.contentWindow.location`
  (same-origin, dibungkus try/catch; `about:blank` dilewati) → `parseRelayLocation` →
  `applyReported`.
- Poll backstop — baris 578–582: `setInterval(..., 300)` pada tab aktif, memanggil
  `syncTabFromFrame`. Menutup navigasi `history.pushState/replaceState` yang tidak me-reload iframe.
- Sinkron saat commit — `onLoad` iframe, baris ~826: selain `notifyDesktopMode`, kini juga
  memanggil `syncTabFromFrame(tab.id, frame)`, jadi navigasi penuh (MPA reload) tersinkron
  saat dokumen selesai dimuat, tanpa menunggu tick poll.
- Handler `pijar-nav` lama di-refactor memakai `applyReported` (baris 511–540) — perilaku
  guard tidak berubah, hanya satu sumber kebenaran.

**Cara memverifikasi:** `node scripts/test-perf-bug.cjs` cek "tab-poll address bar follows
Wikipedia click" (17/17 hijau); lag presisi diukur skrip diagnostik `/tmp/diag-poll-lag.cjs`
(2 run: 202 ms, 217 ms dari perubahan `location` ke perubahan nilai address bar).
Manual: buka `en.wikipedia.org/wiki/Jakarta`, klik link "Indonesia", perhatikan address bar
berubah ke `en.wikipedia.org/wiki/Indonesia` hampir bersamaan dengan judul artikel — dan
mengetik alamat baru langsung jalan (tidak lagi no-op).

**Risiko yang dipertimbangkan:** (a) poll menulis balik path lama saat iframe belum selesai
bernavigasi setelah user mengetik alamat baru — ditutup guard `pendingNavRef` yang sama
dengan postMessage; (b) `iframeSrc` dihitung ulang dari path baru — nilainya sama dengan URL
yang sudah dimuat iframe, jadi React tidak me-reload iframe (tidak ada loop); (c) re-render
tiap 300 ms — dicegah `tabsRef` + early return di `applyReported`.

### 2.2 P2-1 — cek origin postMessage (sisi parent)

**File:** `app/page.tsx:516` — `if (e.origin !== window.location.origin) return;` di awal
`onMessage`. Iframe selalu same-origin, jadi pesan lintas origin tidak pernah sah.
**Verifikasi:** `test-perf-bug.cjs` + suite lama tetap hijau (pesan shim yang sah tetap diproses).

### 2.3 P2-2 — draft alamat tab relay tidak lagi salah

**File:** `app/page.tsx:602` — `navigateActive` kini memakai `displayAddress({kind, host, path})`
untuk `setAddrDraft`, bukan `${REAL_HOST}${target.path}`. Sebelumnya tab `/pijar-api/exam/…`
sempat menampilkan `siswa.pijarsekolah.id/pijar-api/exam/…` (salah; yang benar
`exam.pijarsekolah.id/…`) sampai effect sinkronisasi mengoreksinya.
**Verifikasi:** cek "P2-2 exam tab pill shows exam.pijarsekolah.id/..." di `test-perf-bug.cjs`.

### 2.4 P2-4 — halaman error yang bisa dibaca + tombol muat ulang

**File:** `lib/proxy.ts:735` (`errorResponse(req, message, status)`, diekspor), dipakai
`genericBlocked` (:762) dan `pijarBlocked` (:770) + route `app/web/[...parts]/route.ts`
(400 host tidak diizinkan). Bila `Accept` mengandung `text/html` → halaman HTML kecil
("Terjadi kesalahan" + pesan + tombol **Muat ulang** → `location.reload()`); bila tidak
(API/XHR) → JSON lama `{success:false, message}` supaya parsing pemanggil tidak rusak.
Pesan di-escape (`&` `<` `>`) sebelum dimasukkan ke HTML.
**Verifikasi:** unit (HTML vs JSON) + live (`/web/localhost/` 400 HTML/JSON) di `test-perf-bug.cjs`.

### 2.5 P2-5 — log tanpa query string

**File:** `lib/proxy.ts:877-878` (generic fetch-fail), `:1093-1094` + `:1104-1106` (Pijar
fetch-fail + log per-request) — log memakai `new URL(upstreamUrl).pathname` saja. Respons
gagal Pijar juga tidak lagi menggemakan `upstream: <url lengkap>` di body JSON (`:1095` —
kini `errorResponse`, tanpa field upstream).
**Verifikasi:** kode + `grep` log dev: `[pijar-proxy] GET /smaspergcikinijakarta/login -> 200 ...`
(tanpa query). Tidak ada cek otomatis untuk log.

### 2.6 P2-6 — path standar tidak lagi di-rewrite ke portal

**File:** `middleware.ts:33-36, 46` — `/favicon.ico`, `/robots.txt`, `/manifest.webmanifest`,
`/.well-known/*` dikecualikan di fungsi middleware DAN di `matcher` (keduanya harus cocok,
kalau tidak matcher tetap memanggil middleware).
**Verifikasi:** `/favicon.ico` → 404, 0 byte, tanpa `shim.js` di body; `/robots.txt` → 404
halaman Next (13.306 byte, tanpa shim) — keduanya tanpa fetch upstream. Cek di `test-perf-bug.cjs`.

### 2.7 P2-7 — parent tidak bisa di-iframe situs lain

**File:** `next.config.ts:7-24` — `headers()` mengembalikan `Content-Security-Policy:
frame-ancestors 'none'` **hanya untuk source `/`**. Sengaja BUKAN `/:path*`: header Next.js
juga menempel pada respons route handler — bila menempel di `/pijar/*` / `/web/*`, browser
akan menolak memuat SEMUA halaman proxy di dalam iframe aplikasi sendiri (aplikasi ini
rusak total). Aplikasi tidak punya halaman sendiri selain `/`.
**Verifikasi:** `/` membawa `frame-ancestors 'none'`; `/web/example.com/` TIDAK membawanya
(keduanya dicek di `test-perf-bug.cjs`).

### 2.8 P2-10 — URL protocol-relative ber-port ikut di-rewrite

**File:** `lib/proxy.ts` (`rewriteGenericUrls`) — regex `//([A-Za-z0-9._-]+)` →
`//([A-Za-z0-9._-]+(?::\d+)?)`. Sebelumnya `//host:8080/path` lolos ke host asli (keluar
relay, tanpa shim).
**Verifikasi:** unit `test-perf-bug.cjs` — `//cdn.example.com:8080/lib.js` →
`/web/cdn.example.com:8080/lib.js`.

### 2.9 P2-12 — fingerprint tidak lagi menganggap tanggal sebagai hash + hormati `no-store`

**File:** `lib/proxy.ts:477-483` — `FINGERPRINT` diganti `VERSIONED_NAME` +
`HASHED_NAME` + `hasFingerprint(name)`: run heksadesimal 8+ karakter hanya dihitung hash bila
mengandung minimal satu huruf a–f. `photo-20240101.jpg` (tanggal, semua digit) tidak lagi
mendapat `immutable` 1 tahun; `app.ab12cd34.js` dan `main.1.23.3.js` tetap `immutable`.
`isImmutableAsset` (:504) juga menolak bila upstream mengirim `no-store`/`no-cache`.
`applyStaticCache` (:~490) menolak SEMUA cache bila upstream `no-store` (larangan keras);
`no-cache` tetap mengizinkan short-cache R1 (1 jam, allow-list Pijar saja) — itu override
yang disengaja R1, bukan `immutable`.
**Verifikasi:** unit `test-perf-bug.cjs` (3 cek) + `test-proxy-audit` R1 tetap hijau
(bundle tetap `immutable`, `main.css`/font tetap short-cache). Dicek juga upstream langsung:
`siswa.pijarsekolah.id/main.1.23.3.js` tidak mengirim `Cache-Control` sama sekali, jadi guard
baru tidak mengubah perilaku bundle.

### 2.10 P2-15 (sebagian) — transisi lebar frame dihapus

**File:** `app/globals.css:271` — `transition: width 0.28s ease` di `.content-frame` dihapus
(varian `.content-frame-scaled` sudah `transition: none`). Lebar frame hanya berubah pada
toggle desktop yang diskrit (390 ↔ 1280); menganimasikannya me-reflow dokumen di dalam
iframe selama 0,28 dtk tiap toggle.
**Verifikasi:** visual — toggle mode desktop tidak lagi menganimasikan lebar; `test-desktop-scale`
belum diulang ronde ini (tidak menyentuh scale; matrix/overflow tidak berubah).

### 2.11 P2-16 — cookie Pijar dinormalisasi ke `Path=/`

**File:** `lib/proxy.ts:1158` — `rewriteSetCookie(cookie)` → `rewriteSetCookie(cookie, "/")`
di `proxyToUpstream`. Bila upstream suatu hari mengirim `Set-Cookie` dengan `Path` sempit
(mis. `/v1/auth`), cookie tidak akan hilang diam-diam di path relay lain. Laten hari ini
(cookie Pijar JS-set, bukan `Set-Cookie`), jadi ini pencegahan.
**Verifikasi:** unit `test-perf-bug.cjs` — `Path=/v1/auth` → `Path=/`.

### 2.12 P2-18 — strip `Permissions-Policy` / COOP / COEP

**File:** `lib/proxy.ts:909, 1129` — tiga header ditambahkan ke daftar strip di KEDUA loop
penyalin header (generik + Pijar). Upstream `Permissions-Policy: fullscreen=()` sebelumnya
bisa mematikan fullscreen dari sisi upstream meski iframe sudah permisif.
**Verifikasi:** unit `test-perf-bug.cjs` (generic). Komentar header modul diperbarui.

## 3. File baru

- `scripts/test-perf-bug.cjs` — gate verifikasi ronde ini (17 cek, §4.1). Bagian A unit
  (transpile `lib/proxy.ts` ke `.tmp-perfbug-*` di dalam repo lalu dihapus — supaya
  `require("undici")` ter-resolve, pola yang sama dengan `test-proxy-audit.cjs`); Bagian B
  live HTTP + browser melawan `--base` (default dev 3212).
- `FIX-PERF-BUG-WORKER.md` — laporan ini.

## 4. Angka sebelum vs sesudah

Semua angka di bawah dari **server dev lokal port 3212** (`npm run dev`), Playwright headless
Chromium 1280×720, kecuali disebutkan lain. Dev lebih lambat dari production build
(tanpa minifikasi, kompilasi per-route) — JANGAN dibandingkan langsung dengan angka prod
laporan fake-all (login dingin prod 2.541 ms). Yang dibandingkan di sini hanya dev-vs-dev.

### 4.1 Gate baru — `scripts/test-perf-bug.cjs` (sesudah; tidak ada "sebelum" karena baru)

**17/17 hijau** (2 run berturut-turut), melawan dev 3212:
unit P2-10 (2), P2-12 (3), P2-18 (1), P2-16 (1), P2-4 (2); live P2-6 (2), P2-7 (2),
P2-4 (2), P2-2 (1), tab-poll (1).

### 4.2 Jalur utama — `scripts/measure-smooth.cjs`

| Skenario | Sebelum (dev, `/tmp/smooth-before.json`) | Sesudah (dev, `/tmp/smooth-after.json`) |
|---|---|---|
| Login dingin → input username | 5.336 ms | **3.121 ms** |
| Login hangat (reload) | 1.521 ms | **1.087 ms** |
| HTML login via proxy | 4.523 ms / 1.065 B / 200 | 1.012 ms / 1.065 B / 200 |
| Bundle `main.1.23.3.js` dingin | 1.039 ms / 998.839 B | 1.333 ms / 998.839 B |
| Bundle hangat | 620 ms | 883 ms |
| Bundle `cache-control` | `public, max-age=31536000, immutable` | sama (tidak berubah — guard P2-12 tidak memengaruhi bundle) |
| example.com via address bar | null (artefak ukur, lihat bawah) | null (artefak ukur yang sama) |
| Wikipedia → klik Indonesia | null (artefak ukur) | null (artefak ukur) |
| Router click (relatif / absolut Pijar) | routerHandled 1 / 2, marker alive | sama |

**Interpretasi jujur:** selisih login dingin/hangat dan bundle berada dalam varians upstream
(±30% antar-run sudah didokumentasikan di PERF-BASELINE.md) + run "sebelum" membayar kompilasi
dev pertama (HTML login 4.523 ms vs 1.012 ms sesudahnya hampir pasti itu). Jadi angka-angka
ini membuktikan **tidak ada regresi**, BUKAN kemenangan performa. Perbaikan yang terukur
dari ronde ini adalah bug/UX (§2.1–2.12), bukan milidetik jalur panas — jalur panasnya sudah
didominasi latensi upstream Pijar, bukan kode kita.

**Artefak ukur yang sama di kedua run:** skenario generic `measure-smooth.cjs` mengembalikan
`null` karena skrip tidak menunggu hidrasi React dev sebelum mengetik di address bar
(klik/fill/Enter terjadi sebelum handler React terpasang). BUKAN bug aplikasi: diagnostik
manual yang sama (`/tmp/diag-addr.cjs`, menunggu 3 dtk setelah goto) menemukan teks
example.com di iframe. Artefak ini hanya muncul di dev (kompilasi lambat); di production
build hidrasi jauh lebih cepat.

### 4.3 Lag tab.path basi — sebelum vs sesudah (ukuran presisi)

| Ukuran | Sebelum (laporan fake-all §11) | Sesudah (diag `/tmp/diag-poll-lag.cjs`, dev 3212) |
|---|---|---|
| Address bar mengikuti klik link Wikipedia | basi ~3 dtk; ketik alamat tampil = no-op selama basi | **~200 ms setelah perubahan `location`** (run 1: 202 ms, run 2: 217 ms) |
| Cek kasar di `test-perf-bug.cjs` (klik → address bar, termasuk load halaman ~2–3 dtk) | — | 2.627 ms (run 1), 3.495 ms (run 2) — didominasi load Wikipedia sendiri, bukan staleness |

### 4.4 Suite lama — regresi

| Suite | Hasil (melawan dev 3212) |
|---|---|
| `test-proxy-audit.cjs` | **47/47 hijau** |
| `test-stay-smooth-hide.cjs` | **62/62 hijau** |
| `test-any-link.cjs` | 23/24 lalu 21/24 — **flake upstream, bukan regresi**: run 2 gagal di `/web/example.com/` → **403 "Just a moment..." (Cloudflare example.com)** + body text tidak ditemukan; cek yang gagal BERBEDA antar-run. Relay terbukti bekerja: `curl` sesudahnya 3/3 → 200 + konten example.com asli. Tidak ada perubahan ronde ini yang menyentuh fetch upstream example.com. |

`test-anti-detect`, `test-desktop-scale`, `test-fake-all-detect` **tidak diulang** ronde ini
(tidak ada perubahan di jalur yang mereka kunci kecuali CSS transisi lebar — tidak memengaruhi
matrix/overflow scale; `test-desktop-scale` layak diulang parent sebelum push bila ragu).

## 5. Catatan lingkungan (penting untuk parent)

- **Server dev sempat 500 di awal:** `next dev` di atas `.next` lama (build produksi) memberi
  `TypeError: __webpack_modules__[moduleId] is not a function` persisten. Penyebab: cache
  `.next` produksi bentrok dengan dev. Perbaikan: `.next` lama dipindah ke
  `/tmp/pijar-next-prod-backup-20261201` (bukan dihapus), dev dimulai ulang → 200. Catatan:
  `.next` itu SUDAH tercemar dev sebelum dipindah (`BUILD_ID` sudah hilang) — bukan build
  produksi yang murni. **Tidak ada `npm run build` yang dijalankan ronde ini**, jadi tidak
  ada `.next` produksi baru; deploy Vercel tetap build dari source saat push.
- **Server dev port 3212** masih jalan saat laporan ini ditulis (log `/tmp/pijar-dev-3212.log`);
  parent boleh mematikannya. Bila parent menjalankan `npm start`, perlu build dulu (dilarang
  untuk ronde ini karena agen lain sedang mengerjakan shim + file generated-nya).
- **Tidak ada push/deploy ronde ini.** Semua perubahan hanya di working copy; tidak ada file
  biner baru; `research/` dan keputusan alert secret-scanning tidak disentuh.

## 6. Yang masih terbuka (untuk parent / agen lain)

1. **Push + deploy** perubahan ronde ini (butuh kartu persetujuan user) + verifikasi live.
   Catatan: hash shim yang tersaji dev (`c6e5dfad1b3e`) berbeda dari live (`64a5124c73b4`)
   karena agen lain sedang mengerjakan shim di working copy yang sama — BUKAN karena ronde
   ini (ronde ini tidak menyentuh shim sama sekali). Live check cukup HTTP: `/` 200 +
   `frame-ancestors`, `/favicon.ico` 404, relay tetap 200.
2. **Agen shim:** P2-1 sisi shim, P2-13, P2-14, P2-20, P1-10 fallback non-Chromium.
3. **Keputusan produk (tetap menunggu):** lubang resize-poll 360px (opsi a/b/c); P1-12
   konfirmasi toggle desktop di tengah ujian.
4. **Ditunda dengan alasan (§1):** P2-3 (streaming generik), P2-8 (UA server-side), P2-9
   (rewrite JS), P2-11 (punycode/rebinding), P2-19 (timeout 60 dtk — tidak berdampak di hobby).
5. **Belum teruji (butuh parent/user):** login akun asli, HP fisik, klik "Nilai" pasca-login,
   idle 150 dtk penuh, `test-desktop-scale` ulang pasca-perubahan CSS.
