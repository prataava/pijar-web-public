# BATCH-2 MERGE REPORT — Anti-Cheat + Instant + Rebrand

**Tanggal:** 2 Des 2026, ~04:07–04:35 WIB
**Penyusun:** agen persiapan merge batch 2 (subagent, depth 2)
**Patch gabungan:** `BATCH2-MERGE.diff` (5.844 baris, 312.010 byte, sha256 `f78357c9a77fb72d…`)
**Laporan ini:** `BATCH2-MERGE-REPORT.md`
**Tree utama TIDAK diubah kecuali dua file baru ini** (`.diff` + laporan).
Tidak ada push. Tidak ada edit file kode di tree utama.

## 0. Ringkasan eksekutif

Tiga patch siap di salinan berhasil digabung ke satu patch yang siap
apply ke tree utama **pasca-batch-1** (opsi c + nav-guard + history-back +
bug/perf). Patch diterapkan ke salinan throwaway `/tmp/pijar-batch2`,
lalu **direproduksi ulang dari patch itu sendiri** ke salinan verifikasi
kedua `/tmp/pijar-batch2-verify` — hasil byte-identik, `tsc --noEmit`
0 error di kedua salinan, `npm run build` exit 0, smoke test HTTP lolos.

**Hash shim final bila patch diterapkan:**
`BRIDGE_SHIM_MIN_HASH = "eebaa1c11564"` (sebelumnya `fea6c762c6d0`).
Shim: 1.497 → **1.754 baris**; minified 22.969 → **27.063 karakter**,
marker 30/30 OK. sha256 file min: `9e3a465eeb360ddcca49bb75c481deb399372c7e39c7cc76f1b616848cb42a70`.

## 1. Cara apply (urutan persis)

Jalankan di tree utama `~/workspace/pijar-web-public`:

```sh
cd ~/workspace/pijar-web-public
patch -p1 --dry-run < BATCH2-MERGE.diff   # harus OK semua 19 file
patch -p1 < BATCH2-MERGE.diff
mkdir -p public
cp ~/workspace/pijar-web-public-rebrand/public/favicon.ico public/
cp ~/workspace/pijar-web-public-rebrand/public/pijar-logo.png public/
# (patch menghapus public/favicon.svg; bila patch juga menghapus
#  direktori public/ yang kosong, mkdir -p di atas mengembalikannya.)
npx tsc --noEmit
npm run build
```

Catatan:

- File biner **tidak ada di dalam `.diff`** (patch teks tidak membawa
  biner): `public/favicon.ico` (115.657 B, sha256
  `e50d469859ebe044c3add1fe45f77dde3fa2fc6b96d1fe2479541bf529eb5fc0`)
  dan `public/pijar-logo.png` (15.963 B, sha256
  `75605f30ba2c5fc062acbc31f362c5463d84746a26e2feaa00c7bd0b0ba6625f`)
  — keduanya sudah diverifikasi sama dengan hash di REBRAND-PATCH.md.
- `public/favicon.svg` **dihapus oleh patch** (diff penghapusan penuh).
- `research/` TIDAK disentuh dan TIDAK masuk patch.
- Setelah apply, `npm run build` menjalankan `prebuild`
  (`node scripts/minify-shim.cjs`) yang meregenerasi
  `lib/bridge-shim.min.ts` secara deterministik — hash hasil regenerasi
  harus tetap `eebaa1c11564`; bila berbeda, JANGAN lanjut (shim tidak
  sesuai patch).

## 2. Isi patch (19 file teks)

| File | Main → Batch 2 | Sumber |
|---|---|---|
| `lib/bridge-shim.ts` | 1.497 → 1.754 baris | anti-cheat (hanya penambahan; lihat §3.1) |
| `lib/bridge-shim.min.ts` | diregenerasi (27.063 chars) | generated dari shim di atas |
| `scripts/minify-shim.cjs` | 143 → 146 baris | anti-cheat (MARKERS 27 → 30) |
| `lib/proxy.ts` | 1.304 → 1.844 baris | instant-cache + instant-proxy |
| `next.config.ts` | 36 → 61 baris | instant-cache (diretarget, lihat §3.4) |
| `app/page.tsx` | 1.147 → 1.636 baris | mobile + paint + prefetch + tabs + rebrand |
| `app/layout.tsx` | 29 → 63 baris | paint + rebrand |
| `app/globals.css` | 528 → 735 baris | mobile + paint + tabs + rebrand |
| `middleware.ts` | 47 → 46 baris | rebrand (hapus pengecualian favicon.svg) |
| `README.md` | judul → `# Pijar Sekolah` | rebrand |
| `lib/prefetch.ts` | BARU, 261 baris | instant-prefetch |
| `lib/prefetch-map.ts` | BARU, 890 baris | instant-apimap (peta 41 endpoint) |
| `lib/prefetch-safety.ts` | BARU, 464 baris | instant-safety (aturan, referensi — lihat §5.2) |
| `scripts/test-anti-cheat-search.cjs` | BARU, 633 baris | anti-cheat (suite A–H) |
| `scripts/test-f5-headed.cjs` | BARU, 256 baris | anti-cheat (headed + XTest) |
| `scripts/sendkey-xtest.py` | BARU, 69 baris | anti-cheat (pengirim kunci X11) |
| `scripts/measure-instant.cjs` | BARU, 479 baris | instant-measure (harness ukur) |
| `INSTANT-BASELINE.json` | BARU, 221 baris | instant-measure (data baseline) |
| `public/favicon.svg` | DIHAPUS | rebrand |

Yang **sengaja TIDAK masuk patch**:

- `lib/bridge-shim.ts` versi salinan rebrand (1.444 baris — LEBIH TUA
  dari base, menghilangkan perbaikan R1/R3/R4 + `EXAM_HOSTS`; lihat
  §3.5) dan `app/page.tsx` / `app/globals.css` / `middleware.ts`
  versi rebrand yang kedaluwarsa — hanya hunk rebrand yang masih
  berlaku yang diambil (judul, favicon, tombol brand, CSS `.brand`).
- Hunk `app/page.tsx` patch anti-cheat (guard 5 dtk → 30 dtk) —
  superseded oleh FIX-NAV-GUARD di main (30 dtk + in-flight 45 dtk +
  `from`), sesuai peringatan ANTI-CHEAT-REPORT.md §6.
- File-file bookkeeping salinan (`*.patch`, `*.md` laporan tiap agen,
  `SHIM-SNAPSHOT.txt`, `INSTANT-BASELINE.md`, `.next/`,
  `tsconfig.tsbuildinfo`, `node_modules/`).

## 3. Konflik yang diselesaikan

### 3.1 Shim: patch anti-cheat MENGEMBALIKAN (revert) FIX-HISTORY-BACK

**Temuan terpenting.** `ANTI-CHEAT-PATCH.diff` dibuat sebagai diff
main → salinan, dan salinan anti-cheat dibuat SEBELUM history-back
mendarat di shim. Akibatnya patch itu, bila diterapkan mentah, akan
**menghapus** seluruh FIX-HISTORY-BACK dari shim:

- `if (type === "popstate" && isExamPage())` → `if (type === "popstate")`
  (popstate diblokir di SEMUA halaman lagi — portal SPA akan freeze
  saat back/forward, persis bug yang diperbaiki history-back);
- penghapusan guard `if (e.navigationType === "traverse") return;`
  (traversal back/forward dicegat lagi → URL hibrida
  `/web/<host>/smaspergcikinijakarta/login` yang 404);
- penghapusan semua komentar FIX-HISTORY-BACK.

**Penyelesaian:** patch anti-cheat difilter — hanya 6 hunk penambahan
yang diterapkan (komentar F5/paste/fingerprint, `__isReloadCombo`,
`preventDefault` F5/Ctrl+R di halaman ujian, paste chunking 30,
multi-monitor + fingerprint pinning, video P21). 7 hunk revert
(65, 167, 505, 543, 1354, 1375, 1421) **DIBUANG**. Verifikasi:
`diff` shim hasil merge vs shim salinan anti-cheat hanya menunjukkan
baris-baris FIX-HISTORY-BACK (yang dipertahankan) — tidak ada selisih
lain. Shim hasil merge = salinan anti-cheat + history-back.

### 3.2 Paint: patch paint MENGEMBALIKAN (revert) FIX-NAV-GUARD

`INSTANT-PAINT.patch` juga dibuat dari salinan pra-batch-1 dan berisi
penghapusan eksplisit: konstanta `PENDING_NAV_GUARD_MS` /
`PENDING_NAV_IN_FLIGHT_MS`, helper `sameTarget`, tipe `pendingNavRef`
(`from`), dan seluruh logika `applyReported`/`navigateActive` versi
nav-guard — diganti versi 5 detik lama. Menerapkannya mentah akan
mengembalikan bug "navigasi address bar ke situs lambat ter-revert ke
login setelah ~5 dtk" (temuan paint report sendiri §"Temuan penting").

**Penyelesaian:** patch paint TIDAK diterapkan sebagai patch; hanya
penambahan paint yang diekstrak manual: `PRE_PAINT_SCRIPT` + preload
shim di `layout.tsx`, variabel `--ip-*` + skeleton CSS di
`globals.css`, `readyByTab`/`checkContentReady`/`measured`/overlay
skeleton di `page.tsx`. `applyReported`, `pendingNavRef`, dan
`navigateActive` versi nav-guard dipertahankan utuh.

### 3.3 page.tsx: navigateActive (prefetch × mobile × nav-guard)

Tiga patch menyentuh fungsi yang sama; hasil gabungan (sesuai aturan
tugas):

```ts
const target = resolveAddress(raw);
desktopStampRef.current = desktopMode;   // mobile — tepat setelah
// resolve, sebelum blok capture `from`
// ... adopsi staged tab (prefetch; pendingNav pakai `from: null`
// karena tab staged tidak punya dokumen sebelumnya) ...
let from: Target | null = null;          // nav-guard — capture dari
// contentWindow, dipertahankan utuh
pendingNavRef.current[activeId] = { ...target, at: Date.now(), from };
setTabs((prev) => prev.filter((t) => !t.staged).map(... src: iframeSrc(target, desktopStampRef.current) ...));
```

Deps akhir `[activeId, desktopMode]`. `displayAddress({...})` di jalur
staged ditambah `src: ""` (tipe `Tab` main mewajibkan `src`).

Adaptasi terkait (bukan di patch asli, didokumentasikan di kode):

- **Stored `src` dipertahankan.** Main memakai `src={tab.src}`
  (FIX-HISTORY-BACK), bukan `src={iframeSrc(tab, desktopMode)}` yang
  dihitung ulang tiap render seperti di base para patch. Maka:
  `iframeSrc` didelegasikan ke `relayUrlForTab` (prefetch) dengan
  parameter `desktopStamp`; semua situs konstruksi `src`
  (navigate/reload/new-tab/restore/stage) memakai
  `desktopStampRef.current`; render memakai
  `src={tab.deferred ? undefined : tab.src}`; `onLoad` memakai
  `isStagedKey(tab.src)`.
- **`stageForDraft` kini meneruskan mode ke `newTab`** — `newTab`
  main punya parameter `desktop` (default `true`); tanpa ini, staged
  tab saat mode mobile akan salah tercap `__pijar_desktop=1`.
- **`readPersistedState` membangun ulang objek tab** (prefetch) —
  ditambah `src: ""` karena `Tab` main mewajibkan `src` (effect
  restore menghitung ulangnya segera).

### 3.4 Toggle desktop: mobile MEMBALIKKAN keputusan batch 1

Main (FIX-HISTORY-BACK) menulis ulang `src` SEMUA tab saat toggle —
semua iframe reload dengan param mode baru. Patch mobile menuntut
sebaliknya: toggle TIDAK boleh me-reload iframe (stall ~1,5 dtk +
refetch 1,5–2 dtk per tab + risiko reload di tengah ujian).

**Penyelesaian:** perilaku mobile yang dipakai — toggle = scale +
`broadcastDesktopMode(next)` (postMessage ke semua iframe; shim
menyimpan ke sessionStorage) + `dropStaged("desktop-mode-changed")`.
Penulisan ulang `src` di handler toggle **dihapus** (dengan komentar
`BATCH-2 MERGE` yang menjelaskan pembalikan ini). Konsekuensi:
`src` tiap tab menyimpan param mode lama sampai navigasi berikutnya
di tab itu; shim mendapat mode baru lewat broadcast/notify, jadi
navigasi SPA berikutnya tetap benar. **Perlu keputusan parent/user:**
ini pembalikan keputusan batch 1 yang disengaja — bila ditolak,
kembalikan blok `setTabs(... src: iframeSrc(t, next) ...)` dan hapus
`broadcastDesktopMode` dari handler (satu hunk).

Adaptasi terkait: kunci skeleton paint (`${id}:${reloadKey}:${mode}`)
**dihapus komponen modenya** menjadi `${id}:${reloadKey}` — karena
toggle tidak lagi me-reload, ganti mode bukan dokumen baru dan tidak
boleh memunculkan skeleton sesaat. Komentar penjelas ada di kode.

### 3.5 Shim salinan rebrand: STALE — dibuang

Shim salinan rebrand (1.444 baris) dibuat dari snapshot yang lebih tua
dari base: tidak punya perbaikan R1/R3/R4 (legacy
`webkitRequestFullScreen`/`webkitCancelFullScreen`,
`webkitIsFullScreen` flag-based, `EXAM_HOSTS`). Selisihnya vs base
adalah REGRESI, bukan perubahan rebrand. Tidak satu baris pun dari
shim rebrand yang diambil.

### 3.6 proxy.ts: cache × proxy (tumpang tindih ringan)

Kedua patch berbasis proxy 1.304 baris yang sama dengan main — urutan
apply cache dulu, lalu proxy. Satu-satunya titik sentuh bersama adalah
blok komentar header (~baris 109–110): hunk proxy #1 masuk dengan
fuzz 2, isi komentar hasil gabungan sudah diperiksa dan koheren.
Hasil akhir 1.844 baris = 1.304 + 79 (cache) + 461 (proxy).

### 3.7 next.config.ts: cache × rebrand

Patch cache memberi aturan cache 1 hari untuk `/favicon.svg`; rebrand
menghapus file itu. Aturan **diretarget** ke aset rebrand:
`/favicon.ico` + `/pijar-logo.png` (aturan sama, 1 hari + SWR),
dengan komentar `BATCH-2 MERGE`.

### 3.8 globals.css: empat patch, tiga titik sentuh bersama

- `.content-frame-scaled` (mobile `will-change` × paint selector
  ganda + var `--ip-*`): digabung dalam satu rule
  `.content-frame.content-frame-scaled`.
- `.content-frame { position: relative; }` (tabs "jangkar tab hangat" ×
  paint "jangkar skeleton"): satu baris, komentar gabungan.
- Sisipan setelah `.content-frame iframe` (paint skeleton × tabs
  `.tab-inactive`/`.tab-cold`): keduanya dimasukkan berurutan
  (skeleton, lalu warm/cold).
- `.brand` (rebrand) + media query ≤480px: tanpa tumpang tindih.

### 3.9 openNewTab / closeTab / switcher (tabs × prefetch × mobile)

Digabung ketiganya: `openNewTab` = stamp + `dropStaged` + `setWarmId`
deps `[activeId, desktopMode, dropStaged]`; `closeTab` = reset
`warmId` + hitung tab visible saja + `activateTab` fallback + stamp
saat tab pengganti, deps `[tabs, activeId, warmId, desktopMode,
activateTab]`; panel switcher = `visibleTabs` + `warmTab` saat
hover/fokus + `setWarmId(activeId)` + `activateTab` saat klik/Enter.

## 4. Hasil verifikasi (salinan throwaway `/tmp/pijar-batch2`)

| Cek | Hasil |
|---|---|
| `npx tsc --noEmit` (throwaway, baseline sebelum merge: 0 error) | **0 error** |
| `npm run build` (throwaway) | **exit 0** — `/` 7,35 kB / First Load 110 kB (sebelumnya 6,51 kB / 109 kB di salinan prefetch — naik wajar: brand + skeleton + prefetch) |
| `node scripts/minify-shim.cjs` | 80.232 → 27.063 chars (33,7%), hash `eebaa1c11564`, marker 30/30 OK |
| Smoke test server prod `:3322` | `/` 200 + `<title>Pijar Sekolah</title>`; `/shim.js?v=eebaa1c11564` 200 (27.063 B); `/favicon.ico` 200 (115.657 B); `/pijar-logo.png` 200 (15.963 B) |
| Reproduksibilitas patch | Patch diterapkan ke salinan segar `/tmp/pijar-batch2-verify` (dry-run OK, apply OK, 19/19 file) → **byte-identik** dengan throwaway; `tsc --noEmit` di salinan verifikasi **0 error** |

**Tidak dijalankan** (di luar lingkup tugas ini, perlu browser +
server staging): suite Playwright (`test-anti-cheat-search`,
`test-f5-headed`, `test-fake-all-detect`, `test-option-c`,
`test-any-link`, `test-stay-smooth-hide`, `test-proxy-audit`),
pengukuran `measure-instant.cjs`, dan segala uji live (login asli,
ujian Pijar, HP fisik).

## 5. Risiko yang tersisa / perlu keputusan

### 5.1 Perlu keputusan parent (sebelum push)

1. **Toggle desktop tanpa reload (§3.4)** — pembalikan keputusan
   batch 1. Bila ditolak, satu hunk di handler toggle.
2. **Safety gate prefetch TIDAK terpasang (§5.2).**

### 5.2 Prefetch vs aturan safety — KONFLIK yang belum diselesaikan

`lib/prefetch-safety.ts` (aturan penjaga) **tidak diimpor** oleh
implementasi prefetch; `lib/prefetch.ts` memakai allow-list-nya
sendiri (`isPrefetchable`). Perbedaan material:

- Safety (§6.1) mensyaratkan SATU-SATUNYA gerbang prefetch adalah
  `isSafeToPrefetch`, dan §6.5 menyatakan gabung DITOLAK bila ada
  jalur prefetch di luar gerbang itu atau ada request prefetch ke
  exam/CBT/API.
- Implementasi prefetch adalah **staged tab** (iframe GET halaman),
  bukan `fetch()` API — tetapi men-stage path portal pasca-login
  (`/tugas`, `/nilai`, …) akan mem-boot SPA di iframe itu, dan SPA
  akan memanggil API datanya sendiri. Itu traffic API spekulatif
  yang menurut safety B5 ("API Pijar non-statis — GET API bisa
  stateful") tidak boleh di-prefetch.
- Yang SUDAH dipatuhi implementasi: tidak ada staged tab ujian
  (deny-list exam/CBT/asesmen), idle warm-up mati total saat tab
  ujian aktif, tab ujian tidak pernah `deferred`, tidak ada prefetch
  ke URL ber-token/aksi, tidak ada iframe tersembunyi untuk
  `fetch()` (staged tab adalah iframe tab biasa yang akan tampil).

Keputusan yang perlu diambil: (a) terima staged-tab apa adanya
(prefetch = navigasi user yang dipercepat — argumen agen prefetch),
(b) batasi staging hanya untuk halaman generik + shell login (sesuai
allowlist safety A4/A5), atau (c) sambungkan `isSafeToPrefetch`
sebagai gerbang di `stageForDraft`/`warmTab` sebelum merge ini
di-push. File `lib/prefetch-safety.ts` disertakan sebagai referensi
(belum diimpor) agar opsi (c) bisa dikerjakan tanpa mencari ulang.

### 5.3 Hal lain yang belum terverifikasi

- **Suite anti-cheat divalidasi terhadap situs uji v2**, sementara
  situs kini **v3** (22:20–23:10 WIB 1 Des; user menyetujui v3
  sebagai target 04:05 WIB 2 Des). `test-anti-cheat-search.cjs` /
  `test-f5-headed.cjs` perlu diulang terhadap v3 sebelum klaim
  "tertutup" dipakai untuk push.
- **`lib/prefetch-map.ts` tidak diimpor file mana pun** (data-only,
  sesuai laporan apimap) — peta 41 endpoint belum dipakai kode;
  prefetch data API menu **tidak diimplementasikan** di batch ini
  (hanya staged tab + warm tab).
- **Fingerprint berubah bila mode desktop di-toggle di tengah ujian**
  (anti-cheat report §5.7) — kini toggle tidak me-reload, jadi
  perubahan fingerprint terjadi tanpa reload; tetap: satu mode per
  ujian.
- **`/favicon.svg` kini 200 dari upstream**, bukan 404: middleware
  tidak lagi mengecualikannya, jadi request lama ke `/favicon.svg`
  di-rewrite ke portal (`/pijar/portal/favicon.svg`) dan dijawab
  upstream (kemungkinan SPA fallback HTML). Tidak berbahaya (browser
  mengabaikan favicon yang bukan gambar), tapi bila ingin bersih,
  tambahkan 404 eksplisit di middleware.
- **Drift tree utama selama pengerjaan:** agen lain memperbarui
  `PUSH-MANIFEST-OPTION-C-DRAFT.md`,
  `scripts/test-fake-all-detect.cjs`, `scripts/test-option-c.cjs`
  (~04:10–04:14 WIB 2 Des, v3 + hash `fea6c762c6d0`) dan membuat
  `diag-proxy-tmp.mjs` di root — semuanya di luar batch 2 dan TIDAK
  masuk patch. Bila batch 1 mendarat setelah batch 2 disiapkan,
  periksa ulang ketiga file itu terhadap patch ini (tidak ada
  tumpang tindih isi dengan batch 2).
- Relay egress sempat tidak stabil (502) malam ini — bila suite
  Playwright gagal dengan 502 upstream, itu lingkungan, bukan
  regresi merge ini (bukti di ANTI-CHEAT-REPORT.md §4).

## 6. File hasil

- `~/workspace/pijar-web-public/BATCH2-MERGE.diff` — patch gabungan
  (19 file teks; biner lihat §1).
- `~/workspace/pijar-web-public/BATCH2-MERGE-REPORT.md` — laporan ini.
- Salinan kerja (throwaway, boleh dihapus):
  `/tmp/pijar-batch2/` (merge + build + smoke test),
  `/tmp/pijar-batch2-verify/` (reproduksi dari patch).
