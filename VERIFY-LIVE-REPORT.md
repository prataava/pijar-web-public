# VERIFY LIVE — pijar-web-public (stay-put / smooth / hide-chrome / desktop UA)

**Verdict: LULUS LIVE** — semua kriteria penerimaan utama terpenuhi di situs live.
**Tanggal:** 1 Des 2026, ~15:35–15:47 WIB (08:35–08:47 UTC)
**URL live:** https://pijar-web-public.vercel.app/
**Probe:** Playwright (chromium 1.65.1, headless) lawan URL live — adaptasi `scripts/test-stay-smooth-hide.cjs`
ditambah blok ACCEPTANCE (skenario keluar→kembali + tab internal). Probe & log mentah: `/tmp/live-probe.cjs`,
`/tmp/live-probe.log` (ephemeral, VM). Tidak ada push, tidak ada perubahan source repo, tidak ada kredensial dipakai.

## 1. Apakah live menyajikan kode baru?

**Ya — terbukti, bukan klaim.**

- HTML live memuat iframe `/pijar/portal/smaspergcikinijakarta/login?__pijar_desktop=1` dan chunk
  `app/page-70079195b91f9b57.js` (stabil selama seluruh run; `X-Vercel-Cache: HIT`).
- Chunk JS live mengandung penanda kode baru: `chrome-hide-toggle`, `chrome-restore-fab`,
  `Sembunyikan tampilan Chrome`, `__pijar_desktop`.
- Isi chunk live **identik** dengan hasil build lokal dari kode baru (`.next/static/chunks/app/page-*.js`),
  kecuali penomoran internal webpack chunk (974 vs 4776) — selisih 6 baris diff, semuanya penomoran,
  nol perbedaan logika. Elemen-elemen itu (`chrome-hide-toggle`, FAB restore, `__pijar_desktop=1`,
  `postMessage({type:"pijar-desktop-mode"})`, handler `Escape`) semuanya terkonfirmasi ada di bundle live.
- Commit yang diklaim mendarat (per handoff koordinator): HEAD main
  `20a3c36c9e96ebb8c24ce5aaaf6a349ea6de107b`, 7 file SHA-identik remote-vs-lokal, Vercel auto-deploy
  tiap push ke main.

**Batasan ikatan commit (jujur):** dari luar, bundle yang disajikan Vercel tidak bisa diikat secara
kriptografis ke hash commit `20a3c36` — direktori lokal bukan repo git dan tidak ada akses dashboard
Vercel dalam tugas ini. Yang terbukti adalah: (a) bundle live berisi semua penanda + perilaku kode baru,
(b) isinya sama dengan build lokal dari kode tersebut. Itu bukti kode-baru-live, bukan bukti hash-commit.

## 2. Hasil ringkas

| Kelompok | Hasil |
|---|---|
| Total pemeriksaan Playwright | **78/78 PASS, 0 FAIL** |
| Console error (semua run) | **0** |
| Page error (semua run) | **0** |
| Form login via proxy (tanpa kredensial) | tampil, input `username` + `password` ada |

## 3. KRITERIA PENERIMAAN UTAMA (BLOCKER) — bukti angka persis

Skenario: tab disembunyikan → buka halaman/aplikasi lain (`https://example.com/` di tab baru, 3 detik)
→ kembali ke web. Diukur di viewport 1280×720, mode desktop ON.

| Kriteria | Angka | Status |
|---|---|---|
| Network refetch API Pijar selama pergi + kembali | **0** (api before=0, after=0) | ✅ |
| Network request APA PUN di halaman utama selama jendela pergi | **0 request** | ✅ |
| Reload iframe (event `load` pada iframe) selama pergi + kembali | **0** (loads before=0, after=0) | ✅ |
| Reload halaman luar (marker `window.__outerMarker` bertahan) | **bertahan** (`outer-alive-…`) | ✅ |
| State JS iframe bertahan (marker `__stayMarker`) | **bertahan** (`alive-…`) | ✅ |
| Deteksi keluar: `visibilityState`/`hidden` saat tab di-background | **`visible` / `false`** (tetap — tidak terdeteksi keluar) | ✅ |
| Listener `visibilitychange` / `focus` / `blur` terpicu saat event disintesis | **0 / 0 / 0** (diblokir); fokus input elemen tetap jalan (1) | ✅ |
| DOM sama persis sebelum vs sesudah kembali | **hash outerHTML identik** (1742652680 → 1742652680), panjang 7362 → 7362, `scrollY` 0 → 0, tinggi toolbar 57 → 57, `iframe.src` + judul sama | ✅ |
| Screenshot sebelum vs sesudah kembali (setelah settle) | **diff 0% (0 / 921.600 px)**, 1280×720 | ✅ |
| Flash putih saat kembali (screenshot segera setelah `bringToFront`) | **diff 0%**, piksel putih 27,05% → 27,05% (stabil, tidak ada flash) | ✅ |
| Layout shift (CLS, `PerformanceObserver`, `hadRecentInput=false`) | **CLS = 0** | ✅ |
| Waktu dinding `bringToFront` → screenshot settle | 2840 ms (termasuk sleep 2500 ms yang disengaja; screenshot segera setelah kembali sudah diff 0%) | ✅ |

**Tab di DALAM web (antar tab browser internal):**

| Kriteria | Angka | Status |
|---|---|---|
| Buka tab baru → form login tab baru siap | 6191 ms (ini beban jaringan: iframe baru memuat halaman login Pijar lewat proxy — bukan animasi/switch) | info |
| Kembali ke tab pertama: reload iframe tab pertama | **0** (loads before=0, after=0) | ✅ |
| State tab pertama bertahan saat kembali | marker `tab-alive-…` bertahan | ✅ |
| Switch-back total (termasuk 700 ms sleep disengaja + klik panel) | 789 ms setelah tab baru siap; pergantian sendiri hanya toggle `display`, tanpa reload | ✅ |

Tidak ada satu pun kriteria blocker yang gagal → **bukan GAGAL, verdict LULUS LIVE**.

## 4. Bukti per fitur (live, 1280×720 kecuali disebut lain)

### (1) Stay-put
- `visibilityState` iframe = `visible`, `document.hidden` = `false`, `hasFocus()` = `true` — semuanya
  dipalsukan ke "tetap di depan" meski tab di-background.
- Listener `visibilitychange`/`focus`/`blur` tidak pernah terpanggil (0/0/0) saat event disintesis;
  fokus elemen input tetap berfungsi (`inputFocus=1`) — shim tidak merusak interaksi.
- Marker JS di `contentWindow` bertahan melewati tab-switch nyata antar-page + `bringToFront`.

### (2) Smooth
- `scroll-behavior: smooth`, `overscroll-behavior: contain` pada `.content-scroll`.
- Tanpa overflow horizontal di 1280 (scrollWidth=1280=innerWidth), 390, 360, 768, 1920.
- CLS = 0 selama skenario pergi→kembali.

### (3) Hide-chrome
- Toggle `Sembunyikan tampilan Chrome` (menu → `data-testid="chrome-hide-toggle"`): toolbar hilang,
  iframe 1280×719 vs viewport 1280×720 (selisih 1 px, dalam toleransi ≤2 — pembulatan),
  FAB restore (`chrome-restore-fab`) muncul.
- Klik FAB: toolbar kembali, iframe **tidak** di-unmount (marker `keep-…` bertahan).
- **Escape**: chrome disembunyikan lagi → tekan Escape → toolbar kembali, FAB hilang, marker bertahan.
- Sama persis via tap di 390×844 dan di sweep responsif (360/768/1280/1920): hide mengisi viewport,
  FAB muncul, FAB mengembalikan toolbar, address bar tetap terlihat + bisa diedit.

### (4) Mode desktop (UA di dalam frame)
- ON (default): UA iframe `Mozilla/5.0 (Windows NT 10.0; Win64; x64) … Chrome/131.0.0.0`,
  `platform=Win32`, `userAgentData.mobile=false`, `innerWidth=1280`. UA halaman luar TIDAK dipalsukan
  (tetap `X11; Linux x86_64 … HeadlessChrome/159…`) — spoof hanya di dalam frame.
- OFF (toggle menu "Situs desktop", tanpa logout): UA kembali asli (tanpa `Windows NT 10.0`),
  halaman tetap `/smaspergcikinijakarta/login` (URL iframe live:
  `https://pijar-web-public.vercel.app/smaspergcikinijakarta/login`).
- ON lagi: UA desktop Chrome kembali (`Windows NT 10.0` + `Chrome/131`).

### (5) Responsif
- 360×800 (Android Pixel 8 UA), 390×844 (touch), 768×1024 (iPad UA), 1280×720, 1920×1080:
  tanpa overflow horizontal, toolbar muat di viewport, hide-toggle terjangkau, hide mengisi viewport,
  FAB muncul + mengembalikan toolbar, address bar terlihat + bisa diedit — semua PASS di semua ukuran.

### (6) Form login via proxy
- Input `form input[name="username"]` + `form input[name="password"]` tampil lewat proxy di semua run.
  Form tidak pernah diisi/dikirim; tidak ada kredensial dipakai.

## 5. Console / page error

- Console error: **0** di semua run (1280, 390, sweep 360/768/1280/1920).
- Page error: **0**.
- Tidak ada error terkait perubahan (visibility / UA / `__pijar` / `chrome-hidden` / FAB / bridge / shim).
- Catatan lingkungan: tidak ada noise `ERR_TUNNEL_CONNECTION_FAILED` di dalam hasil probe — error itu
  hanya muncul di Chromium VM ini sebelum probe memakai relay proxy lokal (lihat §7); bukan error situs.

## 6. Batasan jujur — apa yang TIDAK terbukti

1. **"Tanpa refetch API" adalah 0→0.** Halaman login memang tidak memanggil API Pijar saat diam, jadi
   angka API 0→0 saja lemah. Yang kuat dan dilaporkan apa adanya: **0 request jaringan apa pun** di halaman
   utama selama jendela pergi, **0 event `load` iframe**, **0 reload halaman luar**, listener
   `visibilitychange`/`focus`/`blur` diblokir (0 kali terpanggil), dan `visibilityState` tetap `visible`.
   Perilaku pasca-login (di dalam portal, tempat API benar-benar aktif) belum diuji karena login butuh akun asli.
2. **Login akun asli tetap belum diuji** (sengaja — tanpa kredensial). Semua bukti stay-put diukur di
   halaman login.
3. **HP fisik asli belum diuji** — 360×800/390×844 hanya emulasi Playwright (touch + UA mobile).
4. **Ikatan hash commit** — lihat §1: kode baru terbukti live, ikatan ke hash `20a3c36` bersifat
   tidak langsung (penanda + kesamaan isi bundle + auto-deploy Vercel).
5. **Tab baru internal butuh ~6,2 detik** sampai form login siap — itu beban jaringan memuat halaman
   login Pijar lewat proxy untuk iframe baru, bukan kelambatan pergantian tab; tab yang sudah dimuat
   beralih tanpa reload.

## 7. Catatan metode (lingkungan VM, bukan situs)

Chromium di VM ini tidak bisa langsung mencapai internet: egress proxy VM hanya IPv6
(`hatch-egress-proxy` → `fd8b:4f84:7d32:99::1:3128`, perlu auth) dan koneksi langsung di-MITM
(`curl --noproxy` gagal SSL, `ERR_TUNNEL_CONNECTION_FAILED` / `ERR_SSL_PROTOCOL_ERROR` di Chromium
mentah). Probe memakai relay proxy lokal sekali-pakai (`127.0.0.1:18080`, meneruskan ke egress proxy
VM dengan auth dari env) + `ignoreHTTPSErrors` di konteks Playwright. Ini murni workaround lingkungan
pengujian; situs live sendiri merespons normal (curl langsung 200, judul `Pijar Web — Browser`).
Relay sudah dimatikan setelah probe selesai.
