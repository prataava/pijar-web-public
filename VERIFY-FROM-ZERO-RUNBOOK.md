# VERIFY-FROM-ZERO — Runbook verifikasi penuh dari nol web Pijar publik

- **Repo:** `prataava/pijar-web-public`, branch `main`
- **HEAD acuan saat runbook ditulis:** `3227b7a3` (+ implementasi opsi (c), putaran
  smooth, dan perbaikan bug sesudahnya — verifikator WAJIB mencatat HEAD/hash
  aktual yang ia uji di §0; bila tree sudah berubah dari HEAD ini, runbook ini
  tetap berlaku, tapi angka acuan shim di §0 harus dicatat ulang, bukan
  dicocokkan buta ke angka lama)
- **Permintaan asal:** user 21:58 WIB 1 Des 2026 — *"tes dari 0 semuanya"*
- **Status dokumen ini:** runbook saja. Dokumen ini TIDAK mengubah kode,
  tes, atau `research/`. Agen verifikasi yang menjalankan runbook ini juga
  TIDAK BOLEH mengedit kode/tes untuk meloloskan cek (lihat §6).

## Prinsip — baca dulu, jangan dilewati

1. **Tidak ada yang dilewati dengan asumsi "kemarin sudah lolos".**
   Semua suite dijalankan ulang dari staging bersih, dan semua langkah E2E
   manual (§5) diulang dari nol — meskipun suite otomatis sudah mencakup
   skenario yang sama.
2. **Satu FAIL = STOP.** Berhenti di suite/langkah yang gagal. Jangan
   lanjut ke suite berikutnya, jangan push, jangan deploy, jangan "perbaiki
   diam-diam". Laporkan (§6) dan tunggu keputusan parent/user.
3. **Jangan pernah menjalankan apa pun di tree asli**
   `~/workspace/pijar-web-public`. Semua build/test/E2E hanya di salinan
   staging (§1). Tree asli sedang dipakai agen lain — jangan start server,
   jangan `npm ci`/`npm run build`, jangan `pkill` pola lebar di sana.
4. **Tanpa kredensial asli.** Form login Pijar hanya dicek tampil dan
   diketik dengan nilai dummy (`ujianti`); tidak pernah di-submit, tidak
   pernah login akun asli. Situs uji asesmen adalah demo publik, nama
   peserta selalu `"Tes"`.

## Konvensi yang dipakai di seluruh runbook

| Item | Nilai |
|---|---|
| Tree asli (JANGAN disentuh untuk run) | `~/workspace/pijar-web-public` |
| Staging bersih | `~/workspace/.scratch-pijar-verify-from-zero` |
| Port staging (SATU port untuk semua suite) | `3210` → `BASE=http://localhost:3210` |
| Log tiap suite | `/tmp/verify-from-zero-<suite>.log` (lihat §3) |
| Log build/tsc | `/tmp/verify-from-zero-build.log`, `/tmp/verify-from-zero-tsc.log` |
| Laporan hasil akhir | `VERIFY-FROM-ZERO-REPORT.md` (ditulis di tree asli, satu-satunya file yang boleh ditulis verifikator ke repo — setelah semua hijau/gagal, sebagai laporan) |
| Situs uji ketat | `https://asesmen-super-ketat.vercel.app/` (v2; re-hash di §2) |
| Playwright | `playwright-core` — BUKAN dependensi repo; suite memuatnya dari `mainbareng/node_modules`, `prataava/pijar-web-public` tidak, `/tmp/pw/node_modules`, atau `PLAYWRIGHT_CORE_PATH`. Jangan `npm install playwright` ke repo. Bila tidak ditemukan, `test-fake-all-detect.cjs` dan `test-option-c.cjs` memasang scratch copy sendiri di `/tmp/pw` |

Kenapa satu port `3210` untuk semua suite, padahal default tiap suite
berbeda (kebanyakan `3000`, desktop-scale `3101`, proxy-audit menyebut
`3102` sebagai contoh staging)?

- `test-fake-all-detect.cjs` **TIDAK PERNAH** men-start server sendiri:
  bila tidak ada server di `--base`, ia langsung FAIL. Jadi server staging
  harus di-start manual dulu (§1.4) dan dibiarkan hidup selama semua suite.
- Suite lain (anti-detect, any-link, stay-smooth-hide, desktop-scale,
  proxy-audit, option-c) men-start server sendiri (`npm start -- -p <port>`,
  cwd = `__dirname/..` = staging) **hanya bila `--base` tidak menjawab
  200**. Dengan server sudah hidup di `3210` dan semua suite dipanggil
  dengan `--base=http://localhost:3210`, tidak ada server kedua yang
  di-start, dan tidak ada suite yang men-start server di tree asli.
- Jangan menjalankan dua suite bersamaan/paralel melawan satu server.

---

## §0. Pre-flight (sebelum menyentuh apa pun)

Jalankan di shell, dari mana saja:

```bash
# 0.1  Tidak ada server lain di port staging, dan tidak ada proses
#      staging lama yang masih hidup.
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3210/ || echo "port 3210 bebas (diharapkan: 000 / connection refused)"
ps aux | grep -E 'next-server|next start' | grep -v grep || echo "tidak ada next-server berjalan"

# 0.2  Toolchain tercatat.
node --version; npm --version
ls /home/hatch/workspace/mainbareng/node_modules/playwright-core/package.json \
   /home/hatch/workspace/prata-bot-ultimate/node_modules/playwright-core/package.json \
   /tmp/pw/node_modules/playwright-core/package.json 2>/dev/null \
   || echo "playwright-core tidak ditemukan di lokasi yang dikenal — suite akan memasang scratch copy di /tmp/pw bila perlu (catat itu di laporan)"
ls ~/.cache/ms-playwright/ 2>/dev/null || echo "tidak ada ~/.cache/ms-playwright — catat bila Chromium harus diunduh"

# 0.3  Catat identitas tree yang akan diuji (tree ASLI, read-only di sini).
cd ~/workspace/pijar-web-public
sha256sum lib/bridge-shim.ts lib/bridge-shim.min.ts lib/proxy.ts app/page.tsx \
  app/globals.css middleware.ts app/shim.js/route.ts
wc -l lib/bridge-shim.ts
grep -o 'BRIDGE_SHIM_MIN_HASH = "[0-9a-f]*"' lib/bridge-shim.min.ts
```

Nilai acuan saat runbook ditulis (untuk pembanding, BUKAN untuk
dicocokkan buta bila tree sudah berubah sesudahnya):

- `lib/bridge-shim.ts`: **1.497 baris** (sesudah history-back, 2 Des 2026 ~04:10 WIB; sesudah merge R1/R3/R4 1.455, sesudah opsi (c) 1.444, sebelum opsi (c) 1.378, sebelum fake-all 1.331).
- `BRIDGE_SHIM_MIN_HASH`: **`fea6c762c6d0`**; `sha256`
  `lib/bridge-shim.min.ts`:
  `0e50d5431fb4dcda24cdc21134750b0f86830ed959b909099eaa8b7dc8d404c3`
  (hash `5d1668e239ce` sudah tidak berlaku — berubah karena history-back;
  sebelumnya lagi hash opsi (c) `c6e5dfad1b3e`). Minified **22.969 karakter** (`66.139 -> 22.969`, 34,7%).
- Bila hash shim di §0.3 berbeda dari acuan di atas, JANGAN langsung FAIL:
  catat hash aktual + selisih file (`sha256sum` di atas) di laporan dan
  lanjutkan — hash berubah setiap kali shim berubah, dan itulah yang
  diverifikasi ulang oleh suite (tag `/shim.js?v=<hash>` + `immutable`).
  Yang WAJIB sama adalah: hash di `lib/bridge-shim.min.ts` =
  hash yang disajikan header `x-shim-hash` di `/shim.js` saat live
  (dicek suite anti-detect), dan `prebuild` tidak mengubahnya (§1.3).

**Stop di sini bila:** port 3210 sudah dipakai proses yang bukan milikmu
(jangan `pkill`; laporkan pemilik proses ke parent), atau tree asli sedang
di-`build` agen lain (tunggu sampai selesai — salinan staging yang diambil
di tengah build bisa tercampur).

---

## §1. Staging bersih + build dari nol

### 1.1 Salin tree ke staging bersih

```bash
rm -rf ~/workspace/.scratch-pijar-verify-from-zero
mkdir -p ~/workspace/.scratch-pijar-verify-from-zero
cp -a ~/workspace/pijar-web-public/. ~/workspace/.scratch-pijar-verify-from-zero/
cd ~/workspace/.scratch-pijar-verify-from-zero
rm -rf node_modules .next tsconfig.tsbuildinfo
ls -a
```

Yang HARUS TIDAK ADA di staging setelah langkah ini: `node_modules/`,
`.next/`, `tsconfig.tsbuildinfo`. Yang HARUS ADA: `package.json`,
`package-lock.json`, `scripts/`, `lib/`, `app/`, `public/`, `research/`
(`research/` hanya dibaca sebagai bukti, tidak pernah disentuh).

Verifikasi salinan identik dengan tree asli (di luar artefak build):

```bash
cd ~/workspace/pijar-web-public && sha256sum lib/bridge-shim.ts lib/bridge-shim.min.ts \
  lib/proxy.ts app/page.tsx app/globals.css middleware.ts app/shim.js/route.ts \
  > /tmp/verify-from-zero-tree-hashes.txt
cd ~/workspace/.scratch-pijar-verify-from-zero && sha256sum -c /tmp/verify-from-zero-tree-hashes.txt
# Harus: semua OK. Bila ada yang FAILED, salinan rusak — ulangi 1.1, jangan lanjut.
```

### 1.2 `npm ci` (bukan `npm install`)

```bash
cd ~/workspace/.scratch-pijar-verify-from-zero
npm ci 2>&1 | tee /tmp/verify-from-zero-npm-ci.log
echo "npm ci exit: $?"
```

- **Lolos:** exit `0`. (Acuan run sebelumnya: 33 package, ~9 detik.)
- **Gagal:** STOP (§6). Jangan coba `npm install` sebagai pengganti —
  `npm ci` yang gagal berarti `package-lock.json` tidak konsisten dengan
  `package.json`, dan itu temuan, bukan gangguan.

### 1.3 `tsc` + build bersih (prebuild ikut jalan)

```bash
cd ~/workspace/.scratch-pijar-verify-from-zero
npx tsc --noEmit 2>&1 | tee /tmp/verify-from-zero-tsc.log; echo "tsc exit: $?"
npm run build 2>&1 | tee /tmp/verify-from-zero-build.log; echo "build exit: $?"
```

- **Lolos:** `tsc` exit `0`, **0 error**; `npm run build` exit `0`.
- `npm run build` menjalankan `prebuild` dulu
  (`node scripts/minify-shim.cjs`, lihat `package.json`): ia
  meregenerasi `lib/bridge-shim.min.ts` dari `lib/bridge-shim.ts` dan
  meng-assert output ter-parse + semua tripwire marker utuh. Sesudah
  build, ulangi cek hash dan bandingkan dengan §0.3:
  ```bash
  grep -o 'BRIDGE_SHIM_MIN_HASH = "[0-9a-f]*"' lib/bridge-shim.min.ts
  sha256sum lib/bridge-shim.min.ts
  ```
  Hash harus SAMA dengan sebelum build. Bila berubah, artinya file
  minified yang ter-commit drift dari sumber — STOP dan laporkan
  (temuan, bukan untuk diperbaiki diam-diam dengan commit hasil build).
- Catat dari log build: ukuran route `/` (acuan lama: 3,2 kB /
  First Load 106 kB) dan daftar route proxy yang terbangun
  (`/pijar-api/[service]`, `/pijar/api`, `/pijar/auth`, `/pijar/common`,
  `/pijar/portal`, `/pijar/student`). Bila angkanya jauh berbeda, catat
  sebagai observasi di laporan — bukan otomatis FAIL bila build exit 0,
  tapi jangan disembunyikan.

### 1.4 Start server staging (manual, sekali, dibiarkan hidup)

```bash
cd ~/workspace/.scratch-pijar-verify-from-zero
nohup npm start -- -p 3210 > /tmp/verify-from-zero-server.log 2>&1 &
echo $! > /tmp/verify-from-zero-server.pid
# Tunggu sampai 200 (maks 90 detik):
for i in $(seq 1 45); do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3210/ || echo 000)
  [ "$code" = "200" ] && break; sleep 2
done
curl -s -o /dev/null -w 'GET / -> %{http_code}\n' http://localhost:3210/
curl -s -I http://localhost:3210/shim.js | grep -iE 'HTTP/|x-shim-hash|cache-control'
ps -o pid,ppid,cmd -p $(cat /tmp/verify-from-zero-server.pid)
```

- **Lolos:** `GET / -> 200`; `/shim.js` menjawab 200 dengan header
  `x-shim-hash: <hash §0.3>` dan `cache-control` mengandung `immutable`.
- **Gagal:** STOP (§6). Jangan start server di port lain "supaya jalan" —
  semua perintah §3 mengasumsikan port 3210.
- Server ini TETAP HIDUP selama §3 dan §5. Matikan hanya di §7
  (cleanup), dengan PID yang tercatat di atas — jangan `pkill next`.

---

## §2. Situs uji ketat — re-hash sebelum dipakai

Situs ketat sudah berganti versi sekali (v1 → v2, `SCAN-ASESMEN-KETAT.md`
basi). Jangan percaya perilaku kemarin bila byte-nya sudah berubah.

```bash
curl -s https://asesmen-super-ketat.vercel.app/ -o /tmp/verify-from-zero-strict.html
wc -c /tmp/verify-from-zero-strict.html
sha256sum /tmp/verify-from-zero-strict.html
grep -o 'id="dc-size"\|id="strike-pill"\|id="r-viol-list"' /tmp/verify-from-zero-strict.html | sort | uniq -c
```

- **Acuan v2 (1 Des 2026):** 65.164 B,
  sha256 `b00f60268269571a993f045a36a3f48cde1f258ace4f9eaef77bfd64817dc78a`.
- **Bila hash/ukuran sama:** lanjut. Catat hash di laporan.
- **Bila BERBEDA:** STOP dan laporkan ke parent sebelum menjalankan
  suite fake-all / option-c / E2E §5. Situs mungkin naik versi (watchdog,
  poll, atau daftar shortcut berubah) — suite yang ditulis untuk v2 bisa
  memberi hasil yang menyesatkan. Keputusan lanjut/tulis-ulang suite ada
  di parent, bukan di verifikator.

---

## §3. Semua suite, satu per satu, dari nol

Aturan umum tiap suite:

- Jalankan dari direktori staging:
  `cd ~/workspace/.scratch-pijar-verify-from-zero`
- Selalu dengan `--base=http://localhost:3210` (kecuali desktop-scale
  yang juga butuh `--out`, lihat barisnya). Jangan jalankan tanpa
  `--base` — default tiap suite berbeda dan bisa men-start server di
  tree yang salah.
- Selalu simpan log: `node scripts/<suite>.cjs --base=http://localhost:3210 2>&1 | tee /tmp/verify-from-zero-<suite>.log; echo "exit: $?"`
  (perintah persis per suite ada di tabel).
- **Kriteria lolos per suite: jumlah cek = angka "Diharapkan" di tabel
  DAN exit `0` DAN baris akhir `ALL GREEN`** (desktop-scale:
  `HASIL: 50 PASS, 0 FAIL`; proxy-audit: `47/47 checks passed`).
  Angka "Diharapkan" adalah total runtime dari
  `VERIFY-FAKE-ALL-REPORT.md` (275/275) + opsi (c) — BUKAN jumlah
  statis `grep -c 'check('` di file (cek di dalam loop/branch membuat
  total runtime berbeda dari jumlah baris `check(`).
- **Satu FAIL di suite mana pun = STOP (§6).** Jangan lanjut ke suite
  berikutnya "untuk melihat gambaran lengkap". Jangan re-run suite yang
  gagal berkali-kali sampai hijau. Satu-satunya pengecualian: §3.1.

### 3.1 Bila sebuah suite FAIL — aturan retry yang diizinkan (sekali saja)

1. Simpan log gagal apa adanya (jangan ditimpa). Salin ke
   `/tmp/verify-from-zero-<suite>-attempt1.log`.
2. Periksa penyebabnya di log. Dua penyebab lingkungan yang SUDAH
   PERNAH terjadi dan boleh di-retry sekali:
   - Relay ke satu origin menggantung/502 setelah ~60 detik sementara
     `curl` langsung ke origin itu 200 dalam <1 detik (pool relay
     keracunan; pulih hanya dengan restart server).
   - `ERR_TUNNEL_CONNECTION_FAILED` massal ke aset pihak ketiga
     (noise egress sandbox — ini BUKAN penyebab FAIL; suite
     memfilternya. Bila suite FAIL karena ini, itu temuan, bukan noise).
3. Bila penyebabnya salah satu di atas: restart server staging
   (bunuh HANYA PID di `/tmp/verify-from-zero-server.pid`, ulangi §1.4),
   lalu jalankan ulang suite itu SATU kali, log ke
   `/tmp/verify-from-zero-<suite>-attempt2.log`.
4. Bila attempt ke-2 masih FAIL, atau penyebabnya bukan lingkungan:
   STOP (§6). Laporkan KEDUA log. Jangan attempt ke-3.

### 3.2 Tabel suite (urutan wajib)

| # | Suite | Perintah persis (dari staging) | Diharapkan | Yang diuji (ringkas) |
|---|---|---|---|---|
| 1 | anti-detect | `node scripts/test-anti-detect.cjs --base=http://localhost:3210` | **51/51** | Exam delivery via relay + shim pertama di `<head>` (`/shim.js?v=<hash>`, 11 marker tripwire utuh) + probe in-realm + routing portal. |
| 2 | proxy-audit | `node scripts/test-proxy-audit.cjs --base=http://localhost:3210` | **47/47** | Unit `lib/proxy.ts` (stubbed fetch) + live: isolasi cookie P0-1 (tidak ada cookie Pijar bocor ke upstream generik), SSRF bypass → 400, redirect ditulis ulang, header cache, `/s.js` 404. |
| 3 | any-link | `node scripts/test-any-link.cjs --base=http://localhost:3210` | **24/24** | Tab baru: ketik link apa pun di address bar → terbuka di dalam web; + minor fixes. |
| 4 | stay-smooth-hide | `node scripts/test-stay-smooth-hide.cjs --base=http://localhost:3210` | **62/62** | Stay-put (visibility/focus dipalsu, iframe tidak reload), smooth scroll, hide-chrome + FAB, UA desktop spoof, sweep responsif. |
| 5 | desktop-scale | `node scripts/test-desktop-scale.cjs --base=http://localhost:3210 --out=/tmp/verify-from-zero-desktop-shots` | **50/50** | Mode desktop v2: iframe layout 1280 px, `transform: matrix(0.281…)` di 360 px, 0 horizontal overflow, scroll internal, tombol `fixed` bisa diklik, reload memulihkan tab, scale 0.6 di 768 px, tanpa scale di 1920 px. Screenshot ke `--out`. |
| 6 | fake-all-detect | `node scripts/test-fake-all-detect.cjs --base=http://localhost:3210` | **41/41** | Situs ketat v2 di 1280 px: pindah tab ~6 detik, barrage keyboard nyata, klik kanan, drag-seleksi + Ctrl+C (clipboard benar-benar terisi teks soal), `history.back()`, probe idle 120 detik (0 strike resize, ping shim), smoke login Pijar, desktop 360 px. Suite ini TIDAK men-start server — server §1.4 harus sudah hidup, kalau tidak ia langsung FAIL. |
| 7 | option-c | `node scripts/test-option-c.cjs --base=http://localhost:3210` | **23/23** | Opsi (c): (A) desktop 360 px, ujian ketat, tinggalkan tab ~8 detik, soak ≥25 detik — 0 strike, TIDAK diblokir (kegagalan lama: 3/3 → DIBLOKIR t+17,3 dtk); halaman ujian tetap "percaya" fullscreen via spoof. (B) Situs generik (example.com) TETAP fullscreen benaran (outer `fullscreenElement` = iframe). (C) Regresi 1280 px. (D) Login Pijar 200 + form. (E) Exam shell `/pijar-api/exam` 200 + bundle JS 200. |

**Total gate: 51 + 47 + 24 + 62 + 50 + 41 + 23 = 298 cek.**

Catatan hitung opsi (c): file berisi 24 situs `check(` statis, tetapi
cek `B2` punya dua cabang yang saling eksklusif (frame tidak ditemukan
vs ditemukan) dan hanya satu yang dieksekusi per run — total runtime
bila semua jalur berjalan penuh adalah **23**. Bila total yang tampil
bukan 23 (mis. 22 karena `B3`/`B4` terlewat saat frame generik gagal),
itu BUKAN "23 kurang 1 yang bisa diabaikan" — laporkan total aktual +
cek mana yang tidak tereksekusi, dan ikuti §6.

Catatan durasi (jangan membunuh suite yang lambat):

- Fetch relay pertama ke satu origin bisa ~25 detik (egress proxy
  CONNECT + Vercel edge); fetch berikutnya memakai pool hangat dan cepat.
- `test-fake-all-detect.cjs` mengandung probe idle **120 detik** tanpa
  aktivitas (bagian F) — total run-nya bermenit-menit. Itu disengaja.
- `test-option-c.cjs` mengandung soak **≥25 detik** (bagian A).
- Jangan menetapkan timeout shell yang lebih pendek dari suite.

**Di luar gate ini (JANGAN dijalankan sebagai pengganti/pelengkap):**
`scripts/test-perf-bug.cjs` (18 cek, melawan dev server `--base`
default `3212`) adalah gate ronde perf+bug terpisah, bukan bagian dari
verifikasi-dari-nol ini. `scripts/measure-smooth.cjs` hanya alat ukur,
bukan gate. Jangan menjalankan keduanya untuk "menambah" angka.

---

## §4. Cek cepat HTTP (setelah §3 hijau — 2 menit, jangan dilewati)

```bash
BASE=http://localhost:3210
curl -s -o /dev/null -w 'GET / -> %{http_code}\n' $BASE/
curl -s -o /dev/null -w 'GET /shim.js -> %{http_code}\n' $BASE/shim.js
curl -s $BASE/ | head -c 300; echo
# HTML login via proxy harus ramping (~1.065 B, bukan ~58.364 B pra-R2):
curl -s $BASE/smaspergcikinijakarta/login -o /tmp/verify-from-zero-login.html -w 'login HTML: %{size_download} B, %{http_code}\n'
```

- **Lolos:** `/` 200, `/shim.js` 200, HTML login ~1.065 B
  (toleransi: orde kilobyte, bukan puluhan KB — bila kembali ~58 KB,
  delivery shim eksternal rusak; STOP).
- Bila ada yang aneh di sini padahal §3 hijau, laporkan sebagai temuan
  dan STOP — jangan lanjut ke §5.

---

## §5. Uji E2E manual dari nol (Playwright, di staging — WAJIB, tidak boleh diganti suite §3)

Alasan bagian ini ada: suite otomatis membuktikan tiap mekanisme
sendiri-sendiri; bagian ini membuktikan **alur pengguna utuh** dalam
satu sesi browser yang sama, dari nol, tanpa asumsi. Jalankan dengan
Playwright Chromium (headless boleh; bila tersedia, ulangi sekali di
headed/live-browser untuk keyakinan visual — catat mana yang dipakai).

**Setup sesi E2E (sekali di awal §5):**

- Browser: Chromium via `playwright-core` (sama seperti suite).
- Dua konteks: (i) desktop 1280×720 untuk E1–E2, E5–E8;
  (ii) HP 360×800 (`hasTouch: true`, UA Android Chrome 131) untuk
  E3–E4. Jangan mencampur viewport di tengah skenario.
- Permissions konteks: `clipboard-read`, `clipboard-write`.
- Kumpulkan `console` error + `pageerror` sepanjang sesi; di akhir,
  0 page error dan 0 console error yang cocok pola
  `visibility|userAgent|__pijar|chrome-hidden|chrome-fab|bridge|shim|relay|RangeError|Maximum call stack`.
  Console error `ERR_TUNNEL_CONNECTION_FAILED` ke aset pihak ketiga
  adalah noise egress sandbox yang sudah dikenal — catat jumlahnya,
  jangan jadikan FAIL, jangan juga disembunyikan.
- Semua langkah memakai server staging `http://localhost:3210`.
  DILARANG memakai URL live Vercel di bagian ini (egress Playwright
  ke live diblokir; hasil live bukan bagian runbook ini).
- Bila langkah mana pun gagal, STOP di langkah itu (§6) — jangan
  "loncat" ke langkah berikutnya.

### E1. Buka web → login Pijar tampil

1. Buka `http://localhost:3210/` (1280×720).
2. Tunggu iframe pertama tampil; di dalam iframe, tunggu
   `form input[name="username"]` (timeout 60 detik).

- **Lolos:** form login Pijar tampil (input username + password
  terlihat). Tidak ada kredensial yang diisi/dikirim.
- Ketik dummy `ujianti` di username → nilai terbaca `ujianti`;
  Ctrl+A, Ctrl+C, kosongkan, Ctrl+V → nilai kembali `ujianti`
  (round-trip salin/tempel di input login).

### E2. Tab baru — link apa pun

1. Dari menu (titik tiga) pilih **Tab baru**.
2. Di address bar ketik `wikipedia.org/wiki/Indonesia`, Enter.
   Tunggu artikel termuat (`#firstHeading`, timeout 90 detik —
   fetch relay pertama bisa lambat, lihat §3.2).
3. Kembali ke tab Pijar lewat tab switcher; lalu kembali lagi ke tab
   Wikipedia.

- **Lolos:** artikel Wikipedia tampil di dalam web (bukan tab browser
  baru); tab Pijar masih di halaman login (tidak reload, tidak
  kehilangan state); pindah tab bolak-balik tidak me-refresh halaman
  mana pun (marker/posisi scroll bertahan).

### E3. Mode desktop 360 px

1. Konteks HP 360×800. Buka `http://localhost:3210/`, tunggu login.
2. Buka menu, baca toggle `[data-testid="desktop-mode-toggle"]`.

- **Lolos:** mode desktop **ON** (default): `aria-pressed="true"`,
  badge `DESKTOP` terlihat; `transform` frame dimulai
  `matrix(0.281…)` (≈ 360/1280); `document.documentElement.scrollWidth
  ≤ 360` (0 horizontal overflow); lebar stage + iframe tepat 360 px;
  konten di dalam iframe tetap layout 1280 px
  (`innerWidth` iframe = 1280).

### E4. Asesmen situs uji — mulai, tinggalkan tab, kembali, 0 pelanggaran (skenario opsi (c))

Ini skenario yang dulu gagal total sebelum opsi (c). Ulangi penuh di
360 px, mode desktop ON:

1. Di address bar ketik `https://asesmen-super-ketat.vercel.app/`,
   Enter. Tunggu `#input-nama` (timeout 60 detik; percobaan ulang
   address bar maks 5× bila belum mendarat).
2. Isi nama `Tes`, klik **Mulai**. Tunggu layar ujian + timer berdetak.
   Catat baseline: pill strike `0 / 3`, `innerWidth`/`innerHeight`
   iframe, nilai timer.
3. Buka tab browser baru (`about:blank`), jadikan depan, diam **~8
   detik** (lebih lama dari skenario live ~6 detik).
4. Kembali ke tab web Pijar, tutup tab `about:blank`.
5. Diam dan amati sampai **≥25 detik sejak ujian mulai** (soak;
   sampling tiap 2 detik: pill, chip ukuran, `innerWidth`/`innerHeight`).

- **Lolos (SEMUA harus terpenuhi):** ujian masih berjalan (layar ujian
  terlihat, layar hasil TIDAK terlihat); pill tetap **`0 / 3`**;
  chip ukuran tetap **`stabil`**; drift `innerWidth`/`innerHeight`
  dari baseline **< 80 px DAN < 25%** (ambang strike poll situs:
  butuh keduanya); timer terus berjalan (nilai berubah dari baseline);
  TIDAK ada banner DIBLOKIR. (Kegagalan lama yang harus TIDAK
  terulang: 3/3 strike → DIBLOKIR t+17,3 dtk karena `innerHeight`
  2.670 → 800 saat fullscreen keluar.)
- Catatan: halaman ujian harus tetap "percaya" dirinya fullscreen
  (`document.fullscreenElement` non-null di dalam realm ujian) —
  itu separuh lain opsi (c). Bila ragu, baca nilainya dari dalam frame
  ujian, bukan dari halaman luar (yang tidak di-spoof).

### E5. Shortcut laptop (di ujian yang sama, sesudah E4)

Dengan ujian E4 masih berjalan, fokus ke teks soal (`#q-text`), lalu
tekan satu per satu dengan jeda ~1 detik (watchdog situs berdetak
1 detik — strike akan muncul dalam jendela ini bila ada):

`Ctrl+C`, `Ctrl+V`, `Ctrl+F`, `F12`, `Ctrl+Shift+I`, `PrintScreen`,
`Ctrl+P`, `Ctrl+U`, lalu `Ctrl+T` (tab browser baru benar-benar
terbuka), tutup tab baru itu, kembali ke ujian.

- **Lolos:** setelah tiap tombol: pill tetap `0 / 3`, ujian masih
  berjalan, URL halaman luar tetap di staging. (Dikecualikan — JANGAN
  diuji di sini: `F5` / `Ctrl+R` / `Ctrl+W`. Keypress-nya
  disembunyikan shim, tapi aksi browser — reload/tutup tab — tetap
  terjadi, sehingga "0 pelanggaran" tidak bisa diobservasi sesudahnya.
  Itu batas yang sudah diakui, bukan celah yang dilewati diam-diam.)

### E6. Paksa salin teks (di ujian yang sama)

1. Drag-seleksi teks soal (`#q-text`, seret mouse dari awal ke akhir
   teks).
2. Kosongkan clipboard dulu (`navigator.clipboard.writeText("")` dari
   dalam frame ujian), lalu tekan `Ctrl+C` sungguhan.
3. Baca clipboard (`navigator.clipboard.readText()` dari dalam frame).

- **Lolos:** seleksi benar-benar terjadi (teks terseleksi > 10 karakter);
  clipboard berisi teks soal asli (> 10 karakter, cocok dengan
  `#q-text`); pill tetap `0 / 3`; ujian masih berjalan.

### E7. Hide-chrome (di tab Pijar, sesudah ujian selesai/ditinggalkan)

1. Kembali ke tab Pijar (login). Sembunyikan Chrome UI (kontrol hide
   di web).
2. Periksa: toolbar hilang, FAB muncul; iframe memenuhi viewport
   (1280×719 vs viewport 1280×720 — selisih 1 px karena rounding,
   diterima).
3. Klik FAB (atau tekan `Escape`) → toolbar kembali, FAB hilang.

- **Lolos:** toolbar hilang lalu kembali; iframe **tidak di-unmount**
  selama hide/restore (marker `window` di iframe bertahan, halaman
  login tidak reload); tidak ada refresh halaman.

### E8. Pindah tab tanpa refresh (penutup alur)

1. Di konteks 1280×720, mulai ujian ketat baru (nama `Tes`) ATAU pakai
   tab Pijar login — pilih SATU dan catat yang dipakai; kriteria di
   bawah berlaku untuk keduanya.
2. Buka tab browser baru `about:blank`, diam **~6 detik**, kembali ke
   tab web Pijar.

- **Lolos:** halaman masih di tempatnya (ujian masih berjalan dengan
  timer yang maju, atau login masih tampil); pill `0 / 3` (bila ujian);
  TIDAK ada reload (marker iframe bertahan, posisi/scroll tidak reset).

### Yang TIDAK diuji di §5 (batas jujur — bukan dilewati diam-diam)

- Login akun Pijar asli / sesi pasca-login / ujian Pijar nyata
  (butuh kredensial user; di luar runbook ini).
- HP fisik / sentuhan jari sungguhan (long-press 550 ms hanya
  terkonfirmasi via CDP touch-hold; runbook ini laptop-only).
- Idle penuh 150 detik sampai batas strike situs (probe suite hanya
  120 detik; ping shim ~45 detik membuat strike tidak terpicu menurut
  inferensi — bukan observasi langsung).
- Verifikasi live di Vercel (bukan bagian runbook staging ini).

---

## §6. Format laporan + aturan STOP

### 6.1 Aturan STOP (mengikat)

- **Satu FAIL di bagian mana pun (§1, §3, §4, §5) = STOP.**
  Jangan lanjut ke bagian berikutnya. Jangan push. Jangan deploy.
  Jangan edit kode/tes untuk meloloskan cek. Jangan re-run berulang
  sampai hijau (satu retry lingkungan di §3.1 adalah satu-satunya
  pengecualian, dan kedua attempt harus dilaporkan).
- Simpan semua log apa adanya. Jangan menimpa log gagal dengan log
  retry. Jangan menghapus staging sebelum parent memutuskan
  (staging adalah barang bukti).
- Bila yang gagal adalah cek yang SUDAH PERNAH diperbarui karena basi
  (mis. asersi marker inline vs delivery `/shim.js` eksternal), jangan
  perbarui cek itu sendiri — laporkan sebagai "cek vs delivery tidak
  cocok" dan tunggu keputusan parent.

### 6.2 Tabel hasil (isi di `VERIFY-FROM-ZERO-REPORT.md`)

```markdown
# VERIFY-FROM-ZERO — Laporan hasil

- Tanggal/jam (WIB):
- Agen verifikasi:
- Tree yang diuji: <hash file §0.3 + BRIDGE_SHIM_MIN_HASH>
- Staging: ~/workspace/.scratch-pijar-verify-from-zero, port 3210
- Situs ketat: <ukuran + sha256 §2> (v2 = 65.164 B, b00f6026…dc78a)

## Gate

| Suite | Hasil | Log |
|---|---|---|
| test-anti-detect.cjs | __/51 | /tmp/verify-from-zero-test-anti-detect.log |
| test-proxy-audit.cjs | __/47 | /tmp/verify-from-zero-test-proxy-audit.log |
| test-any-link.cjs | __/24 | /tmp/verify-from-zero-test-any-link.log |
| test-stay-smooth-hide.cjs | __/62 | /tmp/verify-from-zero-test-stay-smooth-hide.log |
| test-desktop-scale.cjs | __/50 | /tmp/verify-from-zero-test-desktop-scale.log |
| test-fake-all-detect.cjs | __/41 | /tmp/verify-from-zero-test-fake-all-detect.log |
| test-option-c.cjs | __/23 | /tmp/verify-from-zero-test-option-c.log |
| **Total** | **__/298** | |

## Build dari nol

- npm ci: exit __ (log: …)
- tsc --noEmit: exit __, __ error
- npm run build: exit __ (route / __ kB, First Load __ kB)
- Hash shim sebelum vs sesudah build: <sama/berbeda + nilai>

## E2E manual (§5)

| Langkah | Hasil | Bukti (pill/timer/nilai yang diamati) |
|---|---|---|
| E1 login tampil + round-trip salin/tempel | PASS/FAIL | |
| E2 tab baru link apa pun | PASS/FAIL | |
| E3 desktop 360 px | PASS/FAIL | transform=…, scrollWidth=… |
| E4 asesmen 360 px, tinggalkan ~8 dtk, soak ≥25 dtk | PASS/FAIL | pill=…/3, timer …→…, inner …→… |
| E5 shortcut laptop | PASS/FAIL | |
| E6 paksa salin teks | PASS/FAIL | clipboard=… |
| E7 hide-chrome | PASS/FAIL | |
| E8 pindah tab tanpa refresh | PASS/FAIL | |

## Batas yang diakui

- <salin dari §5 "Yang TIDAK diuji", bila ada yang relevan>

## Keputusan

- LULUS (298/298 + E1–E8 PASS) — siap push + verifikasi live, ATAU
- GAGAL — berhenti di <bagian/cek>, <nama cek + detail>, log <path>
```

### 6.3 Laporan gagal (bila STOP)

Sertakan: (a) bagian + nama cek persis seperti di log (`FAIL …`),
(b) detail cek + 20 baris log terakhir di sekitarnya,
(c) apakah retry §3.1 sudah dipakai dan hasilnya,
(d) apakah staging + server masih hidup (PID) untuk pemeriksaan ulang.
Jangan menulis kesimpulan akar masalah yang tidak didukung log —
tulis yang teramati, dan bedakan dari dugaan.

---

## §7. Cleanup (hanya sesudah laporan §6 ditulis)

```bash
# Matikan HANYA server staging milik run ini:
kill $(cat /tmp/verify-from-zero-server.pid) 2>/dev/null
sleep 2
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3210/ || echo "port 3210 bebas lagi"
# Staging JANGAN langsung dihapus bila hasilnya GAGAL — biarkan untuk
# pemeriksaan ulang sampai parent memutuskan. Bila hasilnya LULUS dan
# parent sudah menerima laporan, boleh dihapus:
# rm -rf ~/workspace/.scratch-pijar-verify-from-zero
```

Jangan menghapus `/tmp/verify-from-zero-*.log` — log adalah bukti
verifikasi dan dirujuk laporan.

---

## Lampiran — dari mana angka-angka runbook ini berasal

- Jumlah cek per suite: `VERIFY-FAKE-ALL-REPORT.md`
  (275/275: 51 + 24 + 62 + 50 + 47 + 41) + `scripts/test-option-c.cjs`
  (23 runtime; lihat catatan hitung §3.2).
- Pola staging bersih (`npm ci` + build + `tsc`, salinan tanpa
  `node_modules`/`.next`): `VERIFY-STAGING-REPORT.md` §1.
- Perilaku server tiap suite (siapa yang men-start server, siapa yang
  tidak): header tiap file `scripts/test-*.cjs`.
- Lubang yang ditutup opsi (c) (360 px, `innerHeight` 2.670 → 800,
  3/3 strike, DIBLOKIR t+17,3 dtk) + batas idle 150 dtk / F5 / Ctrl+R /
  Ctrl+W / long-press fisik / login asli: `VERIFY-FAKE-ALL-REPORT.md`
  §4–§5, §10 dan `FIX-OPTION-C-WORKER.md`.
- Detail opsi (c) (`isExamPage()`: relay base persis `/pijar-api/exam`
  atau `/web/asesmen-super-ketat.vercel.app`; hold native hanya di
  halaman ujian; situs generik tetap fullscreen benaran):
  `FIX-OPTION-C-WORKER.md`.
