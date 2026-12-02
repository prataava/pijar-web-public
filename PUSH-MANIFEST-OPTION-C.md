# ⏳ MENUNGGU GATE HIJAU — JANGAN PUSH SEBELUM GATE HIJAU + PERSETUJUAN

> **Manifest FINAL ini disiapkan 2 Des 2026 ~06:25 WIB (agen persiapan
> manifest + push) supaya push batch 1 + 4 bisa jalan tanpa jeda begitu
> gate hijau — TAPI GATE BELUM HIJAU.**
> **JANGAN PUSH SEBELUM: (1) verifikasi dari nol hijau penuh,
> (2) persetujuan push seperti biasa.**
> Tanda ⛔ BLOCKED dari draft DIPERTAHANKAN di bawah dan tetap berlaku
> sampai blokir dicabut. File ini adalah salinan draft + §1d; isi §0–§4,
> §1b, §1c tidak ditulis ulang.

# ⛔ BLOCKED — PUSH MANIFEST OPSI (c) + SMOOTH + TES-DARI-NOL — pijar-web-public

> **STATUS: BLOCKED — JANGAN DI-PUSH DARI MANIFEST INI.**
> Diperbarui 1 Des 2026 ~22:45 WIB oleh agen gabungan + verifikasi-dari-nol.
> Direvisi 2 Des 2026 ~04:10 WIB oleh agen verifikasi hash+manifest: hash shim diperbarui ke `fea6c762c6d0`, inventarisasi ulang byte-diff vs clone remote HEAD `3227b7a3` (§1b). STATUS tetap BLOCKED (alasan di bawah belum berubah).
> **Alasan blokir:** verifikasi dari nol **GAGAL** di §3 suite 6
> (`test-fake-all-detect.cjs`, cek A1 — situs ketat tidak pernah termuat
> via address bar; lihat `VERIFY-FROM-ZERO-REPORT.md`). Gate 234/298,
> `test-option-c.cjs` + `test-perf-bug.cjs` + E2E belum dijalankan.
> Manifest final (`PUSH-MANIFEST-OPTION-C.md`) sengaja TIDAK dibuat
> sampai gate penuh hijau dan manifest ini ditulis ulang dari hasil itu.
>
> **Jangan push** sebelum: (1) bug navigasi address-bar diperbaiki
> (guard pending-nav 5 dtk < latensi first-fetch relay ~9,6 dtk),
> (2) verifikasi dari nol diulang penuh dan hijau 298+17,
> (3) manifest final ditulis dari hasil hijau itu.

**Repo:** `prataava/pijar-web-public`, branch `main`
**Tool:** `/opt/hatch/bin/github push-files` (manifest eksplisit per file,
pola yang sama seperti `PUSH-MANIFEST.md` + sync record
`~/workspace/pijar-web-public.muse-github-snapshot-sync.json`).
**Source dir:** `~/workspace/pijar-web-public/`
**JANGAN PUSH:** `node_modules/`, `.next/`, `tsconfig.tsbuildinfo`
(gitignored), `research/` (tidak disentuh ronde ini).

## 0. Baseline terverifikasi (1 Des 2026 ~22:44 WIB)

- Remote HEAD (via `github call-read-tool --name list_commits`,
  owner `prataava`, repo `pijar-web-public`, 5 commit terakhir):
  **`3227b7a33a3b0c5465afabc054607cbd910e8ba2`**
  — `"docs: record push-deploy report commit SHA"`,
  2026-12-01T14:51:22Z, oleh `prataava`.
  Commit sebelumnya: `c39ff3846c89a52b4ec1c491e9e735a225251ccf`
  (`"docs: push + deploy + live verification report (275/275 tree)"`).
  Remote HEAD **tidak berubah** sejak manifest draft ditulis
  (dikonfirmasi ulang 2 Des 2026 ~04:10 WIB via `git clone --depth 1`
  ke `/tmp/pijar-remote-ro` — HEAD `3227b7a33a3b0c5465afabc054607cbd910e8ba2`).
- Shim saat ini (sesudah merge R1/R3/R4 + history-back + regenerasi):
  `lib/bridge-shim.ts` 1.497 baris,
  `BRIDGE_SHIM_MIN_HASH = fea6c762c6d0` (sebelumnya `5d1668e239ce`),
  minified 22.969 karakter (66.139 → 22.969, 34,7%),
  `sha256 lib/bridge-shim.min.ts`
  `0e50d5431fb4dcda24cdc21134750b0f86830ed959b909099eaa8b7dc8d404c3`.
- Tidak ada `.git` lokal — tree ini snapshot sync; perbandingan dilakukan
  via sync record + mtime + sha256 lokal (bukan `git diff`).

## 1. Inventarisasi vs HEAD 3227b7a3 (diulang 1 Des 2026 ~22:44 WIB)

Semua file di bawah ini bermtime **setelah** HEAD (14:51:22 UTC).
File lain tidak berubah (sudah ter-push).

### Baru (tidak ada di remote — diverifikasi `get_file_contents` untuk FIX-FAKE-ALL-DETECT-REPORT.md: tidak ada di remote)

| File | Ukuran | mtime UTC | sha256 lokal |
|---|---|---|---|
| `scripts/test-option-c.cjs` | 29.006 B | 15:02:33 | `46fdaf62f83c6579bbe24f7dff0567c5546d0e2267c0331307fd0713bb4ce660` |
| `FIX-OPTION-C-WORKER.md` | 6.173 B | 15:01:16 | `030f3eb32205ef114bb17ee5f966dc09c98bb59d5e03909ca64af883fc416f2f` |
| `scripts/test-perf-bug.cjs` | 13.293 B | 15:11:30 | `4dced663bbe7092d19a80023399235d1d2d6f74d023b99d9ff4709386b407f64` |
| `FIX-PERF-BUG-WORKER.md` | 24.809 B | 15:23:56 | `be64584aef12dfd9cf99d5df3b2b0db034ad2a53530d9bcc6ddc137a4c0084f6` |
| `REVIEW-OPTION-C.md` | 12.860 B | 15:21:46 | `ac4557f716b6e944ed66df4d31a018db939e8258c6d26fbf3f178ada77543ffd` |
| `SCAN-ASESMEN-KETAT-V3.md` | 6.427 B | 15:20:42 | `5d6031383adb58c0a2ba2976369add428f02433addc66b0ec16f522a63b0ff41` |
| `STRICT-GAP-AUDIT.md` | 40.079 B | 15:39:45 | `2ce344134d3073a34e1c577c28076f3f4c8e5b68ee1f1e38eed3665f0d23fbef` |
| `FIX-FAKE-ALL-DETECT-REPORT.md` | 25.358 B | 14:52:31 | `abfb1a49bb90baf46cf92922b158b4705d877776d9acc243ecc897a39175e666` |
| `PUSH-MANIFEST-OPTION-C-DRAFT.md` | 10.469 B | 15:45 | `c1067b5491690e966df68d324f482e6ac93369f32d379fd02142f1fcc8e61db9` |
| `VERIFY-FROM-ZERO-REPORT.md` | 12.372 B | 15:44 | `26d69bae45450cbfabf81f6fa966547b5d2a7fdb5f28da82b2ff0f0eb4b38c98` |

### Diubah (ada di remote, sha256 lokal ≠ remote)

| File | Ukuran | mtime UTC | sha256 lokal |
|---|---|---|---|
| `lib/bridge-shim.ts` | 75.731 B | 15:25:46 | `c67bd72b8d2dd9f94432d8b4ec8a86b2bdac7135807fe1df4d5148fa9399d3cc` |
| `lib/bridge-shim.min.ts` | 24.371 B | 15:25:49 | `19375ad47f3f44e29332287b12f3561819d27f43db5e4732f79861b442c93f62` |
| `lib/proxy.ts` | 52.346 B | 15:09:48 | `0255466e208b99a239fde6584f516515bc096c7ac0ed08502ed9a150b0b3a630` |
| `middleware.ts` | 1.961 B | 15:10:08 | `2538965b09dc564e272fb71c75e8f673aabd8883b18be63237dd27c4747e2f16` |
| `next.config.ts` | 1.457 B | 15:10:22 | `f79a6f883900a69354d7d86908affcefc8a247e06e7a2bc619dd725aadf60f46` |
| `app/web/[...parts]/route.ts` | 1.414 B | 15:10:28 | `e0ed8bea65604ccb74eaee758160ba361818d3c469133bfe83a4596b920f518b` |
| `app/globals.css` | 11.269 B | 15:10:31 | `25169bd7e85782e4cc760d5cac0491c840877b1b7ae08fe15f924cd29444a195` |
| `app/page.tsx` | 37.451 B | 15:26:44 | `29e954513c4f3c728b722f0f4271afcea2b6f7995bcbeaacddd7b39138470ecb` |
| `VERIFY-FROM-ZERO-RUNBOOK.md` | 30.683 B | 15:26:28 | `f7ccc6a8fcebf893ebca83c139cc14f5f7acdbf9b1c6255dea9f2d0b7447deed` |
| `VERIFY-LIVE-OPTION-C-CHECKLIST.md` | 18.049 B | 15:26:29 | `7f1d4fd081e2b940d45b487bb0567291177e2c3d51ad7a2a291c403a22838c57` |

### Artefak build — JANGAN PUSH

- `tsconfig.tsbuildinfo` (107.475 B, 15:13:09) — gitignored (`*.tsbuildinfo`).

### Catatan atribusi (dari isi file, bukan asumsi)

- **Opsi (c) + R1/R3/R4** — `lib/bridge-shim.ts` 1.378 → 1.444 (opsi (c))
  → **1.455 baris** (merge R1/R3/R4, 1 Des ~22:25 WIB) + regenerasi
  `lib/bridge-shim.min.ts` (`BRIDGE_SHIM_MIN_HASH = 5d1668e239ce`,
  sebelumnya `c6e5dfad1b3e`; sha256 minified cocok dengan tabel di atas).
  Rincian: `FIX-OPTION-C-WORKER.md` + `REVIEW-OPTION-C.md`.
- **History-back** (2 Des ~04:10 WIB) — shim 1.455 → **1.497 baris**,
  hash `5d1668e239ce` → **`fea6c762c6d0`** (lihat §1b). Rincian:
  `FIX-HISTORY-BACK-WORKER.md`.
- **Nav-guard** — hanya `app/page.tsx`; shim TIDAK disentuh
  (`FIX-NAV-GUARD-WORKER.md` §1).
- **B0 `allowFullScreen`** — `app/page.tsx` (37.451 B, sha `29e95451…`
  saat §1; kini **46.078 B**, sha `7493addf…` — lihat §1b)
  berisi satu tambahan vs draft lama: atribut `allowFullScreen` di
  `<iframe>` + komentar penjelas (opsi (c) menahan fullscreen native
  di halaman ujian, sehingga atribut ini kini aman). Ditambahkan saat
  verifikasi-dari-nol, 1 Des ~22:26 WIB; sesudahnya file ini berubah
  lagi oleh nav-guard + history-back (pemisahan `src`/`tab.path`).
- **Performa+bug** — `lib/proxy.ts`, `middleware.ts`, `next.config.ts`,
  `app/web/[...parts]/route.ts`, `app/globals.css`, `app/page.tsx`,
  `scripts/test-perf-bug.cjs`, `FIX-PERF-BUG-WORKER.md`.
- **Audit celah** — `STRICT-GAP-AUDIT.md` (agen audit terpisah,
  22:40 WIB): 44 detektor (15 PROVEN di tree lama, 19 UNPROVEN, 5 GAP,
  3 LIMIT, 2 N/A) + 19 skenario tindak lanjut S1–S19.
- **Verifikasi dari nol** — `VERIFY-FROM-ZERO-RUNBOOK.md` (hash
  diperbarui ke `fea6c762c6d0`, 2 Des ~04:10 WIB),
  `VERIFY-LIVE-OPTION-C-CHECKLIST.md`
  (hash diperbarui ke `fea6c762c6d0`, 2 Des ~04:10 WIB),
  `VERIFY-FROM-ZERO-REPORT.md`
  (hasil: **GAGAL di suite 6 A1** — lihat §0).

## 1b. Inventarisasi ulang — byte-diff vs clone remote HEAD `3227b7a3` (2 Des 2026 ~04:10 WIB)

Metode: `git clone --depth 1 https://github.com/prataava/pijar-web-public`
ke `/tmp/pijar-remote-ro` (read-only), lalu bandingkan **byte-per-byte
(sha256)** seluruh file tree lokal vs remote — bukan mtime. Remote HEAD
terkonfirmasi `3227b7a33a3b0c5465afabc054607cbd910e8ba2` (tidak berubah
sejak §0). Remote: 65 file. Lokal: 86 file (di luar `node_modules/`,
`.next/`, `tsconfig.tsbuildinfo`). **Diubah: 8. Baru: 21. Dihapus: 0.
Tidak berubah: 57 dari 65 file remote.** §1 di atas tetap dibiarkan
sebagai snapshot ~22:44 WIB; tabel di bawah ini yang final.

### Diubah (ada di remote, sha256 lokal ≠ remote)

| File | Ukuran | mtime UTC | sha256 lokal |
|---|---|---|---|
| `lib/bridge-shim.ts` | 78.540 B | 16:48:51 | `b1cdbfed35ca2264f85241575763b27ad2083533f3de68f18a35c1c17b1e97a8` |
| `lib/bridge-shim.min.ts` | 24.418 B | 16:49:05 | `0e50d5431fb4dcda24cdc21134750b0f86830ed959b909099eaa8b7dc8d404c3` |
| `app/page.tsx` | 46.078 B | 16:38:10 | `7493addfdbffd344c5f3d39807ac1a0395fe9308b4e2a73d73f34a5cdfb941d8` |
| `lib/proxy.ts` | 52.346 B | 15:09:48 | `0255466e208b99a239fde6584f516515bc096c7ac0ed08502ed9a150b0b3a630` |
| `middleware.ts` | 1.961 B | 15:10:08 | `2538965b09dc564e272fb71c75e8f673aabd8883b18be63237dd27c4747e2f16` |
| `next.config.ts` | 1.457 B | 15:10:22 | `f79a6f883900a69354d7d86908affcefc8a247e06e7a2bc619dd725aadf60f46` |
| `app/web/[...parts]/route.ts` | 1.414 B | 15:10:28 | `e0ed8bea65604ccb74eaee758160ba361818d3c469133bfe83a4596b920f518b` |
| `app/globals.css` | 11.269 B | 15:10:31 | `25169bd7e85782e4cc760d5cac0491c840877b1b7ae08fe15f924cd29444a195` |

Shim final: `lib/bridge-shim.ts` **1.497 baris**,
`BRIDGE_SHIM_MIN_HASH = fea6c762c6d0` (minified 22.969 karakter,
66.139 → 22.969, 34,7%). Hash dihitung ulang dari tree ini dengan
cara yang sama persis seperti build (`node scripts/minify-shim.cjs`,
`prebuild` di `package.json`) pada salinan `/tmp` — hasilnya
byte-identik dengan `lib/bridge-shim.min.ts` yang ter-commit
(sha256 file `0e50d543…`), dan sha256 independen atas string
`BRIDGE_SHIM_MIN` juga `fea6c762c6d0`. Remote (live) masih
`64a5124c73b4`, 22.107 B, shim 1.378 baris, tanpa `traverse`.

### Baru (tidak ada di remote)

| File | Ukuran | mtime UTC | sha256 lokal |
|---|---|---|---|
| `scripts/test-option-c.cjs` | 29.006 B | 15:02:33 | `46fdaf62f83c6579bbe24f7dff0567c5546d0e2267c0331307fd0713bb4ce660` |
| `FIX-OPTION-C-WORKER.md` | 6.173 B | 15:01:16 | `030f3eb32205ef114bb17ee5f966dc09c98bb59d5e03909ca64af883fc416f2f` |
| `scripts/test-perf-bug.cjs` | 13.293 B | 15:11:30 | `4dced663bbe7092d19a80023399235d1d2d6f74d023b99d9ff4709386b407f64` |
| `FIX-PERF-BUG-WORKER.md` | 24.809 B | 15:23:56 | `be64584aef12dfd9cf99d5df3b2b0db034ad2a53530d9bcc6ddc137a4c0084f6` |
| `REVIEW-OPTION-C.md` | 12.860 B | 15:21:46 | `ac4557f716b6e944ed66df4d31a018db939e8258c6d26fbf3f178ada77543ffd` |
| `SCAN-ASESMEN-KETAT-V3.md` | 6.427 B | 15:20:42 | `5d6031383adb58c0a2ba2976369add428f02433addc66b0ec16f522a63b0ff41` |
| `STRICT-GAP-AUDIT.md` | 40.079 B | 15:39:45 | `2ce344134d3073a34e1c577c28076f3f4c8e5b68ee1f1e38eed3665f0d23fbef` |
| `FIX-FAKE-ALL-DETECT-REPORT.md` | 25.358 B | 14:52:31 | `abfb1a49bb90baf46cf92922b158b4705d877776d9acc243ecc897a39175e666` |
| `VERIFY-FROM-ZERO-REPORT.md` | 12.372 B | 15:44:47 | `26d69bae45450cbfabf81f6fa966547b5d2a7fdb5f28da82b2ff0f0eb4b38c98` |
| `FIX-NAV-GUARD-WORKER.md` | 15.097 B | 16:04:34 | `b46fb1146f2037ec97beefebb8df78f82a5891cd8be45fc7e57947aa945d1350` |
| `VERIFY-FROM-ZERO-REPORT-2.md` | 9.953 B | 16:14:03 | `150869ea9ed3a7ecb5fbd228b0f5c4ad1b2456f3de66c2e66d33c5076f33328b` |
| `SCAN-ASESMEN-KETAT-V4.md` | 28.517 B | 16:17:35 | `0247071420d2a1fa8d081a11687f9696a3573c21ed9ed703999b1537e09bfe3a` |
| `FIX-HISTORY-BACK-WORKER.md` | 13.035 B | 16:59:35 | `7af0db4b5ea8f415ebefecf8a3e0fbaaf103330c8d723f434abd10c81baf8de7` |
| `VERIFY-FROM-ZERO-RUNBOOK.md` | 30.723 B | 21:11:26 | `c8601f0174201f0eaaead1075fe2816b575eb132cfc08e35867bf372bb5fba89` |
| `VERIFY-LIVE-OPTION-C-CHECKLIST.md` | 18.316 B | 21:11:26 | `cf23ffe4f6b6da39a2ad7380e88b8f545bfb6f6d15b50aa762a1cfff262baa93` |
| `PUSH-MANIFEST-OPTION-C-DRAFT.md` | (berubah pada revisi ini) | — | (hitung ulang sesaat sebelum push — file ini tidak bisa memuat sha256 dirinya sendiri yang final; lihat §3.2) |
| `desktop-scale-after-login.png` | 22.740 B | 13:10:20 | `6d50f581cfc8c1e7f52a3e6dc5d8af33e5f18fd1ca6276af366cdfd3c0a9758c` |
| `desktop-scale-after.png` | 100.124 B | 13:10:20 | `11b68bb744f180cf29987a426d564f18b48dea7541d53cc38415cac095db588b` |
| `desktop-scale-before-login.png` | 41.741 B | 13:10:20 | `c62d5affaa4cd6e502c139c3d1c4abfeba3df47f99dadc6308a716e287bad6d9` |
| `desktop-scale-before.png` | 83.574 B | 13:10:20 | `cff1707edc4a7f9d4c809cfb0e6ac353d33804aa730cc7ed095c796877a7eebf` |
| `fullscreen-strict-site-after-tabswitch.png` | 41.797 B | 13:10:20 | `0e5b468abbfe2ce7adc65b40a8faa5ec45ac484b13ed122cf1cf6360c08aaff2` |

Catatan: `VERIFY-FROM-ZERO-RUNBOOK.md` + `VERIFY-LIVE-OPTION-C-CHECKLIST.md`
di atas adalah versi sesudah revisi hash 2 Des ~04:10 WIB
(`5d1668e239ce` → `fea6c762c6d0`); sha256 keduanya dihitung sesudah
edit itu. `PUSH-MANIFEST-OPTION-C-DRAFT.md` sendiri juga berubah pada
revisi ini, jadi sha-nya di tabel tidak bisa final — hitung ulang
saat finalisasi push (§3.2).

### Atribusi batch 1 (cakupan: opsi (c) + nav-guard + history-back + perbaikan bug/perf)

- Opsi (c) + R1/R3/R4 + history-back: `lib/bridge-shim.ts` 1.378 → 1.444
  (opsi (c)) → 1.455 (R1/R3/R4) → **1.497 (history-back)**.
  Selisih 1.455 → 1.497 (+42 baris) seluruhnya dari history-back:
  nav-guard menyatakan eksplisit shim TIDAK disentuh
  (`FIX-NAV-GUARD-WORKER.md` §1), dan tidak ada edit shim lain
  antara snapshot 1.455 dan sekarang (mtime shim 16:48:51 UTC).
  Blok history-back di file saat ini: guard `traverse` + komentar
  12 baris (`:1424-1436`), kalimat §9 (`:170-174`), komentar
  §6b (`:1379-1388`), komentar popstate khusus-ujian (`:546-555` +
  gate `:556`), dan penulisan ulang komentar (`:68-72`, `:506-511`,
  `:1358-1360`). Rincian: `FIX-HISTORY-BACK-WORKER.md` §Perubahan.
- Nav-guard: hanya `app/page.tsx` (guard pending-nav 5 dtk,
  `FIX-NAV-GUARD-WORKER.md`); shim tidak disentuh, hash saat itu tetap
  `5d1668e239ce`.
- `app/page.tsx` kini 46.078 B (dari 37.451 B di §1): B0
  `allowFullScreen` + nav-guard + pemisahan `src`/`tab.path`
  history-back.

## 1c. Revisi inventaris — perubahan sesudah §1b (2 Des 2026 ~05:50 WIB, verifikasi dari-nol run 3)

Dihitung ulang oleh agen verifikasi dari-nol run 3 sebelum gate dijalankan.
§1b tetap sebagai snapshot 2 Des ~04:10 WIB; tabel di bawah ini yang berlaku
saat ini. Shim TIDAK berubah: `lib/bridge-shim.ts` 1.497 baris, sha
`b1cdbfed…`, `BRIDGE_SHIM_MIN_HASH = fea6c762c6d0`,
`lib/bridge-shim.min.ts` sha `0e50d543…` (24.418 B) — semua cocok dengan §1b.

### Diubah sesudah §1b (sha256 lokal ≠ §1b)

| File | Ukuran lama → baru | sha256 lama (§1b) → baru |
|---|---|---|
| `lib/proxy.ts` | 52.346 B → **56.490 B** | `0255466e…` → **`6c77f5a0549baa7e2f524b6a9b28a5252eb3755293363cb0af0c82ce66ff804b`** (mtime 1 Des 22:46:39 UTC — perbaikan relay: strip header `x-forwarded-*` + `ProxyAgent allowH2:false` + retry 1× timeout 15 dtk; shim tidak disentuh) |
| `scripts/test-option-c.cjs` | 29.006 B → **32.335 B** | `46fdaf62…` → **`1730c0ed23416844e1f88f774c4c2739f5910eeeb0df308a0330d8078f8ce1f6`** (mtime 1 Des 21:14:09 UTC — diperbarui untuk situs ketat v3; 23 cek runtime) |
| `scripts/test-fake-all-detect.cjs` | (tidak ada di §1b — saat itu cocok dengan remote) → **52.685 B** | → **`f733c40873f51dee24e0d50c92f1cd0bf07922b88b4e4933da22984f501f959c`** (mtime 1 Des 21:14:51 UTC — diperbarui untuk situs ketat v3; 51 cek runtime termasuk §I G1–G8) |

### Baru sesudah §1b (tidak ada di §1b; BUKAN bagian batch 1)

| File | Ukuran | sha256 lokal |
|---|---|---|
| `BATCH2-MERGE-REPORT.md` | 17.525 B | `9047db37f6f663968d5dc67ae8d80f1ba1f43a46cd3089a618d5b1676eaede3b` |
| `BATCH2-MERGE.diff` | 312.010 B | `f78357c9a77fb72df976ec783d145e478cc37f18767764d541ee6e770896cae2` |

Keduanya dari agen persiapan merge batch 2 (anti-cheat + instant + rebrand),
2 Des ~04:07–04:35 WIB; laporan itu sendiri menyatakan tree utama TIDAK
diubah kecuali dua file baru ini dan patch BELUM di-apply. Di luar cakupan
batch 1 — dicatat di sini supaya tidak tertukar dengan file batch 1 saat push.

### Disentuh tapi sha TIDAK berubah (mtime saja)

- `lib/bridge-shim.min.ts` (sha `0e50d543…` tetap), `middleware.ts`
  (sha `2538965b…` tetap), `VERIFY-FROM-ZERO-RUNBOOK.md`
  (sha `c8601f01…` tetap), `VERIFY-LIVE-OPTION-C-CHECKLIST.md`
  (sha `cf23ffe4…` tetap). `tsconfig.tsbuildinfo` artefak build, abaikan.

### Dampak pada batch

- Batch 4 berubah isinya: `lib/proxy.ts` kini versi perbaikan relay
  (sha `6c77f5a0…`, 56.490 B).
- Batch 2 berubah isinya: `scripts/test-option-c.cjs` kini versi v3
  (sha `1730c0ed…`, 32.335 B).
- Batch 6 berubah isinya: `scripts/test-fake-all-detect.cjs` kini versi v3
  (sha `f733c408…`, 52.685 B) — file ini belum masuk batch mana pun di §2;
  masukkan ke Batch 6 (atau Batch 2 bersama test-option-c) saat finalisasi.
- Total gate run 3: **325** (51 + 47 + 24 + 62 + 50 + 51 + 23 + 17) + E1–E8,
  menggantikan 298+17: fake-all naik 41 → 51 (v3, §I G1–G8).

## 2. Batch DRAFT (urutan push — HANYA SETELAH BLOKIR DICABUT)

### Batch 1 — kode inti opsi (c) + R1/R3/R4 + nav-guard + history-back + B0 [siap isi, BELUM siap push]

- `lib/bridge-shim.ts`
- `lib/bridge-shim.min.ts`
- `app/page.tsx` (ikut `allowFullScreen` + nav-guard + pemisahan
  `src`/`tab.path` history-back; bila perbaikan bug navigasi
  address-bar menyentuh file ini lagi, batch ini berubah)

Commit message (usulan):
`feat: option (c) — hold native requestFullscreen on exam pages only (R1/R3/R4) + history-back traverse/popstate fix + allowFullScreen`

### Batch 2 — tes opsi (c) [file sudah ada, hasil run BELUM hijau]

- `scripts/test-option-c.cjs`

Commit message (usulan):
`test: Playwright gate for option (c) fullscreen hold (360px + 1280px)`

### Batch 3 — laporan opsi (c) + review + scan + audit celah

- `FIX-OPTION-C-WORKER.md`
- `REVIEW-OPTION-C.md`
- `SCAN-ASESMEN-KETAT-V3.md`
- `STRICT-GAP-AUDIT.md`
- `FIX-FAKE-ALL-DETECT-REPORT.md`
- `FIX-NAV-GUARD-WORKER.md`
- `FIX-HISTORY-BACK-WORKER.md`
- `SCAN-ASESMEN-KETAT-V4.md`
- `desktop-scale-after-login.png`, `desktop-scale-after.png`, `desktop-scale-before-login.png`, `desktop-scale-before.png`, `fullscreen-strict-site-after-tabswitch.png` (bukti screenshot desktop-scale + tabswitch)

Commit message (usulan):
`docs: option (c) worker + review reports, strict-site scan v3, gap audit`

### Batch 4 — kode inti performa+bug [stabil sejak 15:13 UTC]

- `lib/proxy.ts`
- `middleware.ts`
- `next.config.ts`
- `app/web/[...parts]/route.ts`
- `app/globals.css`
- `app/page.tsx` (sudah di Batch 1 — bila Batch 1 mendahului, file ini
  tidak di-push dua kali; atur urutan batch saat finalisasi)

Commit message (usulan):
`fix: perf + bug round (proxy hardening, tab-poll, smooth)`

### Batch 5 — tes + laporan performa+bug

- `scripts/test-perf-bug.cjs`
- `FIX-PERF-BUG-WORKER.md`

Commit message (usulan):
`test+docs: perf/bug verification suite + worker report`

### Batch 6 — runbook + checklist + laporan verifikasi-dari-nol

- `VERIFY-FROM-ZERO-RUNBOOK.md`
- `VERIFY-LIVE-OPTION-C-CHECKLIST.md`
- `VERIFY-FROM-ZERO-REPORT.md`
- `VERIFY-FROM-ZERO-REPORT-2.md`

Commit message (usulan):
`docs: verify-from-zero runbook, live checklist, verification report`

### Batch 7 — manifest final (setelah semua batch di atas lolos)

- `PUSH-MANIFEST-OPTION-C.md` *(nama final; file DRAFT ini
  `PUSH-MANIFEST-OPTION-C-DRAFT.md` TIDAK di-push — diganti file final)*
- Perbarui `PUSH-DEPLOY-REPORT.md` bila ada laporan push/deploy baru.

## 3. Cara verifikasi tiap batch

Setelah **setiap** batch, sebelum batch berikutnya:

1. `github call-read-tool --name list_commits --arguments-json
   '{"owner":"prataava","repo":"pijar-web-public","page":1,"perPage":5}'`
   — HEAD baru harus muncul dengan pesan commit batch tersebut; catat SHA.
2. Bandingkan SHA + isi file: ambil file remote via
   `get_file_contents` (owner `prataava`, repo `pijar-web-public`,
   path file, branch `main`) lalu `sha256sum` kontennya — harus sama
   dengan sha256 lokal di §1 (hitung ulang sha256 lokal saat finalisasi
   karena file bisa berubah lagi sebelum push).
3. Bila hash tidak cocok → JANGAN lanjut; selidiki selisih dulu.
4. Setelah semua batch: `list_commits` — total commit baru = jumlah batch
   yang di-push; lalu verifikasi live di
   https://pijar-web-public.vercel.app/ (Vercel auto-deploy dari `main`)
   + cek `/shim.js?v=fea6c762c6d0` (hash opsi (c) + R1/R3/R4 + history-back) berubah dari
   sebelumnya (`64a5124c73b4` yang live saat ini).

## 4. Yang masih menunggu sebelum blokir dicabut

- [ ] Bug navigasi address-bar diperbaiki (guard pending-nav 5 dtk <
      latensi first-fetch relay ~9,6 dtk ke
      `asesmen-super-ketat.vercel.app`; tab di-revert ke login sebelum
      iframe sempat commit) — lihat `VERIFY-FROM-ZERO-REPORT.md`.
- [ ] Verifikasi dari nol diulang penuh dan hijau 298+17
      (anti-detect 51 + proxy-audit 47 + any-link 24 + stay-smooth-hide 62
      + desktop-scale 50 + fake-all 41 + option-c 23 + perf-bug 17)
      + E1–E8.
- [x] Inventarisasi ulang penuh (`find` + `sha256` semua file) —
      SELESAI 2 Des ~04:10 WIB, lihat §1b (byte-diff vs clone remote).
      Batch 1 bisa berubah lagi bila perbaikan bug menyentuh `app/page.tsx`
      — bila begitu, inventarisasi wajib diulang sebelum finalisasi.
- [ ] Tulis manifest FINAL (`PUSH-MANIFEST-OPTION-C.md`), hapus tanda
      BLOCKED/DRAFT.
- [ ] Push HANYA setelah manifest final + persetujuan push seperti biasa
      (push-files butuh approval; batch kecil seperti pola sebelumnya).

## 1d. Revisi inventaris — perubahan sesudah §1c (2 Des 2026 ~06:25 WIB, agen persiapan manifest + push)

Dihitung ulang dari disk oleh agen persiapan manifest + push, SEBELUM gate
hijau, supaya push batch 1 + 4 bisa jalan tanpa jeda begitu gate hijau.
§1b dan §1c tetap sebagai snapshot masing-masing; tabel di bawah ini yang
berlaku saat ini. JANGAN push dari manifest ini — gate belum hijau
(lihat header BLOCKED di atas).

### Diubah sesudah §1c (sha256 lokal ≠ §1c)

| File | Ukuran lama → baru | sha256 lama (§1c) → baru |
|---|---|---|
| `lib/proxy.ts` | 52.346 B (§1b) → 56.490 B (§1c) → **57.503 B** | `0255466e…` (§1b) → `6c77f5a0…` (§1c) → **`1af1f96c8e7367338718655f8c1410597bc05422bb08081cdd49b18af5049c5d`** (mtime 1 Des 23:10:48 UTC; +1.013 B vs §1c — berubah LAGI sesudah §1c; penyebab perubahan ini tidak terdokumentasi di tree — periksa isi/diff sebelum push, jangan asumsi isinya masih versi relay-fix §1c) |

### TIDAK berubah sesudah §1c (sha256 lokal = §1b/§1c) — dikonfirmasi hitung ulang dari disk

- `lib/bridge-shim.ts`: 1.497 baris, 78.540 B,
  sha `b1cdbfed35ca2264f85241575763b27ad2083533f3de68f18a35c1c17b1e97a8`
  (= §1b). `BRIDGE_SHIM_MIN_HASH = fea6c762c6d0` — shim TIDAK berubah.
- `lib/bridge-shim.min.ts`: 24.418 B,
  sha `0e50d5431fb4dcda24cdc21134750b0f86830ed959b909099eaa8b7dc8d404c3`
  (= §1b); `BRIDGE_SHIM_MIN_BYTES = 22969` (66.139 → 22.969, 34,7%).
  mtime tersentuh 22:46:48 UTC, sha tetap.
- `app/web/[...parts]/route.ts`: 1.414 B,
  sha `e0ed8bea65604ccb74eaee758160ba361818d3c469133bfe83a4596b920f518b`
  (= §1b) — TIDAK berubah.
- `app/page.tsx`: 46.078 B,
  sha `7493addfdbffd344c5f3d39807ac1a0395fe9308b4e2a73d73f34a5cdfb941d8`
  (= §1b) — TIDAK berubah.
- `middleware.ts`: 1.961 B, sha `2538965b09dc564e272fb71c75e8f673aabd8883b18be63237dd27c4747e2f16`
  (= §1b) — TIDAK berubah (mtime tersentuh 22:46:36 UTC, sha tetap).
- `next.config.ts`: 1.457 B, sha `f79a6f883900a69354d7d86908affcefc8a247e06e7a2bc619dd725aadf60f46`
  (= §1b) — TIDAK berubah.
- `app/globals.css`: 11.269 B, sha `25169bd7e85782e4cc760d5cac0491c840877b1b7ae08fe15f924cd29444a195`
  (= §1b) — TIDAK berubah.

### File yang sedang diedit agen lain — sha TIDAK final, hitung ulang saat push

- `scripts/test-fake-all-detect.cjs` sedang diedit agen lain saat §1d ini
  ditulis (suite 6 diulang karena artefak pembacaan trail G2).
  Ukuran saat ini **55.708 B** (mtime 1 Des 23:16:53 UTC), naik dari
  52.685 B / sha `f733c408…` di §1c. **JANGAN catat sha-nya sebagai final
  di sini; hitung ulang sha256 + ukuran sesaat sebelum push batch 6
  (atau batch 2, bila file ini dipindah ke sana).**

### Dampak pada batch

- Batch 1 TIDAK berubah isinya: `lib/bridge-shim.ts`,
  `lib/bridge-shim.min.ts`, `app/page.tsx` — semua sha = §1b.
  Paths file siap: `/tmp/push-batch1.paths`.
- Batch 4 berubah isinya LAGI: `lib/proxy.ts` kini sha `1af1f96c8…`
  (57.503 B), menggantikan `6c77f5a0…` (56.490 B) dari §1c; empat file
  lain batch 4 (`middleware.ts`, `next.config.ts`,
  `app/web/[...parts]/route.ts`, `app/globals.css`) TIDAK berubah.
  Paths file siap: `/tmp/push-batch4.paths`.
- `app/page.tsx` ada di batch 1 DAN batch 4 (lihat §2): bila batch 1
  mendahului, file ini tidak di-push dua kali.
- Remote HEAD saat §1d: **`3227b7a33a3b0c5465afabc054607cbd910e8ba2`** —
  TIDAK berubah (dikonfirmasi via `github list_commits`, 2 Des ~06:25 WIB).
  Cek sync base tiap path batch 1 + 4 (sync record +
  `list_commits --path`): commit terbaru yang menyentuh tiap path SAMA
  PERSIS dengan sync base tercatat — TIDAK ADA divergensi (lihat
  `PUSH-MANIFEST-OPTION-C.md` header/laporan persiapan untuk rincian).
- File manifest ini sendiri berubah pada revisi §1d — sha256-nya
  TIDAK bisa final di sini; hitung ulang sesaat sebelum push (§3.2).
