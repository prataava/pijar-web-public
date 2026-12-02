# VERIFY-FROM-ZERO — Laporan hasil RUN 6 (perbaikan pembacaan trail G2 + ulangi suite 6–7 — STOP di A0)

- Tanggal/jam (WIB): 2 Des 2026, ~06:16–06:23 WIB (deadline user 07:00 WIB)
- Agen: subagent perbaikan pembacaan trail G2 + ulangi suite 6 (depth 2)
- Tree yang diuji: `~/workspace/pijar-web-public` (tanpa `.git`); staging
  `~/workspace/.scratch-pijar-verify-from-zero`, port **3210**, server
  `next-server` PID **19445** (sama seperti run 5 — TIDAK di-restart,
  tanpa build ulang) — MASIH HIDUP, `GET / -> 200`. Server lama port
  3230 (PID 15474) tidak disentuh.
- Yang dijalankan di run ini: perbaikan pembacaan trail G2 di
  `scripts/test-fake-all-detect.cjs` → ulangi HANYA suite 6 → hijau →
  lanjut suite 7 (`test-option-c.cjs`) → STOP di A0.

## Keputusan: GAGAL — STOP di suite 7 (A0)

Gate TIDAK hijau. **Jangan push.** Suite 8 (perf-bug), §4 HTTP, §5 E2E
E1–E8 TIDAK dijalankan, sesuai aturan satu FAIL = STOP.

## Perbaikan pembacaan trail G2 (dilakukan run ini)

**File yang diubah — HANYA `scripts/test-fake-all-detect.cjs`** (cek G2,
baris ~462–478). Kode produk (`lib/`, `app/`) TIDAK diubah;
`research/` tidak disentuh.

Bukti bentuk entri trail (situs ketat v3, `/tmp/verify-from-zero-strict.html`):

- `logTrail(text)` baris 677–679: `state.trail.push({ text: text, time: new Date() })`
  — entri adalah **OBJEK `{text, time}`**, bukan string.
- Catatan fallback memang ADA di trail: baris 827, di `beginExam(true)`:
  `logTrail("Dimulai TANPA layar penuh — browser menolak mode layar penuh dan peserta memilih tetap mulai (tercatat untuk pengawas)")`.
- Render DOM (`#r-trail-list`, baris 1197) dan `buildReportText()` (baris
  1233) sama-sama membaca `t.text` — konsisten.
- SCAN-ASESMEN-KETAT-V4.md baris 57 juga mencatat trail berisi
  "Dimulai TANPA layar penuh" bila via fallback.

Perbaikan (di `evaluate` pembacaan trail G2): tiap entri dipetakan ke
field teksnya sebelum digabung — `e.text || e.message || JSON.stringify(e)`
untuk objek, `String(e)` untuk string — baru `.join(" | ")`, lalu
`includes("TANPA layar penuh")` seperti semula. Bukan pemalsuan assert:
catatan itu terbukti ada di `e.text`; yang diperbaiki hanya cara
membacanya. Komentar penjelas ditambahkan di samping cek.

**sha256 sesudah perbaikan (untuk manifest sebelum push):**

| File | sha256 |
|---|---|
| `lib/proxy.ts` (TIDAK BERUBAH — sama seperti run 5) | `1af1f96c8e7367338718655f8c1410597bc05422bb08081cdd49b18af5049c5d` |
| `scripts/test-fake-all-detect.cjs` (BERUBAH — perbaikan baca trail G2) | `5ee63e7996a4c8606d250c1d9c7824dc48ecf2064206272014103b57e9617967` |
| `scripts/test-option-c.cjs` (tidak berubah; sama seperti REPORT-3) | `1730c0ed23416844e1f88f774c4c2739f5910eeeb0df308a0330d8078f8ce1f6` |

Skrip terperbaiki disalin ke staging copy (diff identik), `node --check`
OK. Staging TIDAK di-rebuild/di-restart (kode produk tidak berubah);
server yang sama (PID 19445) melayani kedua suite.

## Hasil suite 6 (run 6): 51/51 — ALL GREEN ✅

Log: `/tmp/verify-from-zero-test-fake-all-detect-run6.log`
(`SUITE6-EXIT: 0`, `[test] 51/51 checks passed, 0 failed. [test] ALL GREEN`).

| Bagian | Hasil |
|---|---|
| A (leave tab 6 dtk) | 6/6 PASS (A1–A6) |
| B (keyboard barrage) | 10/10 PASS |
| C (klik kanan) | 2/2 PASS |
| D (drag-seleksi + Ctrl+C) | 4/4 PASS |
| E (history.back) | 2/2 PASS |
| F (idle 120 dtk) | 5/5 PASS (F0–F4) |
| G (Pijar smoke P1–P3) | 3/3 PASS |
| H (desktop 360 px) | 5/5 PASS (H1–H5) |
| I: G1 | PASS (fs gate opsi (c)) |
| I: **G2** | **PASS — PERBAIKAN TERBUKTI**: `fallbackSeen=true examRunning=true pill=Percobaan diblokir: 0 / 3 trail=notes TANPA layar penuh` |
| I: G3 | PASS (isolasi 3 strike) |
| I: G8 | PASS (reload → start screen segar; perbaikan 304 run 5 tetap bekerja) |
| I: G4 | PASS (PIN salah ditolak) |
| I: G5 | PASS (PIN 1234 + trail) |
| I: G6 | PASS (salin laporan) |
| I: G7 | PASS (unduh laporan `laporan-pengawas-tes.txt`) |
| Console/page errors | 0 page error; 9 console error (semua `ERR_TUNNEL_CONNECTION_FAILED` noise, 0× HTTP 500) — cek "zero console errors caused by our changes" PASS |

Total 51 (sama seperti run 5; cek `[I-g2recover]` tidak berjalan karena
G2 kini lolos di load — bukan cek yang hilang).

## Hasil suite 7 (run 6): 22/23 — 1 FAIL (A0)

Log: `/tmp/verify-from-zero-test-option-c-run6.log`
(`[test] 22/23 checks passed, 1 failed.`).

| Bagian | Hasil |
|---|---|
| A: A0 | **FAIL** — lihat bawah |
| A: A1–A7 (inti gate opsi (c)) | 7/7 PASS |
| B (situs generik tetap fullscreen benaran) | 5/5 PASS (B0–B4) |
| C (regresi 1280 px) | 3/3 PASS (C1–C3) |
| D (login Pijar 200 + form) | 2/2 PASS (D1–D2) |
| E (exam shell `/pijar-api/exam`) | 3/3 PASS (E1–E3) |
| Console/page errors | 0 page error; 3 console error (1× 404 aset generik + 2× `ERR_TUNNEL_CONNECTION_FAILED` noise) — cek "zero console errors caused by our changes" PASS |

Detail FAIL:

```
FAIL  A0. desktop mode is ON at 360 px (scale ≈ 0.28125, 0 overflow) — the hole scenario is active
  — aria-pressed=null transform=matrix(0.28125, 0, 0, 0.28125, 0, 0) docScrollWidth=360
```

## Akar FAIL run 6 — A0: pembacaan toggle di halaman telanjang, bukan cacat produk

Bukti ini artefak pembacaan tes (kelas yang sama dengan G2 run 5),
bukan cacat produk:

1. **Toggle hanya dirender di dalam panel menu.** `app/page.tsx`
   baris 1072: `data-testid="desktop-mode-toggle"` berada di dalam
   menu (panel `.menu-item`). Suite 6 bagian H berkomentar persis
   soal ini: *"The desktop toggle lives inside the menu panel
   (rendered only when the menu is open) — read it with the menu open,
   not on the bare page."*
2. **A0 membaca toggle tanpa membuka menu.** `test-option-c.cjs`
   baris 325–331: `document.querySelector('[data-testid="desktop-mode-toggle"]')`
   langsung setelah `goto` + tunggu iframe + `sleep(2000)`, tanpa
   `getByLabel("Menu").click()`. Hasilnya `null` — elemen belum ada di
   DOM, bukan mode desktop mati.
3. **Mode desktop terbukti ON dari tiga sinyal independen di run yang
   sama:**
   - `transform=matrix(0.28125, ...)` (≈ 360/1280) — skala desktop aktif;
   - `docScrollWidth=360` — 0 horizontal overflow;
   - Suite 6 H1 di run ini (baca yang sama, tapi dengan menu dibuka
     dulu): `aria-pressed=true` → PASS.
4. **Perilaku yang diuji A0 itu sendiri LOLOS di semua cek tetangganya:**
   A1–A7 membuktikan gate opsi (c) bekerja di 360 px — ujian mulai via
   fs gate (`fsSkipped=false`), 0 strike setelah 8 dtk pergi + soak
   25 dtk (kegagalan lama: 3/3 → DIBLOKIR t+17,3 dtk), chip ukuran
   `stabil`, drift 0 px, `fullscreenElement` ter-spoof non-null.
   B0–B4 membuktikan situs generik tetap fullscreen benaran.

Catatan: `test-option-c.cjs` **belum pernah jalan di mana pun**
(REPORT-3: "23 cek, belum pernah jalan di mana pun") — ini run
pertamanya, jadi cacat baca A0 baru terlihat sekarang, sama seperti
G2 di run 5.

**Saya TIDAK memperbaiki A0 di run ini.** Lingkup tugas ini hanya
memperbaiki pembacaan trail G2; runbook §6.1 melarang mengedit
tes untuk meloloskan cek ("Jangan edit kode/tes untuk meloloskan
cek"). Perbaikan yang benar — buka menu dulu sebelum membaca toggle,
persis pola suite 6 bagian H — butuh keputusan parent, sama seperti
G2 di run 5. Bila parent menyetujui, perbaikannya satu baris pola:
`getByLabel("Menu").click()` + tunggu `.panel .menu-item` sebelum
`evaluate` A0.

## Yang tidak dijalankan (STOP)

- test-perf-bug.cjs (17), §4 HTTP, §5 E2E E1–E8.
- Skrip E2E §5 masih ada dan utuh di `/tmp/verify-from-zero-e2e.cjs`
  (25.993 B, dicek sebelum suite 7; tidak dijalankan).

## Status akhir

- **SIAP PUSH: TIDAK.** Satu-satunya penahan kini A0 (pembacaan
  toggle di suite 7), setelah G2 — penahan run 5 — hijau berkat
  perbaikan pembacaan trail.
- Total gate akhir: **belum ada** (suite 7 belum hijau; suite 8 +
  §4/§5 belum berjalan).
- Staging port 3210 (PID 19445) masih hidup dengan kode yang sama
  seperti run 5 — siap untuk ulangan suite 7 berikutnya tanpa rebuild
  bila hanya tes yang berubah.
- `VERIFY-FROM-ZERO-REPORT-5.md` tetap berlaku untuk run 5. Laporan
  ini (REPORT-6) + REPORT-4/REPORT-5 belum masuk manifest —
  tambahkan ke Batch 6 saat finalisasi, beserta sha baru
  `scripts/test-fake-all-detect.cjs` di atas (dan `lib/proxy.ts`
  `1af1f96c8…` yang tak berubah).
