# VERIFY-FROM-ZERO — Laporan hasil RUN 7 (perbaikan pembacaan A0 + ulangi suite 7 — FATAL di startExam, STOP)

- Agen: subagent perbaikan baca A0 + ulangi suite 7 (depth 2)
- Tree yang diuji: `~/workspace/pijar-web-public` (tanpa `.git`); staging
  `~/workspace/.scratch-pijar-verify-from-zero`, port **3210**, server
  `next-server` PID **19445** (sama seperti run 5–6 — TIDAK di-restart,
  tanpa build ulang) — MASIH HIDUP, `GET / -> 200`. Server lama port
  3230 (PID 15474) tidak disentuh.
- Yang dijalankan di run ini: perbaikan pembacaan A0 di
  `scripts/test-option-c.cjs` (keputusan koordinator: DISETUJUI) →
  ulangi HANYA suite 7 → **FATAL, STOP**.

## Keputusan: GAGAL — STOP di suite 7 (FATAL, bukan FAIL cek)

Gate TIDAK hijau. **Jangan push.** Suite 8 (perf-bug), §4 HTTP, §5 E2E
E1–E8 TIDAK dijalankan, sesuai aturan satu FAIL = STOP.

## Perbaikan A0 (dilakukan run ini — HANYA `scripts/test-option-c.cjs`)

Pola yang sama seperti suite 6 bagian H (`test-fake-all-detect.cjs`
baris 758–761), disisipkan sebelum `evaluate` A0 (baris ~325):

```js
// The desktop toggle lives inside the menu panel (rendered only when
// the menu is open) — read it with the menu open, not on the bare page
// (same pattern as suite 6 §H). Without this the toggle is null and A0
// fails on a probe artifact, not a product defect (REPORT-6).
await pageA.getByLabel("Menu").click().catch(() => {});
await pageA.waitForSelector(".panel .menu-item", { timeout: 5000 }).catch(() => {});
```

Kode produk (`lib/`, `app/`) TIDAK diubah; asersi lain dan semua ambang
TIDAK diubah; `research/` tidak disentuh.

**sha256 sesudah perbaikan:**

| File | sha256 |
|---|---|
| `lib/proxy.ts` (TIDAK BERUBAH — sama seperti run 5–6) | `1af1f96c8e7367338718655f8c1410597bc05422bb08081cdd49b18af5049c5d` |
| `scripts/test-fake-all-detect.cjs` (TIDAK BERUBAH — sama seperti run 6) | `5ee63e7996a4c8606d250c1d9c7824dc48ecf2064206272014103b57e9617967` |
| `scripts/test-option-c.cjs` (BERUBAH — perbaikan baca A0) | `d602801a2628217848c02d975e71ad94ab4289ce9d511c8291c63edb9fb38c6e` |

`node --check` OK. Skrip terperbaiki disalin ke staging copy (diff
identik). Staging TIDAK di-rebuild/di-restart (kode produk tidak berubah).

## Hasil suite 7 (run 7): 1/1 cek berjalan PASS, lalu FATAL

Log: `/tmp/verify-from-zero-test-option-c-run7.log`
(`SUITE7-EXIT: 1`, `[test] FATAL` — tidak ada ringkasan `x/23` karena
suite mati sebelum menyelesaikan satu pun bagian).

| Bagian | Hasil |
|---|---|
| A0 | **PASS — PERBAIKAN TERBUKTI**: `aria-pressed=true transform=matrix(0.28125, 0, 0, 0.28125, 0, 0) docScrollWidth=360` |
| A1–A7, B0–B4, C1–C3, D1–D2, E1–E3 | **TIDAK BERJALAN** — suite FATAL sebelum A1 |

## Akar FATAL run 7 — menu yang dibuka untuk A0 tetap terbuka dan overlay-nya menutupi address bar

1. **Perbaikan A0 bekerja.** Toggle terbaca `aria-pressed=true` —
   akar FAIL run 6 (baca toggle di halaman telanjang) tertutup.
2. **Tapi menu tidak ditutup lagi.** `getByLabel("Menu").click()`
   membuat `menuOpen=true`; panel menu dirender bersama
   `<div className="overlay" onClick={() => setMenuOpen(false)}>`
   (`app/page.tsx` baris 1052–1053). Menu tetap terbuka setelah
   `evaluate` A0.
3. **Langkah berikutnya (`startExam` → `goAddress`) klik
   `.addr-input` dan ditolak 30 dtk oleh overlay itu:**
   `locator.click: Timeout 30000ms exceeded ... <div class="overlay">…</div>
   intercepts pointer events` — lalu suite mati FATAL (exit 1).
   Ini BUKAN cacat produk dan BUKAN FAIL asersi: ini efek samping
   probe — di suite 6 §H pola yang sama tidak bermasalah karena
   konteks (`ctxH`) langsung ditutup sesudah H; di suite 7 bagian A,
   navigasi berlanjut di page yang sama sehingga menu yang terbuka
   menghalangi.
4. **A1–A7 dkk. belum teruji di run ini.** Tidak ada bukti baru soal
   inti gate opsi (c) — hasil run 6 (A1–A7, B, C, D, E semua PASS)
   tetap berlaku sebagai bukti terakhir, tapi bukan hasil run ini.

## Yang TIDAK saya lakukan (aturan STOP)

Saya TIDAK menerapkan perbaikan lanjutan apa pun, sesuai aturan keras
satu FAIL = STOP. Perbaikan yang diusulkan (butuh keputusan parent,
bukan diterapkan di run ini): **tutup menu lagi segera sesudah membaca
toggle**, sebelum `startExam` — misalnya klik `Menu` sekali lagi
(toggle `setMenuOpen((v) => !v)`, `app/page.tsx` baris 939) atau klik
overlay (`onClick={() => setMenuOpen(false)}`, baris 1053), lalu tunggu
panel hilang. Itu mengembalikan page ke keadaan sebelum perbaikan A0;
tidak mengubah asersi atau ambang apa pun. Setelah itu ulangi HANYA
suite 7 dari staging yang sama.

## Yang tidak dijalankan (STOP)

- test-perf-bug.cjs (17), §4 HTTP, §5 E2E E1–E8.
- Skrip E2E §5 masih ada dan utuh di `/tmp/verify-from-zero-e2e.cjs`
  (25.993 B, dicek sebelum suite 7; tidak dijalankan).

## Status akhir

- **SIAP PUSH: TIDAK.** A0 kini PASS, tetapi suite 7 belum pernah
  selesai satu putaran penuh — FATAL overlay menghentikan run 7
  sebelum A1.
- Total gate akhir: **belum ada** (suite 7 belum hijau; suite 8 +
  §4/§5 belum berjalan).
- Staging port 3210 (PID 19445) masih hidup dengan kode yang sama
  seperti run 5–6 — siap untuk ulangan suite 7 berikutnya tanpa rebuild
  bila hanya tes yang berubah.
- Laporan REPORT-4/REPORT-5/REPORT-6/REPORT-7 belum masuk manifest —
  tambahkan ke Batch 6 saat finalisasi, beserta sha baru
  `scripts/test-option-c.cjs` di atas (dan `lib/proxy.ts`
  `1af1f96c8…` yang tak berubah).
