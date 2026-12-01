# Verifikasi Staging — Perbaikan Pijar Web (Stay / Smooth / Hide-Chrome + Mode Desktop)

Tanggal: 1 Des 2026, ~15:30 WIB. Verifier independen, dari NOL di salinan staging bersih.
Tidak ada push. Tidak ada perubahan pada source di `~/workspace/pijar-web-public`
(satu-satunya file yang ditulis verifier ke repo itu adalah laporan ini).

## VERDICT: LULUS — siap push

Semua klaim pekerja terkonfirmasi oleh pengujian ulang independen dari staging
bersih. Satu catatan kejujuran (bukan blocker): bukti "tanpa refetch API" adalah
0 → 0 karena halaman login memang tidak mengeluarkan request API Pijar sama
sekali dalam keadaan diam — lihat §5.

## 1. Salinan staging bersih + build dari nol

- Staging: `~/workspace/pijar-web-public-staging-verify` — salinan source tanpa
  `node_modules`, `.next`, `tsconfig.tsbuildinfo`.
- `npm ci` — **exit 0** (33 packages, 9 detik).
- `npm run build` — **exit 0**. Route `/` 3.2 kB / First Load 106 kB — sama
  persis dengan klaim pekerja. Semua route proxy terbangun
  (`/pijar-api/[service]`, `/pijar/api`, `/pijar/auth`, `/pijar/common`,
  `/pijar/portal`, `/pijar/student`).
- `npx tsc --noEmit` — **exit 0, 0 error**.
- Playwright/Chromium: sudah terpasang di VM — `playwright-core` 1.65.1 di
  `mainbareng/node_modules`, Chromium 1255 di `~/.cache/ms-playwright`.
  Tidak ada instalasi baru yang diperlukan.

## 2. Gate Playwright — dijalankan ulang dari staging: 62/62 PASS, exit 0

Perintah: `node scripts/test-stay-smooth-hide.cjs --base=http://localhost:3000`
(lawan `npm start` staging). Log lengkap: `/tmp/verify-gate-run.log`.
Hasil per kelompok:

| Kelompok | Hasil |
|---|---|
| Login form tampil via proxy (username + password, tanpa kredensial) | PASS |
| Fitur 1 stay-put: `visibilityState="visible"`, `hidden=false`, `hasFocus()=true` di dalam iframe | PASS |
| Listener `visibilitychange` / `focus` / `blur` window: 0 kali terpanggil saat event disintesis; focus input username tetap jalan (1 kali) | PASS |
| Tanpa refetch API saat tab di-background + kembali: API 0 → 0; marker iframe bertahan (`alive-…`); iframe tetap `visible` saat tab di-background | PASS (dengan catatan §5) |
| Mode desktop ON: UA `Chrome/131 … Windows NT 10.0`, platform `Win32`, `userAgentData.mobile=false`, `innerWidth` iframe 1280; UA halaman luar tidak terpalsukan | PASS |
| Toggle desktop OFF: UA kembali ke UA Chromium asli (tanpa `Windows NT`), URL tetap `/smaspergcikinijakarta/login` | PASS |
| Toggle desktop ON lagi: UA desktop pulih | PASS |
| Fitur 2 smooth: `scroll-behavior: smooth`, `overscroll-behavior: contain`, tanpa overflow horizontal di 1280 | PASS |
| Fitur 3 hide-chrome 1280×720: toolbar hilang, iframe 1280×719 vs viewport 1280×720 (selisih 1px, rounding — sama seperti klaim), FAB muncul, klik FAB → toolbar kembali, marker iframe bertahan (tidak di-unmount) | PASS |
| Address bar: submit alamat → form login tetap tampil | PASS |
| Mobile 390×844 (touch): tanpa overflow, hide via tap → iframe 390×843 penuh, FAB tap → toolbar kembali | PASS |
| Sweep responsif 360×800 (touch, UA Android), 768×1024 (touch, UA iPad), 1280×720, 1920×1080: tanpa overflow horizontal, toolbar muat, hide-toggle terjangkau, hide isi viewport, FAB muncul + restore, address bar terlihat + bisa diedit | PASS semua (8 checks × 4 ukuran) |
| 0 page error di semua run; 0 console error yang cocok dengan kode perubahan | PASS |

## 3. Probe tambahan verifier (di luar skrip pekerja): Escape + sumber console error

Probe sendiri: `/tmp/verify-escape-probe.cjs` (Playwright, lawan server staging).
Hasil — **ESCAPE-TEST PASS**:

- Setelah hide: toolbar tidak terlihat, FAB muncul.
- Setelah tekan `Escape`: toolbar kembali terlihat (tinggi > 30px), FAB hilang,
  marker `window` iframe bertahan (`esc-…` — iframe tidak di-unmount).
- URL terlihat iframe: `http://localhost:3000/smaspergcikinijakarta/login` —
  **tidak mengandung `__pijar_desktop`** (param internal benar-benar di-strip
  dari URL terlihat, sesuai klaim).

Sumber console error (probe `requestfailed` independen, bukan dari log pekerja):

- `edu-pijar-sekolah-images-public-prod.oss-ap-southeast-5.aliyuncs.com`: 8×
  per pemuatan halaman.
- `apis.google.com`: 1× per pemuatan halaman.
- Total 72 console error `ERR_TUNNEL_CONNECTION_FAILED` di run gate =
  9 gagal × 8 pemuatan halaman — persis cocok dengan klaim pekerja.
  Keduanya host pihak ketiga yang dimuat langsung browser di luar proxy;
  Chromium VM tidak memakai egress proxy → gagal di sandbox. Noise
  lingkungan, bukan dari perubahan ini. 0 error terkait
  visibility / userAgent / `__pijar` / chrome-hidden / shim.

## 4. Daftar file berubah — terkonfirmasi vs remote HEAD main 2345301

Remote HEAD terkonfirmasi: commit `23453014b3d7ce2d34562c2e3cfe139ae2662971`
("docs: README, build/research/deploy reports + Pijar bundle evidence",
2026-12-01T06:02:37Z). Perbandingan via git blob SHA lokal
(`git hash-object`) vs tree remote (`api.github.com/.../git/trees/main`,
`truncated: false`, 34 blob).

| File | Status | Cocok klaim? |
|---|---|---|
| `lib/bridge-shim.ts` | BERUBAH (SHA lokal `d9e0aec9` vs remote `8f924ac7`) | Ya |
| `lib/proxy.ts` | BERUBAH (lokal `ef15aa97` vs remote `1afac226`) | Ya |
| `app/page.tsx` | BERUBAH (lokal `4789a1fc` vs remote `32b95989`) | Ya |
| `app/globals.css` | BERUBAH (lokal `b813ff13` vs remote `d18853aa`) | Ya |
| `scripts/test-stay-smooth-hide.cjs` | BARU | Ya |
| `FIX-STAY-SMOOTH-HIDE-WORKER.md` | BARU (laporan pekerja) | Ya |
| `tsconfig.tsbuildinfo` | BARU — artefak `tsc`, bukan kode; pekerja sudah mengungkapkannya | Ya (diungkap) |
| `package.json`, `package-lock.json` | TIDAK BERUBAH | Ya (klaim "tidak diubah" benar) |
| 30 file lain | Identik dengan remote | — |
| File dihapus | 0 | — |

**Tidak ada file lain yang berubah. Tidak ada file yang diklaim berubah ternyata tidak.**

## 5. `research/` tidak disentuh — TERKONFIRMASI

Semua 10 file di `research/` SHA-nya identik dengan remote HEAD main 2345301:

- `main.1.23.3.js` `2d0aea27…`, `login.html` `cf195690…`, `main.css` `e65bbc6f…`,
  `chunk-1916.js` `4ae84417…`, `chunk-4293.js` `1322dea5…`,
  `chunk-4692.js` `11a36b1e…`, `chunk-4861.js` `cec9df68…`,
  `chunk-9380.js` `2f6627f2…`, `chunk-9460.js` `07996c24…`,
  `chunk-9620.js` `f66d9d6e…`.

## 6. Grep kredensial pada file berubah — BERSIH

Pola `api_key|password|token|secret|nomor peserta|0085712185|bearer|credential`
pada `lib/bridge-shim.ts`, `lib/proxy.ts`, `app/page.tsx`, `app/globals.css`,
`scripts/test-stay-smooth-hide.cjs`, `FIX-STAY-SMOOTH-HIDE-WORKER.md`:
hanya temuan jinak — nama cookie `ps_rf`/`ps_exprf` di komentar,
`credentials: req.credentials` (pass-through fetch API),
header `access-control-allow-credentials`, dan komentar "No real credentials".
**Tidak ada api key, password, token, secret, atau nomor peserta.**
Tidak ada kredensial yang dipakai selama pengujian (form login hanya dicek
tampil, tidak pernah diisi/dikirim).

## 7. Catatan kejujuran / batas verifikasi (bukan blocker)

1. **Bukti "tanpa refetch API" adalah 0 → 0.** Counter request XHR/fetch
   Pijar di halaman login adalah 0 sebelum tab disembunyikan dan 0 sesudahnya
   — halaman login memang tidak mengeluarkan request API Pijar dalam keadaan
   diam. Jadi yang terbukti kuat adalah: listener diblokir (probe 0 kali),
   nilai visibility dipalsukan, dan iframe tidak reload (marker bertahan
   melewati perpindahan tab nyata). Klaim "tanpa refetch" di halaman
   pasca-login (yang memang memanggil API) belum bisa dibuktikan tanpa akun
   — sama seperti batas yang sudah diakui pekerja.
2. Tinggi iframe saat hide 719px vs viewport 720px (rounding 1px) —
   ter-reproduksi, tidak terlihat, sesuai klaim pekerja.
3. Login akun asli, sesi pasca-login, dan perangkat fisik tetap belum teruji
   (di luar batas tugas ini; butuh user).
4. Server staging sudah dimatikan setelah pengujian
   (`curl localhost:3000` → connection refused). Salinan staging masih ada di
   `~/workspace/pijar-web-public-staging-verify` untuk pemeriksaan ulang bila
   perlu; source asli tidak disentuh.
