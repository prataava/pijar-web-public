# VERIFY-FROM-ZERO — Laporan hasil RUN 3 (STOP di suite 6)

- Tanggal/jam (WIB): 2 Des 2026, ~05:49–06:05 WIB (deadline user 07:00 WIB)
- Agen verifikasi: subagent verifikasi dari-nol (depth 2)
- Tree yang diuji: `~/workspace/pijar-web-public` (tanpa `.git`), shim
  `lib/bridge-shim.ts` 1.497 baris, `BRIDGE_SHIM_MIN_HASH = fea6c762c6d0`,
  `sha256 lib/bridge-shim.min.ts = 0e50d5431fb4dcda24cdc21134750b0f86830ed959b909099eaa8b7dc8d404c3`
  (cocok dengan manifest §1b; shim TIDAK berubah)
- Staging: `~/workspace/.scratch-pijar-verify-from-zero`, port **3210**,
  server `next-server` PID **16235** (launcher npm PID 16218) — MASIH HIDUP
  untuk pemeriksaan ulang, jangan dihapus sebelum parent memutuskan.
  Server lama port 3230 (PID 15474) TIDAK disentuh, masih hidup.
- Situs ketat: v3, **83.352 B**,
  sha256 `cc6eeb71941f296092760db0c3d9d93efa87e97a32bb38d937045725a951a5bc`
  (cocok dengan target yang disetujui user opsi (a); BUKAN v2 runbook)

## Keputusan: GAGAL — STOP di suite 6 (§I G3–G8)

Gate TIDAK hijau. Jangan push batch 1. Suite 7 (option-c) dan 8 (perf-bug)
serta §4/§5 TIDAK dijalankan, sesuai aturan satu FAIL = STOP.

## Gate (yang sudah dijalankan)

| Suite | Hasil | Log |
|---|---|---|
| test-anti-detect.cjs | **51/51** | /tmp/verify-from-zero-test-anti-detect.log |
| test-proxy-audit.cjs | **47/47** | /tmp/verify-from-zero-test-proxy-audit.log |
| test-any-link.cjs | **24/24** | /tmp/verify-from-zero-test-any-link.log |
| test-stay-smooth-hide.cjs | **62/62** | /tmp/verify-from-zero-test-stay-smooth-hide.log |
| test-desktop-scale.cjs | **50/50** | /tmp/verify-from-zero-test-desktop-scale.log |
| test-fake-all-detect.cjs | **44/50 — 6 FAIL (G3–G8)** | /tmp/verify-from-zero-test-fake-all-detect.log |
| test-option-c.cjs | TIDAK DIJALANKAN (STOP) | — |
| test-perf-bug.cjs | TIDAK DIJALANKAN (STOP) | — |
| **Dijalankan** | **278/284** | |

Catatan hitung: suite fake-all v3 menampilkan total runtime **50** cek
(44 PASS + 6 FAIL), bukan 51 seperti perkiraan tugas. Selisih 1 cek:
G2 tercatat sebagai PASS "designed-but-skipped" (lihat bawah) —
total gate 325 dari tugas menjadi 324 bila memakai total runtime aktual
(51+47+24+62+50+50+23+17 = 324).

## Build dari nol

- Salinan staging: `cp -r --no-preserve=ownership` (catatan: `cp -a` gagal
  preserve ownership di VM ini — isi salinan tetap identik, dibuktikan
  `sha256sum -c` 7/7 OK untuk file kunci).
- npm ci: exit **0** (44 packages, 17 dtk).
- tsc --noEmit: exit **0**, 0 error.
- npm run build: exit **0**; prebuild regenerasi shim 66.139 → 22.969 karakter,
  hash `fea6c762c6d0`, marker 27/27 OK; hash shim sebelum vs sesudah build
  SAMA. Route `/` 5,24 kB / First Load 108 kB (acuan runbook lama 3,2/106 —
  observasi, bukan FAIL). Route proxy lengkap
  (`/pijar-api/[service]`, `/pijar/api`, `/pijar/auth`, `/pijar/common`,
  `/pijar/portal`, `/pijar/student`, `/web/[...parts]`, `/shim.js`).
- Server staging: `GET / -> 200`, `/shim.js` 200,
  `x-shim-hash: fea6c762c6d0`, `cache-control: public, max-age=31536000, immutable`.

## Manifest

`PUSH-MANIFEST-OPTION-C-DRAFT.md` SUDAH diperbarui sebelum gate (§1c baru,
2 Des ~05:50 WIB) dan kini AKURAT:

- `lib/proxy.ts` (perbaikan relay): 52.346 B → **56.490 B**,
  sha `0255466e…` → **`6c77f5a0…`** — satu-satunya file kode yang berubah
  sejak §1b.
- `scripts/test-option-c.cjs` (v3): sha `46fdaf62…` → **`1730c0ed…`** (32.335 B).
- `scripts/test-fake-all-detect.cjs` (v3): **`f733c408…`** (52.685 B).
- Baru di luar batch 1: `BATCH2-MERGE-REPORT.md` + `BATCH2-MERGE.diff`
  (agen merge batch 2; patch BELUM di-apply, tree utama tidak diubah).
- Shim, `app/page.tsx`, `middleware.ts`, `next.config.ts`,
  `app/web/[...parts]/route.ts`, `app/globals.css`: sha cocok dengan §1b.
- File laporan ini (`VERIFY-FROM-ZERO-REPORT-3.md`) adalah file baru di tree,
  belum masuk manifest — tambahkan ke Batch 6 saat finalisasi.

## Suite 6 — yang lolos (penting: A1 semalam kini LOLOS)

Semua bagian inti anti-detect v3 HIJAU, termasuk yang dulu FATAL:

- **A1 LOLOS** — situs ketat termuat via address bar + ujian mulai
  (pill `Percobaan diblokir: 0 / 3`, timer 14:56). Ini cek yang menggagalkan
  run 1/2 (relay 502/menggantung) — perbaikan relay bekerja.
- A2–A6, B (10 shortcut keyboard nyata), C (klik kanan), D (drag-seleksi +
  Ctrl+C mengisi clipboard teks soal asli), E (history.back()), F (probe
  idle 120 dtk: 0 strike, chip ukuran `stabil`, inner 1280x663 konstan,
  ping idle shim terpicu), G (P1–P3 login Pijar + salin/tempel),
  H1–H5 (desktop 360 px, matrix 0.28125, 0 overflow), G1 (fs gate lolos
  via opsi (c), chip `Layar penuh: aktif`, tanpa fallback).
- 0 page error; console error hanya noise `ERR_TUNNEL_CONNECTION_FAILED`
  (9×, aset pihak ketiga — sudah dikenal, bukan FAIL).

## Suite 6 — yang GAGAL (§I G3–G8, semua satu akar)

```
FAIL  G3. 3 strikes -> isolation: #screen-locked visible, #screen-result hidden, #iso-strikes reads '3 percobaan'
      — no running exam to strike (G2 produced none and the recovery start failed)
FAIL  G8. isolation does NOT survive reload: address-bar reload shows a fresh start screen (#input-nama visible, #screen-locked hidden)
      — inputNamaVisible=false lockedVisible=false examVisible=true resultVisible=false
FAIL  G4. wrong PIN: still locked, #err-unlock shown
      — restart for the second isolation failed: start screen #input-nama never appeared
FAIL  G5. correct PIN (1234): result shown, isolation gone, blocked banner + trail record the wrong PIN and the unlock
      — restart for the second isolation failed: start screen #input-nama never appeared
FAIL  G6. copy report: clipboard starts with 'LAPORAN PENGAWAS — ASESMEN SUPER KETAT' and contains 'DIBLOKIR'
      — restart for the second isolation failed: start screen #input-nama never appeared
FAIL  G7. download report: file 'laporan-pengawas-tes.txt' arrives via the relay and holds the supervisor report
      — restart for the second isolation failed: start screen #input-nama never appeared
```

Juga relevan (PASS tapi dilewati):

```
PASS  G2. gate fallback ... (designed-but-skipped)
      — SKIPPED — start screen #input-nama never appeared, so the gate could not be exercised
```

### Rantai kejadian (dari log + kode `scripts/test-fake-all-detect.cjs`)

1. §I mulai dengan `startExam(pageI, "I")` — BERHASIL, G1 PASS
   (ujian G1 masih berjalan, pill 0/3).
2. G2 (`testGateFallback`, baris ~382): navigasi address bar ke URL ketat
   yang sama (maks 5×, `waitIframeUrl` 45 dtk) — situs termuat, TAPI
   `#input-nama` tidak pernah muncul dalam 60 dtk. Penyebab yang teramati:
   tab masih menampilkan ujian G1 yang sedang berjalan (layar ujian,
   bukan layar awal), sehingga `#input-nama` (hanya ada di layar awal)
   tidak ada. G2 dicatat PASS "designed-but-skipped" oleh tes itu sendiri.
3. Recovery `startExam(pageI, "I-g2recover")` gagal dengan detail yang sama
   (`start screen #input-nama never appeared`) — tab tetap di ujian G1.
4. G3 FAIL: tidak ada handle ujian segar untuk di-strike
   (`examForG3` null). G8 FAIL: setelah reload, yang terlihat tetap ujian
   (`examVisible=true`), bukan layar awal segar maupun layar isolasi.
5. G4–G7 FAIL: restart kedua untuk isolasi kedua gagal di langkah yang sama.

### Penilaian akar masalah (teramati, bukan dugaan)

- Ini **cacat alur tes, bukan cacat shim/produk** sejauh yang teramati:
  semua perilaku produk yang berhasil diobservasi di §I benar (G1 lolos,
  ujian berjalan, 0 strike). Tes mengasumsikan navigasi address bar ke URL
  yang sama akan me-reset tab ke layar awal, padahal app mempertahankan tab
  yang sedang berjalan (tab stay-mounted — perilaku yang justru diuji dan
  diloloskan suite lain). Tes butuh tab baru / reload eksplisit / reset state
  sebelum restart §I, bukan mengandalkan navigasi ulang URL yang sama.
- Yang BELUM terbukti (bukan terbukti salah): jalur isolasi v3 itu sendiri
  (3 strike → `#screen-locked`, PIN salah/benar 1234, salin/unduh
  Supervisor Report, isolasi reset saat reload). G3–G8 tidak pernah mencapai
  kode itu — tidak ada strike yang dipicu, tidak ada isolasi yang terjadi.
  Jadi isolasi/PIN/laporan v3 berstatus **BELUM TERUJI**, bukan GAGAL produk.
- Bukan penyebab lingkungan §3.1 runbook (bukan relay 502/menggantung —
  situs ketat termuat berkali-kali di A dan F via jalur yang sama; bukan
  noise tunnel). Karena itu retry §3.1 TIDAK dipakai.

## Yang tidak diuji (STOP)

- test-option-c.cjs (23 cek, belum pernah jalan di mana pun), test-perf-bug.cjs
  (17 cek), §4 HTTP, §5 E2E E1–E8 — semua menunggu keputusan parent atas
  temuan di atas.

## Batas yang diakui (dari runbook §5)

Login akun Pijar asli / sesi pasca-login / ujian Pijar nyata, HP fisik,
idle penuh 150 dtk, verifikasi live Vercel — tetap di luar runbook ini.

## Tindak lanjut yang diusulkan (untuk parent, bukan dieksekusi verifikator)

1. Perbaiki alur §I `test-fake-all-detect.cjs`: restart §I (G2, recovery
   G3, restart kedua G4–G7, reload G8) memakai tab browser baru atau
   reset eksplisit ke layar awal — jangan navigasi ulang URL yang sama di
   tab yang masih menjalankan ujian. G2 yang "designed-but-skipped" harus
   benar-benar dieksekusi, bukan dilewati diam-diam.
2. Ulangi HANYA suite 6 (lalu, bila hijau, lanjutkan suite 7–8 + §4/§5)
   di staging yang sama (port 3210, PID 16235, masih hidup) — tidak perlu
   build ulang bila tree tidak berubah.
3. Bila parent menilai isolasi/PIN/laporan v3 boleh diuji manual terpisah
   (E2E §5 tidak mencakupnya), catat hasilnya sebagai bukti pengganti.
