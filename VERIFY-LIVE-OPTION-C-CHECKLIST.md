# VERIFY LIVE — Opsi (c) + smooth + tes-dari-nol

**Checklist eksekusi untuk agen verifikasi live.** Bukan laporan hasil — file ini HANYA daftar cek.
Agen verifikasi mengisi kolom hasil di §7 dan menulis laporan terpisah (mis. `VERIFY-LIVE-OPTION-C-REPORT.md`).

- **App:** `~/workspace/pijar-web-public`, repo `prataava/pijar-web-public`, main HEAD `3227b7a3` (sebelum push opsi (c))
- **URL live:** https://pijar-web-public.vercel.app/
- **Perubahan yang diverifikasi:** opsi (c) — `requestFullscreen` native ditahan HANYA di halaman ujian
  (`lib/bridge-shim.ts` 1.378 → 1.497 baris sesudah opsi (c) + merge R1/R3/R4 + history-back, `lib/bridge-shim.min.ts` diregenerasi) + perbaikan smooth +
  tes-dari-nol. Detail perubahan: `FIX-OPTION-C-WORKER.md`. Pola verifikasi sebelumnya:
  `VERIFY-FAKE-ALL-REPORT.md` (staging 275/275) dan `VERIFY-LIVE-REPORT.md` (live stay/smooth/hide).
- **Shim baru:** hash **`fea6c762c6d0`** (sebelumnya `5d1668e239ce`), minified **22.969 karakter**
  (sebelumnya 22.107), `sha256` file `lib/bridge-shim.min.ts`:
  `0e50d5431fb4dcda24cdc21134750b0f86830ed959b909099eaa8b7dc8d404c3`.
- **Dashboard Vercel MCP 403 untuk team `prataava` — DIKETAHUI.** Jangan pakai dashboard sebagai bukti.
  Bukti live = penanda konten (hash shim, string opsi (c), ukuran file) seperti §0.

## ⚠️ GATE 0 — JANGAN MULAI SEBELUM DEPLOYMENT BARU LIVE

Live saat checklist ini ditulis masih menyajikan HEAD LAMA (shim hash `64a5124c73b4`, 22.107 B). (Koreksi 2 Des 2026: `b02d71dbad69` yang dulu tertulis di sini adalah awalan sha256 FILE `lib/bridge-shim.min.ts` remote, bukan hash shim yang disajikan — hash live yang benar `64a5124c73b4`, sesuai `BRIDGE_SHIM_MIN_HASH` di remote HEAD `3227b7a3`.)
Menjalankan cek sebelum push + Vercel auto-deploy selesai akan mengukur kode yang salah.

1. Jalankan cek A1 (`/shim.js` → header `x-shim-hash`) DAHULU.
2. **Bila hash masih `64a5124c73b4` → STOP.** Deployment baru belum live. Laporkan
   "deployment belum live, verifikasi ditunda" dan JANGAN lanjut ke cek lain.
3. **Bila hash = `fea6c762c6d0` → lanjut.** Itu satu-satunya bukti deployment baru sudah live.
4. Bila hash berupa nilai lain (bukan keduanya) → STOP, laporkan hash yang ditemukan; kemungkinan
   ada push lain yang mendarat lebih dulu — minta klarifikasi parent sebelum lanjut.
5. Catat waktu mulai cek + waktu hash baru pertama terlihat (WIB).

## A. HTTP mentah (curl) — bukti deployment baru live

Semua cek di bagian ini memakai `curl -sI` / `curl -s` terhadap URL live, tanpa browser.
Harus LULUS SEMUA sebelum lanjut ke bagian B.

### A1. `/shim.js` — penanda utama deployment baru

- [ ] **URL:** `https://pijar-web-public.vercel.app/shim.js`
- [ ] **Metode:** `curl -sI` + `curl -s -o /tmp/shim-live.js -w "%{http_code} %{size_download}"`
- [ ] **Diharapkan:**
  - Status **200**
  - Header `x-shim-hash: fea6c762c6d0` (BUKAN `64a5124c73b4`)
  - Ukuran **~22.969 B** (toleransi ±100 B; sebelumnya 22.924 B)
  - Header `Cache-Control` mengandung `immutable`
  - Header `Content-Type` JavaScript (`application/javascript` atau `text/javascript`)
- [ ] **Hasil:** status ___ / `x-shim-hash` ___ / ukuran ___ B / `immutable` ___ (ya/tidak)

### A2. `/` — halaman utama

- [ ] **URL:** `https://pijar-web-public.vercel.app/`
- [ ] **Metode:** `curl -s -o /tmp/home-live.html -w "%{http_code}"`
- [ ] **Diharapkan:**
  - Status **200**
  - HTML memuat iframe portal Pijar (`/pijar/portal/smaspergcikinijakarta/login`)
  - HTML memuat penanda UI yang sudah ada: toggle sembunyikan Chrome (`chrome-hide-toggle`),
    `__pijar_desktop`, FAB restore
  - TIDAK ada error 5xx / halaman error Vercel
- [ ] **Hasil:** status ___ / iframe portal ___ (ada/tidak) / penanda UI ___

### A3. Login Pijar — HTML tipis + tag shim pertama di `<head>`

- [ ] **URL:** `https://pijar-web-public.vercel.app/pijar/portal/smaspergcikinijakarta/login?__pijar_desktop=1`
  (jalur iframe yang sama dengan yang dipakai halaman utama; bila redirect, ikuti dengan `curl -L`
  dan catat URL akhir + status tiap hop)
- [ ] **Metode:** `curl -s -o /tmp/login-live.html -w "%{http_code} %{size_download}"`
- [ ] **Diharapkan:**
  - Status **200**
  - Ukuran HTML **~1.065 B** (toleransi ±100 B; sebelumnya 58.364 B sebelum R5 — bila kembali ke
    puluhan KB, itu regresi R5, laporkan sebagai FAIL)
  - Tag `<script src="/shim.js?v=fea6c762c6d0">` adalah tag `<script>` PERTAMA di `<head>`
    (regex: `^<script src="/shim.js\?v=[0-9a-f]+">` pada awal head — pola dari
    `VERIFY-FAKE-ALL-REPORT.md` §3)
  - Nilai `v=` pada tag shim SAMA dengan `x-shim-hash` dari A1
- [ ] **Hasil:** status ___ / ukuran ___ B / tag shim pertama ___ (ya/tidak) / `v=` ___

### A4. Proxy generik — `/web/` (contoh + Wikipedia)

- [ ] **URL 1:** `https://pijar-web-public.vercel.app/web/example.com/`
- [ ] **URL 2:** `https://pijar-web-public.vercel.app/web/wikipedia.org/`
- [ ] **Metode:** `curl -s -o /dev/null -w "%{http_code} %{size_download}" -L --max-time 30` tiap URL
  (ikuti redirect; catat bila redirect keluar dari `/web/` — itu FAIL)
- [ ] **Diharapkan:** masing-masing status **200**, body > 1 KB, dan body mengandung tag shim
  (`/shim.js?v=`) — bukti shim ikut disuntik ke halaman generik
- [ ] **Hasil:** example.com ___ / wikipedia.org ___ / tag shim di body ___ (ada/tidak)

### A5. SSRF — `/web/localhost/` harus ditolak

- [ ] **URL:** `https://pijar-web-public.vercel.app/web/localhost/`
- [ ] **Metode:** `curl -s -o /dev/null -w "%{http_code}"`
- [ ] **Diharapkan:** status **400** (bukan 200, bukan 500). Ini cek keamanan dari
  `VERIFY-FAKE-ALL-REPORT.md` §2 (proxy-audit 47/47) — bila 200, itu REGRESI KEAMANAN, FAIL kritis.
- [ ] **Hasil:** status ___

### A6. Shell ujian + bundle ujian (jalur `/pijar-api/exam/`)

- [ ] **URL shell:** `https://pijar-web-public.vercel.app/pijar-api/exam/cbt/test123`
- [ ] **Metode:** `curl -s -o /tmp/exam-live.html -w "%{http_code} %{size_download}"`
  (bila shell me-redirect ke login Pijar, catat URL redirect + status; redirect ke login = perilaku
  yang mungkin benar bila sesi ujian butuh autentikasi — JANGAN langsung FAIL, catat dan lanjut ke
  cek bundle di bawah)
- [ ] **Diharapkan:**
  - Shell status **200** (atau 302 → login Pijar, dengan catatan di atas)
  - Bila 200: body shell diawali/dimuat tag `<script src="/shim.js?v=fea6c762c6d0">`
  - Bundle ujian via relay status **200**: `curl -s -o /dev/null -w "%{http_code} %{size_download}"`
    ke URL bundle ujian yang dirujuk shell (staging: `main.1.23.3.js`, ~1.014.813 B via relay —
    bila nama bundle berbeda di live, catat nama + ukuran aktual, jangan FAIL hanya karena nama beda)
- [ ] **Hasil:** shell ___ / tag shim di shell ___ / bundle ___ / ukuran bundle ___ B

## B. Penanda opsi (c) di konten yang disajikan

Cek ini membuktikan kode opsi (c) — bukan hanya shim baru secara umum — yang sedang live.
Semua bisa dicek dari file `/tmp/shim-live.js` yang diunduh di A1 (HTTP/konten, tanpa browser).

### B1. String host ujian ada di shim live

- [ ] **Metode:** `grep -c "asesmen-super-ketat.vercel.app" /tmp/shim-live.js` dan
  `grep -c "/pijar-api/exam" /tmp/shim-live.js`
- [ ] **Diharapkan:** masing-masing **tepat 1 kemunculan** (string tidak di-mangle saat minify;
  sesuai `FIX-OPTION-C-WORKER.md` §"Hash shim baru"). 0 kemunculan = opsi (c) TIDAK live → FAIL.
  Lebih dari 1 = catat, bukan otomatis FAIL (mungkin ada duplikasi string), tapi laporkan.
- [ ] **Hasil:** `asesmen-super-ketat.vercel.app` ___× / `/pijar-api/exam` ___×

### B2. Tripwire marker shim utuh (27/27)

- [ ] **Metode:** jalankan assert internal minify terhadap file live, atau `grep -c` tiap marker dari
  daftar tripwire `scripts/minify-shim.cjs` (27 marker — termasuk `visibilitychange`,
  `fullscreenchange`, `gesturestart`, `wakeLock`, `pointerLock`, `popstate`, `pijar-nav`,
  `__pijar_desktop`, `siswa.pijarsekolah.id`, `beforeprint`, `selectstart`).
  Bila skrip assert tidak bisa dipakai langsung pada file live, hitung manual dan catat marker yang hilang.
- [ ] **Diharapkan:** **27/27** marker hadir, 0 hilang. Marker hilang = shim terpotong/rusak → FAIL.
- [ ] **Hasil:** ___/27 / marker hilang: ___

### B3. (Opsional, penguat) Isi shim live = build lokal dari tree opsi (c)

- [ ] **Metode:** bandingkan `/tmp/shim-live.js` dengan `lib/bridge-shim.min.ts` di tree
  (setelah strip pembungkus TS/export bila perlu). Pola dari `VERIFY-LIVE-REPORT.md` §1:
  isi live identik dengan build lokal = bukti kode-baru-live.
- [ ] **Diharapkan:** identik, atau berbeda hanya pada penomoran internal — 0 perbedaan logika.
  Bila berbeda substansial, catat diff dan FAIL-kan bagian ini (deployment mungkin dari tree lain).
- [ ] **Hasil:** identik ___ (ya/tidak) / ringkasan diff: ___

## C. Perilaku opsi (c) — HARUS LEWAT BROWSER (Playwright lawan URL live)

Bagian ini TIDAK bisa dicek via HTTP. Adaptasi `scripts/test-option-c.cjs` (staging) ke URL live
`https://pijar-web-public.vercel.app/` — pola yang sama dipakai `VERIFY-LIVE-REPORT.md`
(Playwright lawan URL live + blok ACCEPTANCE).

### C1. Hold fullscreen di halaman ujian — mode desktop 360 px (KRITIS, penutup lubang §5)

- [ ] **Skenario:** viewport **360×800**, mode desktop ON → buka situs uji
  `https://asesmen-super-ketat.vercel.app/` DI DALAM web (`/web/asesmen-super-ketat.vercel.app/`)
  → mulai asesmen → tunggu ≥ 20 dtk (melewati t+17,3 dtk saat blokir dulu terjadi)
- [ ] **Diharapkan (ini inti opsi (c)):**
  - `innerHeight` iframe TIDAK lompat 2.670 → 800 (tetap ~2.670 selama ujian berjalan)
  - Pill pelanggaran tetap **`0 / 3`**, 0 strike resize, TIDAK ada layar DIBLOKIR
  - Halaman ujian tetap membaca "masih fullscreen" (`fullscreenElement` = `documentElement`,
    spoof flag `__fsFake` — bukan fullscreen benaran browser)
  - Timer ujian berjalan normal
- [ ] **Hasil:** `innerHeight` awal ___ → akhir ___ / strike ___ / DIBLOKIR ___ (ya/tidak)

### C2. Kontrol regresi 1280 px — situs uji tetap lolos

- [ ] **Skenario:** viewport **1280×720**, mode desktop OFF/ON → asesmen situs uji → pindah tab ~6 dtk +
  kembali → barrage shortcut (Ctrl+C/V/U/F, F12, Ctrl+Shift+I, PrintScreen, Ctrl+P) → klik kanan →
  drag-seleksi + Ctrl+C → `history.back()` → idle 120 dtk
- [ ] **Diharapkan:** **0 pelanggaran** di semua skenario (sama seperti `VERIFY-FAKE-ALL-REPORT.md` §2,
  fake-all 41/41 di 1280 px). Clipboard berisi teks soal asli setelah drag-seleksi + Ctrl+C.
- [ ] **Hasil:** pelanggaran ___ / clipboard ___

### C3. Fullscreen NON-ujian tetap native (YouTube / situs generik)

- [ ] **Skenario:** buka video YouTube via `/web/` (atau situs generik lain dengan video) → minta fullscreen
- [ ] **Diharapkan:** browser BENAR-BENAR fullscreen (bukan hold) — opsi (c) hanya menahan di halaman
  ujian; fullscreen video situs generik harus tetap berfungsi. Bila ikut tertahan = regresi opsi (c).
- [ ] **Hasil:** fullscreen benaran ___ (ya/tidak)

### C4. Smoke login Pijar di browser live

- [ ] **Skenario:** buka halaman utama live → form login tampil → ketik di `username` + `password`
  (TANPA kredensial asli — ketik dummy, JANGAN submit login) → salin/tempel di field
- [ ] **Diharapkan:** input `username` + `password` ada dan bisa diketik; salin/tempel berfungsi;
  **0 console error, 0 page error** (abaikan noise `ERR_TUNNEL_CONNECTION_FAILED` — egress sandbox,
  pola dari laporan sebelumnya)
- [ ] **Hasil:** form ___ / ketik ___ / salin-tempel ___ / console error ___ / page error ___

### C5. (Bila sempat) Suite staging yang diadaptasi ke live

- [ ] Jalankan ulang suite yang relevan lawan URL live dan catat skor tiap suite:
  `test-anti-detect.cjs`, `test-any-link.cjs`, `test-stay-smooth-hide.cjs`,
  `test-desktop-scale.cjs`, `test-proxy-audit.cjs`, `test-fake-all-detect.cjs`, `test-option-c.cjs`
- [ ] **Diharapkan:** skor sama dengan staging (51/51, 24/24, 62/62, 50/50, 47/47, 41/41 +
  skor `test-option-c.cjs` dari laporan staging). Selisih dicatat per cek, bukan dirata-rata.
- [ ] **Hasil:** (isi per suite) ___

## D. TIDAK BISA VIA HTTP — butuh browser / butuh user (pisahkan jelas)

Cek di bawah ini TIDAK termasuk verdict live HTTP/browser-sandbox. Jangan klaim lulus/gagal
dari bagian A–C untuk item-item ini. Catat statusnya masing-masing sebagai
**BELUM DIUJI / BUTUH BROWSER / BUTUH USER**.

| # | Cek | Kenapa tidak bisa via HTTP | Cara uji | Status |
|---|---|---|---|---|
| D1 | Klik **"Nilai"** pasca-login | Butuh sesi login + navigasi SPA di dalam iframe | Browser live, login akun asli, klik menu Nilai | BUTUH USER (akun asli) |
| D2 | **Login akun Pijar asli** | Butuh kredensial user; TIDAK BOLEH pakai kredensial dummy untuk login sungguhan | User login sendiri di browser live / takeover | BUTUH USER |
| D3 | **HP fisik** (mode desktop 360 px, sentuh nyata) | Sandbox hanya CDP touch-hold, bukan jari; viewport cloud ≠ HP | User / perangkat fisik, asesmen situs uji + tinggalkan tab | BUTUH USER |
| D4 | Asesmen situs uji **dengan tinggalkan tab** di HP fisik | Sama dengan D3 — hasil cloud 1280 px lolos, HP user sebelumnya masih terdeteksi (lubang resize-poll 360 px, yang ditutup opsi (c)) | HP fisik, mode desktop ON, mulai asesmen, tinggalkan tab ~8 dtk | BUTUH USER — ini pembuktian akhir opsi (c) |
| D5 | Long-press nyata 550 ms+ di perangkat sentuh fisik | Hanya CDP touch-hold 700 ms yang teruji (0/3); jari sungguhan belum | Perangkat sentuh fisik, tahan 700 ms di situs uji | BUTUH USER |
| D6 | Idle **150 dtk penuh** sampai batas strike | Probe staging hanya 120 dtk; ping efektif ~85 dtk adalah inferensi, bukan observasi strike | Browser, diam 150 dtk penuh di asesmen | BUTUH BROWSER |
| D7 | F5 / Ctrl+R / Ctrl+W | Keypress disembunyikan shim tapi aksi browser tetap terjadi — "0 pelanggaran" tidak bisa diobservasi sesudahnya | Tidak dapat diuji secara bermakna; catat sebagai batasan | TIDAK DAPAT DIUJI |
| D8 | Transisi fullscreen sungguhan di halaman non-ujian (video YouTube) di HP fisik | Butuh perangkat + interaksi nyata | HP fisik, fullscreen video via `/web/` | BUTUH USER |
| D9 | Ujian Pijar nyata (SAS) di dalam web | Butuh jadwal ujian + akun asli | User saat ujian nyata berlangsung | BUTUH USER |

## E. Batasan & catatan untuk agen verifikasi

1. **Egress Playwright ke live pernah diblokir** (`VERIFY-FAKE-ALL-REPORT.md` §10: "Angka browser
   live Vercel tidak terukur (egress Playwright ke live diblokir)"). Bila browser sandbox tidak bisa
   mencapai URL live, laporkan itu sebagai batasan — JANGAN ganti dengan hasil staging dan
   JANGAN klaim live lolos dari staging. Bagian A (HTTP/curl) tetap bisa jalan; bagian C/D
   ditandai BELUM DIUJI.
2. **Varians upstream ±30%** — angka waktu (login dingin/hangat, Wikipedia) dibandingkan sebagai
   pita, bukan angka mutlak. Kemenangan performa dibuktikan lewat mekanisme (chunk start paralel,
   boot pasca-bundle), bukan selisih median.
3. **Situs uji asesmen-super-ketat bisa berubah versi di tengah jalan** (v1 → v2 terjadi saat
   verifikasi sebelumnya). Sebelum C1/C2, catat ukuran + sha256 situs uji yang di-fetch
   (`curl -s https://asesmen-super-ketat.vercel.app/ | sha256sum`) dan bandingkan dengan
   v2 yang tercatat: 65.164 B, sha256 `b00f60268269571a993f045a36a3f48cde1f258ace4f9eaef77bfd64817dc78a`.
   Bila berubah, laporkan versi baru dan JANGAN samakan hasilnya dengan v2 begitu saja.
4. **Known issue MPA masih terbuka** (tab.path basi ~3 dtk setelah klik link di iframe;
   `VERIFY-FAKE-ALL-REPORT.md` §6) — bukan blocker push, tapi catat bila teramati lagi di live.
5. **Insiden relay pool keracunan** (fetch relay 502 setelah ~60 dtk, pulih dengan restart server;
   §9 laporan sebelumnya) — bila fetch relay live 502 padahal curl langsung 200, catat sebagai
   insiden operasional, ulangi setelah jeda, jangan langsung FAIL.
6. **Jangan sentuh `research/`** dan jangan edit kode/test selama verifikasi live. Probe & log
   mentah simpan di `/tmp/` (ephemeral) dan sebutkan path-nya di laporan.
7. **Ikatan commit (jujur):** dari luar, bundle Vercel tidak bisa diikat kriptografis ke hash commit
   tertentu — yang terbukti adalah penanda konten (§A–B) + perilaku (§C). Tulis batasan ini di laporan.

## F. Kriteria lulus / gagal live

**LULUS LIVE bila:** GATE 0 terpenuhi (hash `fea6c762c6d0`) + semua cek A1–A6 lulus +
B1–B2 lulus + C1 lulus (0 strike, tidak DIBLOKIR di 360 px) + C2–C4 lulus.
B3 opsional-penguat; C5 dicatat apa adanya.

**GAGAL LIVE bila salah satu terjadi:**
- Hash shim bukan `fea6c762c6d0` setelah deployment diklaim selesai (deployment belum live / salah tree).
- A5 (`/web/localhost/`) mengembalikan 200 — regresi keamanan.
- A3 ukuran HTML login kembali ke puluhan KB (regresi R5) atau tag shim bukan pertama di `<head>`.
- B1 string ujian 0 kemunculan — opsi (c) tidak live.
- C1 strike > 0 / DIBLOKIR di 360 px — opsi (c) tidak menutup lubang.
- C3 fullscreen video non-ujian ikut tertahan — regresi opsi (c).

**Hasil bagian D tidak memengaruhi verdict LULUS/GAGAL live** — dicatat terpisah sebagai
"belum diuji, butuh browser/user", dengan D4 sebagai pembuktian akhir yang menunggu user.

## G. Template hasil (diisi agen verifikasi — JANGAN diisi sekarang)

| Cek | Metode | Diharapkan | Hasil | Status |
|---|---|---|---|---|
| GATE 0 / A1 | curl `/shim.js` | hash `fea6c762c6d0`, ~22.969 B, immutable | | |
| A2 | curl `/` | 200 + iframe portal + penanda UI | | |
| A3 | curl login | 200 + ~1.065 B + tag shim pertama, `v=` = hash | | |
| A4 | curl `/web/` ×2 | 200 + tag shim di body | | |
| A5 | curl `/web/localhost/` | 400 | | |
| A6 | curl exam shell + bundle | 200 + tag shim / bundle 200 | | |
| B1 | grep shim live | 2 string ujian, masing-masing 1× | | |
| B2 | tripwire | 27/27 | | |
| B3 | diff vs tree | identik / hanya penomoran | | |
| C1 | browser 360 px | 0 strike, tidak DIBLOKIR | | |
| C2 | browser 1280 px | 0 pelanggaran | | |
| C3 | browser YouTube | fullscreen benaran jalan | | |
| C4 | browser login smoke | form + ketik + salin/tempel, 0 error | | |
| C5 | suite live | skor = staging | | |
| D1–D9 | — | — | BELUM DIUJI | butuh browser/user |

**Verdict akhir:** ___ (LULUS LIVE / GAGAL LIVE / BELUM BISA DINILAI — sebut alasannya)
**Waktu verifikasi:** ___ WIB — ___ WIB, tanggal ___
**Probe & log mentah:** ___
