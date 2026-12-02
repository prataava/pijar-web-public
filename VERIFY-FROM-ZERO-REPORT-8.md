# VERIFY-FROM-ZERO — Laporan hasil RUN 8/9 (perbaikan lanjutan A0 + suite 7 HIJAU + suite 8 HIJAU + §4 HIJAU — §5 E2E FATAL bug skrip, STOP)

- Agen: subagent perbaikan lanjutan A0 + ulangi suite 7 (depth 2)
- Tree yang diuji: `~/workspace/pijar-web-public` (tanpa `.git`); staging
  `~/workspace/.scratch-pijar-verify-from-zero`, port **3210**, server
  `next-server` PID **19445** (sama seperti run 5–7 — TIDAK di-restart,
  tanpa build ulang) — MASIH HIDUP, `GET / -> 200`. Server lama port
  3230 (PID 15474) tidak disentuh.
- Deadline tugas 07:00 WIB — selesai ~06:47 WIB.

## Keputusan: STOP di §5 E2E (FATAL bug skrip, bukan FAIL produk)

**Jangan push.** Suite 7 HIJAU 23/23, suite 8 HIJAU 17/17, §4 HIJAU,
tetapi §5 E2E FATAL di tengah E2 karena bug skrip (`FrameLocator` tak
punya `.evaluate()`). E3–E8 TIDAK BERJALAN. Per aturan keras satu FAIL
= STOP, saya tidak memperbaiki skrip E2E sendiri (tugas hanya
mengizinkan perbaikan `scripts/test-option-c.cjs`; skrip E2E ada dan
utuh, jadi tidak ada mandat tulis-ulang) dan tidak melanjutkan.

## Perbaikan lanjutan A0 (HANYA `scripts/test-option-c.cjs`, kode produk TIDAK diubah)

### Run 8 — varian klik Menu GAGAL, FATAL identik dengan run 7

Perbaikan run 8 (klik `Menu` sekali lagi + tunggu `.panel` detached)
tidak menutup menu: klik kedua **timeout 5 dtk** (terbukti probe) dan
menu tetap terbuka, lalu `startExam → goAddress` FATAL lagi 30 dtk
(`<div class="overlay">…</div> intercepts pointer events`).
Log: `/tmp/verify-from-zero-test-option-c-run8.log` (`SUITE7-EXIT: 1`).

Akarnya (terbukti probe Playwright `/tmp/probe-menu-close.cjs`,
viewport 360×800, menu terbuka):

- Tombol Menu di (322, 8, 32×32); `elementFromPoint(338, 24)` =
  `overlay <DIV>` — overlay fullscreen (`inset: 0`, `z-index: 40`,
  `app/globals.css:288-292`) **menutupi tombol Menu itu sendiri**,
  jadi klik Menu dicegat overlay. `.catch(() => {})` menyembunyikan
  kegagalan ini di run 8.
- Klik overlay di TENGAH juga gagal (probe): panel (anak overlay,
  `onClick` `stopPropagation`, `app/page.tsx:1054`) menutupi titik
  tengah overlay, jadi klik itu mendarat di panel, bukan overlay.

### Run 9 — varian klik overlay strip-atas BERHASIL

Overlay memakai flex `padding: 72px 12px 12px`
(`app/globals.css:293-296`): strip y < 72 adalah overlay telanjang.
Klik `.overlay` di posisi `{ x: 180, y: 30 }` (gestur pengguna asli:
ketuk area redup di atas panel) memicu `setMenuOpen(false)`
(`app/page.tsx:1053`), lalu tunggu `.panel` detached. Ini varian
kedua yang disebut eksplisit di tugas ("atau klik overlay") — tetap
mengembalikan page ke keadaan sebelum perbaikan A0; tidak ada asersi
atau ambang yang diubah.

**sha256 sesudah perbaikan akhir:**

| File | sha256 |
|---|---|
| `lib/proxy.ts` (TIDAK BERUBAH — sama seperti run 5–7) | `1af1f96c8e7367338718655f8c1410597bc05422bb08081cdd49b18af5049c5d` |
| `scripts/test-perf-bug.cjs` (TIDAK BERUBAH) | `4dced663bbe7092d19a80023399235d1d2d6f74d023b99d9ff4709386b407f64` |
| `scripts/test-option-c.cjs` (BERUBAH — tutup menu via klik overlay strip-atas) | `97f41559c7a6884d2c829f57b1774c1de37646bd9987a9abb4d68c485d7b02d0` |

`node --check` OK. Skrip terperbaiki disalin ke staging copy (diff
identik). Staging TIDAK di-rebuild/di-restart (kode produk tidak berubah).
`research/` tidak disentuh. Tidak ada push, tidak ada pkill.

## Hasil suite 7 (run 9): 23/23 ALL GREEN

Log: `/tmp/verify-from-zero-test-option-c-run9.log`
(`[test] 23/23 checks passed, 0 failed.`, `[test] ALL GREEN`,
`SUITE7-EXIT: 0`).

- A0 PASS — `aria-pressed=true transform=matrix(0.28125, 0, 0, 0.28125, 0, 0) docScrollWidth=360`
- A1 PASS — exam starts via v3 fs gate (`fsSkipped=false`, `#err-fs` + `#btn-mulai-tanpa-fs` hidden, pill `0 / 3`, timer `14:56`)
- A2 PASS — 0 strikes at exam start
- A3 PASS — exam percaya fullscreen (spoofed `fullscreenElement` non-null, chip `Layar penuh: aktif`)
- A4 PASS — sesudah 8 dtk tinggalkan tab + 25 dtk sejak start: exam tetap jalan, NOT blocked (`blocked=false`)
- A5 PASS — 0 strikes sesudah soak (dulu 3/3 → DIBLOKIR t+17,3 dtk pra-(c)); `viol=[]`
- A6 PASS — size chip `Ukuran layar: stabil`, inner 1280×2670 stabil
- A7 PASS — drift W=0px H=0px
- B0–B4, C1–C3, D1–D2, E1–E3: semua PASS (situs generik tetap
  fullscreen benaran; regresi 1280 px 0 strike; login Pijar 200 +
  form; exam shell `/pijar-api/exam` 200 + bundle JS 200)
- Noise: 2 console error (404 generik + `ERR_TUNNEL_CONNECTION_FAILED`
  exam) — dicatat skrip sebagai pre-existing/upstream, 0 page error.

## Hasil suite 8 (run 8): 17/17 PASS

Log: `/tmp/verify-from-zero-test-perf-bug-run8.log`
(`[test-perf-bug] 17/17 passed`, `SUITE8-EXIT: 0`).
Dijalankan dari staging: `node scripts/test-perf-bug.cjs --base=http://localhost:3210`.
Catatan: baris `[web-proxy] upstream fetch failed: / Error: boom` di log
adalah noise probe fault-injection skrip itu sendiri (cek P2-4 lolos).

## Hasil §4 HTTP: LOLOS

- `GET / -> 200`, `GET /shim.js -> 200`
- HTML login `smaspergcikinijakarta/login`: **1.065 B, 200** (tepat
  sesuai runbook; bukan ~58 KB)

## Hasil §5 E2E: FATAL di E2 — bug skrip, STOP

Log: `/tmp/verify-from-zero-e2e-run8.log` (`E2E-EXIT: 1`).
Skrip `/tmp/verify-from-zero-e2e.cjs` (25.993 B, masih ada dan utuh —
tidak ditulis ulang).

Yang lolos sebelum FATAL:

- E1 PASS — form login Pijar tampil (username + password)
- E1 PASS — copy/paste round-trip username pulih `'ujianti'`
- E2 PASS — artikel Wikipedia termuat di dalam web (`#firstHeading`)

FATAL:

```
[e2e] FATAL TypeError: wikiFrame.evaluate is not a function
    at /tmp/verify-from-zero-e2e.cjs:213:38
```

Akar: baris 204 `const wikiFrame = pageD.frameLocator("iframe:visible")`
adalah **FrameLocator** — punya `.locator()` tapi TIDAK punya
`.evaluate()`. Baris 213 memanggil `wikiFrame.evaluate(() => {
window.scrollTo(0, 300); return window.scrollY; })`; TypeError
terlempar sinkron sebelum `.catch(() => -1)` sempat menempel, lalu
ditangkap handler FATAL top-level skrip. **Ini bug skrip, bukan cacat
produk**: cek E2 yang sesungguhnya (Wikipedia termuat) sudah PASS;
yang crash hanya langkah penanda scroll sesudahnya. Baris 238 punya
bug pola yang sama (`pageD.frameLocator("iframe:visible").evaluate(...)`)
dan akan FATAL juga bila E2 dilanjutkan tanpa perbaikan.
E3–E8 TIDAK BERJALAN.

Perbaikan yang diusulkan (butuh keputusan parent, bukan diterapkan di
run ini — tugas hanya mengizinkan perbaikan `test-option-c.cjs`):
ganti `wikiFrame.evaluate(...)` (baris 213) dan
`frameLocator(...).evaluate(...)` (baris 238) dengan
`frameLocator("iframe:visible").locator("body").evaluate(...)` atau
`page.frames()` / `contentFrame()`, lalu ulangi HANYA §5 dari staging
yang sama.

## Total gate akhir

| Bagian | Hasil |
|---|---|
| Suite 7 option-c (23) | **23/23 PASS** (run 9) |
| Suite 8 perf-bug (17) | **17/17 PASS** (run 8) |
| §4 HTTP | **LOLOS** (200 / 200 / login 1.065 B) |
| §5 E2E E1–E8 | **STOP di E2** — 3 cek PASS lalu FATAL bug skrip; E3–E8 belum berjalan |
| **Total** | **40/40 cek otomatis + §4 lolos; §5 belum lengkap** |

## Status akhir

- **SIAP PUSH: TIDAK.** Gate inti opsi (c) kini hijau penuh di run ini
  (suite 7 23/23 + suite 8 17/17 + §4), tetapi verifikasi-dari-nol
  belum lengkap: §5 E2E terhenti di E2 oleh bug skrip. Push menunggu
  keputusan parent atas perbaikan skrip E2E + ulangan §5 yang hijau.
- Staging port 3210 (PID 19445) masih hidup dengan kode yang sama —
  siap untuk ulangan §5 tanpa rebuild bila hanya skrip E2E yang berubah.
- Laporan REPORT-4/REPORT-5/REPORT-6/REPORT-7/REPORT-8 belum masuk
  manifest — tambahkan ke Batch 6 saat finalisasi, beserta sha baru
  `scripts/test-option-c.cjs` `97f41559c7a6884d2c829f57b1774c1de37646bd9987a9abb4d68c485d7b02d0`
  (dan `lib/proxy.ts` `1af1f96c8…` yang tak berubah).
