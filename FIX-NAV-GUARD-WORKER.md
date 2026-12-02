# FIX-NAV-GUARD — Perbaikan bug guard navigasi address-bar

- Tanggal/jam (WIB): 1 Des 2026, ~22:46–23:20 WIB
- Agen: agen perbaikan bug guard navigasi address-bar
- Tree: `~/workspace/pijar-web-public` (repo `prataava/pijar-web-public`,
  remote HEAD `3227b7a3` + working copy opsi (c) + R1/R3/R4 + perbaikan ini)
- Satu-satunya file yang diubah: `app/page.tsx` (shim TIDAK disentuh —
  hash tetap `5d1668e239ce`, sha256 minified
  `19375ad47f3f44e29332287b12f3561819d27f43db5e4732f79861b442c93f62`)
- Tidak ada push. Tidak ada perubahan di `research/` atau alert
  secret-scanning.

## 1. Ringkasan

Skenario yang menggagalkan verifikasi-dari-nol di suite 6
(`test-fake-all-detect.cjs`, cek A1) kini **lolos 2× dari kondisi dingin**,
dan **suite penuh `test-fake-all-detect.cjs` hijau 41/41** serta
**`test-any-link.cjs` hijau 24/24** pada build yang diperbaiki. Akar
masalahnya adalah bug aplikasi nyata di guard pending-nav P1-5
(`app/page.tsx`): jendela guard 5 dtk lebih pendek dari latensi
first-fetch relay ke origin lambat, sehingga poll lokasi 300 ms
me-revert tab ke halaman lama tepat saat guard kedaluwarsa — sebelum
fetch relay sempat commit. Perbaikan membuat guard membedakan
"navigasi masih berjalan (belum commit sama sekali)" dari "navigasi
benar-benar basi", tanpa menghapus guardnya.

## 2. Akar masalah (dengan bukti)

Rantai kejadian yang terkarakterisasi di `VERIFY-FROM-ZERO-REPORT.md`
§"Kegagalan" dan terkonfirmasi ulang dalam pekerjaan ini:

1. User submit address bar `https://asesmen-super-ketat.vercel.app/` —
   `navigateActive` jalan: tab + address bar berubah ke host ketat.
2. Iframe **tidak pernah bernavigasi**: `contentWindow.location.href`
   tetap halaman login selama fetch relay berjalan; **nol request** ke
   `/web/asesmen-super-ketat…` di log server sampai fetch selesai.
3. Poll lokasi 300 ms (`syncTabFromFrame` → `applyReported`) membaca
   lokasi login dari dokumen lama. Selama guard 5 dtk laporan itu
   diabaikan; **tepat saat guard kedaluwarsa (~t+6 dtk)** laporan
   diterima dan tab di-revert ke login — `src` iframe ikut kembali ke
   login sehingga fetch relay yang sedang berjalan dibatalkan.
4. Guard 5 dtk < latensi first-fetch relay origin ini, yang terukur:

| Pengukuran | Hasil |
|---|---|
| `curl` langsung ke origin `asesmen-super-ketat.vercel.app` | **~0,9–1,0 dtk** (2×, 1 Des 22:5x WIB) |
| `curl` via relay staging 3210 (build lama, pool hangat) | **7,5 dtk** |
| `curl` via relay staging 3210 (laporan verifikasi-dari-nol, dingin) | **~9,2–9,6 dtk** (2×) |
| `curl` via relay server baru 3211 (build baru, pool dingin) | **9,60 dtk** |
| `t_land` browser R1 / R2 (Enter → iframe URL memuat host ketat) | **8,0 dtk / 10,4 dtk** |

Jadi bahkan dalam kondisi hangat pun relay butuh 7,5 dtk — selalu di
atas guard 5 dtk. Origin cepat (example.com, wikipedia.org) lolos
guard; origin lambat ini tidak. Ini bug aplikasi, bukan flake dan bukan
masalah shim. Konsisten dengan catatan lama "address-bar→exam tab flaky
1 in 3 runs" — kini terkarakterisasi penuh.

Mekanisme presisnya (kode lama `app/page.tsx:364-376`): `applyReported`
hanya mengenal dua keadaan — laporan cocok dengan navigasi yang diminta
(maka guard dihapus) atau tidak cocok (maka diabaikan selama 5 dtk,
lalu diterima). Ia tidak bisa membedakan "dokumen lama masih hidup
karena navigasi yang diminta belum commit" dari "dokumen lama yang
benar-benar basi". Padahal keduanya tampak identik dari sisi laporan:
sama-sama melaporkan lokasi lama.

## 3. Perbaikan

Prinsip: **tangkap lokasi dokumen yang sedang tampil (`from`) saat
navigasi diminta, dan bedakan tiga jenis laporan** — bukan sekadar
memperpanjang timer. Guard P1-5 dipertahankan (tujuan aslinya: pesan
basi tidak boleh menimpa navigasi user), tetapi kini ia tahu kapan
navigasi masih berjalan.

### 3.1 `app/page.tsx:29-40` — konstanta baru

```ts
const PENDING_NAV_GUARD_MS = 30_000;
const PENDING_NAV_IN_FLIGHT_MS = 45_000;
```

- `PENDING_NAV_GUARD_MS` (30 dtk, dulu 5 dtk): backstop bila `from`
  tidak tertangkap — laporan yang tidak cocok diabaikan selama ini.
  30 dtk memberi ~3× headroom di atas first-fetch terukur (~9,6 dtk).
- `PENDING_NAV_IN_FLIGHT_MS` (45 dtk): laporan dari dokumen lama
  (`from`) diabaikan selama ini — selaras dengan `waitIframeUrl` 45 dtk
  di `test-fake-all-detect.cjs` dan komentar suite ("First relay fetch
  to this origin can take ~25 s"). Cap ini juga batas atas: navigasi
  yang benar-benar gagal tidak menahan tab selamanya; setelah cap habis,
  laporan lama diterima dan tab revert seperti dulu.

### 3.2 `app/page.tsx:135-137` — helper `sameTarget`

```ts
function sameTarget(a: Target, b: Target): boolean {
  return a.kind === b.kind && a.host === b.host && samePath(a.path, b.path);
}
```

### 3.3 `app/page.tsx:355-373` — entri pending-nav kini menyimpan `from`

```ts
{ kind: TabKind; host: string; path: string; at: number; from: Target | null }
```

Komentar P1-5 ditulis ulang menjelaskan tiga jenis laporan.

### 3.4 `app/page.tsx:392-444` — `applyReported` ditulis ulang

Urutan keputusan baru (semua jalur yang menghapus guard tetap menghapusnya):

1. **Laporan == target yang diminta** → guard dihapus, laporan diterapkan
   (sama seperti dulu; ini jalur commit normal).
2. **Laporan == `from`** → dokumen lama masih hidup: navigasi yang
   diminta **belum commit sama sekali**. Diabaikan selama
   `PENDING_NAV_IN_FLIGHT_MS` (45 dtk); setelah cap habis, guard dihapus
   dan laporan diterima (tab revert — perilaku lama untuk navigasi yang
   benar-benar gagal). **Inilah cabang yang memperbaiki bug.**
3. **Laporan == lokasi ketiga** (bukan target, bukan `from`, dan `from`
   berhasil ditangkap) → dokumen yang hidup saat ini sudah di tempat
   lain: navigasi sudah commit ke sana (mis. redirect upstream yang
   diteruskan relay — proxy memakai `redirect: "manual"`, lihat
   `lib/proxy.ts:864-866,1172-1178`). Guard dihapus, tab disinkronkan
   ke kenyataan. Cabang ini menjaga sinkronisasi tab tetap cepat
   setelah redirect (dulu tertunda sampai guard 5 dtk habis).
4. **`from == null`** (iframe `about:blank` / sedang unload / lokasi
   tidak terbaca) → jendela `PENDING_NAV_GUARD_MS` (30 dtk) menjadi
   backstop untuk laporan yang tidak cocok; setelah itu guard dihapus
   dan laporan diterima.

Mengapa `from` dibaca dari `contentWindow` hidup, bukan dari tab
tercatat: tab tercatat bisa saja sudah berisi target navigasi
sebelumnya yang belum pernah commit (navigasi beruntun A→B→C di mana B
tidak sempat commit — dokumen yang hidup masih A, bukan B). Membaca
`contentWindow.location` pada saat `navigateActive` berjalan memberi
lokasi dokumen yang benar-benar tampil.

Mengapa cabang 3 aman (bukan kembalinya bug lama): laporan lokasi
ketiga hanya bisa datang dari dokumen yang **hidup saat ini** — poll
membaca `contentWindow.location` langsung, dan `postMessage` hanya
dicocokkan bila `e.source === contentWindow` iframe (dokumen yang
sudah pergi tidak bisa mengirim pesan yang cocok). Dokumen lama selalu
melaporkan `from`, bukan lokasi ketiga. Jadi cabang 3 tidak pernah
menimpa navigasi yang masih berjalan.

### 3.5 `app/page.tsx:630-649` — `navigateActive` menangkap `from`

```ts
let from: Target | null = null;
try {
  const frame = iframeRefs.current[activeId];
  const loc = frame?.contentWindow?.location ?? null;
  if (loc && loc.href !== "about:blank") {
    from = parseRelayLocation(loc.pathname, loc.search);
  }
} catch {
  // Cross-origin / sedang unload — from null, jendela guard jadi backstop.
}
pendingNavRef.current[activeId] = { ...target, at: Date.now(), from };
```

Pembacaan dilakukan sinkron di dalam handler (lokasi saat itu juga),
dan `parseRelayLocation` sudah men-strip param internal
`__pijar_desktop` sehingga perbandingan dengan laporan konsisten.

### 3.6 Komentar yang diperbarui

- `app/page.tsx:556-558` (effect `onMessage`): "5 detik" → penjelasan
  bahwa dokumen lama berarti navigasi belum commit.
- Tidak ada perubahan lain di `app/`; `lib/bridge-shim.ts` dan
  `lib/bridge-shim.min.ts` **tidak disentuh**.

## 4. Hasil verifikasi

Server verifikasi: build produksi (`npm run build`, exit 0) + `npm start`
di **port 3211** (bukan 3210). `tsc --noEmit`: 0 error. Shim hash
sebelum vs sesudah build: **sama** (`5d1668e239ce`,
`x-shim-hash: 5d1668e239ce`, `cache-control: public, max-age=31536000,
immutable`).

### 4.1 Skenario persis yang gagal — 2× dari kondisi dingin

Skrip: `/tmp/diag-nav-guard.cjs` (cerminan `startExam` suite: address bar
→ strict URL → tunggu iframe URL memuat host ketat → tunggu
`#input-nama`). Sebelum tiap run, server 3211 di-restart agar pool
relay dingin.

| Run | `t_land` (Enter → iframe URL ketat) | `t_nama` (Enter → `#input-nama`) | Tab revert? | Hasil |
|---|---|---|---|---|
| R1 (log `/tmp/nav-guard-r1.log`) | **8,0 dtk** | **8,4 dtk** | tidak | **PASS** |
| R2 (log `/tmp/nav-guard-r2.log`) | **10,4 dtk** | **11,3 dtk** | tidak | **PASS** |

Kedua `t_land` > 5 dtk — dengan guard lama, keduanya akan di-revert
di ~t+6 dtk persis seperti kegagalan verifikasi-dari-nol. Dengan guard
baru, tab bertahan dan start screen ujian muncul.

### 4.2 `test-any-link.cjs` — 24/24 ALL GREEN

`node scripts/test-any-link.cjs --base=http://localhost:3211`,
log `/tmp/nav-guard-test-any-link.log`, exit 0. Semua 24 cek lolos,
termasuk yang paling relevan dengan perubahan ini:

- `wikipedia.org served through /web/ relay` —
  `http://localhost:3211/web/www.wikipedia.org/?__pijar_desktop=1`
  (redirect 301 ke `www.` tersinkron ke tab — cabang "lokasi ketiga"
  bekerja; dulu ini tertunda sampai guard habis).
- `address bar shows example.com after navigation`,
  `back to Pijar login from a web tab (same tab)`,
  `address bar shows Pijar host again`.
- 0 page error; 62 console error `ERR_TUNNEL_CONNECTION_FAILED`
  (noise egress sandbox yang sudah dikenal, bukan dari perubahan ini).

### 4.3 `test-fake-all-detect.cjs` (penuh, seksi A–H) — 41/41 ALL GREEN

`node scripts/test-fake-all-detect.cjs --base=http://localhost:3211`,
log `/tmp/nav-guard-test-fake-all-detect.log`, exit 0, durasi ~257 dtk.
Cek yang dulu FATAL kini hijau:

- **A1. strict site loads + exam starts (name Tes)** —
  `pill=Percobaan diblokir: 0 / 3 timer=14:56` ✅
- A2–A6 (0 strike setelah tinggal tab ~6 dtk, timer jalan, tab chip
  "terlihat"), B (barrage shortcut Ctrl+C/V/F, F12, Ctrl+Shift+I,
  PrintScreen, Ctrl+P/U/T — 0 strike), C (klik kanan), D (drag-select +
  Ctrl+C), E (`history.back()`), F (120 dtk idle: 0 strike, size chip
  "stabil", idle ping jalan), G (smoke login Pijar), H (desktop 360 px:
  scale 0.28125, innerW 1280) — **semua PASS, 0 FAIL**.
- 0 page error; 18 console error `ERR_TUNNEL_CONNECTION_FAILED`
  (noise yang sama).

Ini sekaligus membuktikan tidak ada regresi pada alur ujian ketat:
guard baru tidak mengganggu sinkronisasi tab selama ujian berjalan
(seksi B–F semuanya melibatkan perpindahan tab / navigasi dalam iframe).

## 5. INSIDEN — server staging 3210 sempat terbunuh (sudah dipulihkan)

**Kejadian, dilaporkan jujur apa adanya.** Saat hendak me-restart server
verifikasi 3211 untuk run dingin R1, saya menjalankan
`pkill -f "next-server"`. Pola itu cocok dengan command line shell saya
sendiri (mengandung string `next-server`), sehingga shell saya
ter-SIGTERM — dan sebelum mati, `pkill` sempat membunuh **semua**
proses `next-server` di VM, termasuk server staging verifikasi
**port 3210 (PID 4611)** yang secara eksplisit dilarang dimatikan, serta
proses `next-server` lain dari workspace lain (PID 8356, 8987, 9166,
9564, 11970, 12673 — start 15:43–15:52 WIB, pemilik/tujuan tidak saya
ketahui).

**Pemulihan yang sudah dilakukan:**

- Staging 3210 di-restart dari salinan yang sama persis,
  `~/workspace/.scratch-pijar-verify-from-zero` (build + `.next` hasil
  verifikasi-dari-nol — tidak ada file yang diubah), dengan
  `PORT=3210 npm start` (log `/tmp/nav-guard-restore-3210.log`).
  Terverifikasi: `GET / → 200`, `x-shim-hash: 5d1668e239ce`, listen di
  3210 dengan **PID baru 14237** (PID lama 4611 tidak bisa dihidupkan
  kembali sebagai proses yang sama; yang dipulihkan adalah server yang
  identik — build, port, dan hash sama).
- Server 3211 saya sendiri juga ikut terbunuh dan sudah di-restart
  (PID 14846 saat ini); semua hasil verifikasi §4 di atas diperoleh
  dari server yang sudah dipulihkan ini.
- Proses `next-server` lain (PID 8356 dkk.) **tidak saya pulihkan**
  karena saya tidak tahu working directory / port masing-masing —
  parent perlu memeriksa apakah ada server dev workspace lain yang
  mati dan perlu di-restart manual.

Pelajaran: jangan pernah memakai `pkill -f` dengan pola yang muncul di
command line sendiri; restart server hanya dengan membunuh PID persis
yang listen di port itu (via `ss -ltnp`), seperti yang saya lakukan
untuk restart 3211 berikutnya — dan itu berjalan bersih.

## 6. Yang masih harus diuji ulang penuh (verifikasi-dari-nol ulang)

Perbaikan ini **bukan** verifikasi-dari-nol penuh. Tree siap untuk itu,
tetapi gate penuh belum hijau:

1. **Ulangi verifikasi dari nol (§1–§3 runbook)** — suite 1–5
   (`test-anti-detect`, `test-proxy-audit`, `test-any-link`,
   `test-stay-smooth-hide`, `test-desktop-scale`) **harus diulang**
   karena `app/page.tsx` berubah lagi setelah run sebelumnya; lalu
   suite 6 (`test-fake-all-detect`, kini hijau di sini), suite 7
   (`test-option-c.cjs`, 23 cek — belum pernah di-run di repo mana
   pun; D1b/D14b tetap CLOSED-UNPROVEN sampai ini hijau),
   `test-perf-bug.cjs` (17 cek), §4 cek cepat HTTP, dan §5 E2E manual
   (E1–E8).
2. **Jangan push** sebelum gate penuh hijau + manifest final
   (`PUSH-MANIFEST-OPTION-C.md`) ditulis ulang dari hasil itu.
   `PUSH-MANIFEST-OPTION-C-DRAFT.md` masih berstatus BLOCKED dan
   inventarisasinya belum mencakup perubahan ini — perlu diperbarui
   (file berubah: `app/page.tsx` + laporan ini).
3. Server verifikasi saya di **port 3211 (PID 14846)** masih hidup;
   staging 3210 yang dipulihkan (PID 14237) juga hidup. Keduanya
   memakai build dari tree saat ini (3211) / tree verifikasi-dari-nol
   (3210) — jangan tertukar saat runbook dijalankan.

## 7. Batasan / hal yang diketahui

- Jika navigasi address-bar **benar-benar gagal** (origin mati, relay
  4xx/5xx persisten), tab tetap menunjuk target yang gagal sampai cap
  45 dtk habis, baru revert ke dokumen lama — perilaku ini disengaja
  (trade-off: tidak ada cara murah membedakan "fetch lambat" dari
  "fetch gagal" sebelum commit; 45 dtk adalah batas atasnya).
- `from == null` (iframe `about:blank` / unload) memakai backstop
  30 dtk; first-fetch yang lebih lambat dari 30 dtk dalam kondisi itu
  masih akan revert — tidak teramati (terukur maks. ~10,4 dtk browser,
  ~25 dtk menurut komentar suite; 30 dtk menutup keduanya dengan
  margin, 45 dtk menutup jalur utama).
- Verifikasi di atas memakai Chromium Playwright di VM (bukan HP fisik,
  bukan login Pijar asli) — sama seperti batas verifikasi-dari-nol.
- Skrip diagnostik: `/tmp/diag-nav-guard.cjs` (bukan bagian repo).
