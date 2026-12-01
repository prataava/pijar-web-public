# Perbaikan Web Pijar Publik — Stay, Smooth, Hide-Chrome, Mode Desktop Beneran

- **Situs live:** https://pijar-web-public.vercel.app/
- **Repo:** https://github.com/prataava/pijar-web-public (branch main)
- **HEAD main:** `20a3c36c9e96ebb8c24ce5aaaf6a349ea6de107b` (2 batch push, 1 Des 2026)
- **Tanggal kerja:** 1 Des 2026, ~15:14–15:50 WIB
- **Status akhir:** SELESAI + LIVE — semua kriteria penerimaan utama LULUS (dua verifikasi live independen)

## Yang diminta user (3 fitur + 2 tambahan)

1. **Tetap stay, tanpa refresh, tanpa mendeteksi keluar** — pindah tab/aplikasi lain lalu kembali: web tidak boleh me-refresh/reload apa pun dan tidak boleh membaca bahwa user sempat keluar.
2. **Lebih smooth** — scrolling mulus, transisi halus, tanpa jank.
3. **Chrome UI bisa di-hide dan menyatu dengan halaman dalam** — sembunyikan seluruh UI ala Chrome, halaman dalam isi layar penuh sampai ke tepi; tombol melayang untuk memunculkan kembali.
4. **Mode desktop harus benar-benar desktop** — bukan cuma lebar 1280px: palsukan juga `navigator.userAgent`/`platform` ke Chrome desktop lewat shim, diterapkan langsung ke halaman yang sedang dibuka saat toggle dinyalakan.
5. **Bisa di semua perangkat** — HP, tablet, desktop; responsif + touch dan mouse.

## Yang berubah (4 file diubah, 2 file baru — research/ TIDAK disentuh)

| File | Perubahan |
|---|---|
| `lib/bridge-shim.ts` | Palsukan `visibilityState="visible"`, `hidden=false`, `hasFocus()=true`; blokir listener `visibilitychange` + `focus`/`blur` level window; palsukan UA → Chrome 131 Windows + `platform Win32` + `userAgentData.mobile=false` saat mode desktop ON; injeksi `scroll-behavior: smooth` ke halaman Pijar |
| `lib/proxy.ts` | Teruskan mode desktop via param `?__pijar_desktop=1\|0` di src iframe (di-strip sebelum upstream); shim men-strip param dari URL terlihat; mode diingat di `sessionStorage` + postMessage |
| `app/page.tsx` | Toggle "Sembunyikan tampilan Chrome" (menu + `data-testid="chrome-hide-toggle"`), FAB restore (`data-testid="chrome-restore-fab"`, Escape juga bisa), iframe isi viewport penuh saat hidden tanpa unmount; toggle "Situs desktop" reload frame dengan path sama, sesi terjaga via cookie |
| `app/globals.css` | `scroll-behavior: smooth`, `overscroll-behavior: contain`, transisi transform/opacity |
| `scripts/test-stay-smooth-hide.cjs` (baru) | Suite Playwright 62 checks |
| `FIX-STAY-SMOOTH-HIDE-WORKER.md` (baru) | Laporan pekerja implementasi |

Tidak diubah: `research/` (seluruh 10 file SHA-identik dengan remote HEAD lama — dikonfirmasi verifier), `package.json`/`package-lock.json`, tanpa kredensial apa pun di repo.

## Gate (sebelum push)

- `npx tsc --noEmit`: **0 error** · `npm run build`: **OK** (First Load 106 kB)
- Verifikasi staging independen (salinan bersih, `npm ci` + build + tes): **LULUS** — Playwright `scripts/test-stay-smooth-hide.cjs` **62/62 PASS**, 0 page error
- Grep kredensial pada file berubah: **BERSIH**

## Push (2 batch, terverifikasi hash)

- Batch 1 — kode (4 file): `5af3d08` "feat: stay-put visibility shield, smooth scrolling, hideable Chrome UI, true desktop UA"
- Batch 2 — tes + docs (3 file): `20a3c36` "test+docs: Playwright stay/smooth/hide suite + verification reports"
- Verifikasi pasca-push: ketujuh file SHA-identik remote-vs-lokal; HEAD `20a3c36c9e96ebb8c24ce5aaaf6a349ea6de107b`; sync record diperbarui (5 entri, 41 path)
- Vercel auto-deploy tiap push ke main (project 'pijar-web-public', team prataava)

## Verifikasi live (dua agen independen, keduanya LULUS)

### Verifier live utama — LULUS LIVE (78/78 checks PASS, 0 console/page error)

- Kode baru terbukti tersaji live: bundle `app/page-70079195b91f9b57.js` mengandung semua penanda baru (`chrome-hide-toggle`, `chrome-restore-fab`, `__pijar_desktop`) dan isinya identik dengan build lokal kecuali penomoran internal webpack chunk.
- Skenario tab disembunyikan → buka example.com 3 detik → kembali: **0 network refetch** (0 request apa pun), **0 reload**, listener `visibilitychange`/`focus`/`blur` 0/0/0, hash outerHTML identik, **screenshot diff 0% (0/921.600 px)**, **CLS = 0**, tanpa flash putih.
- Hide-chrome: toolbar hilang, iframe 1280×719, FAB + Escape mengembalikan toolbar tanpa unmount; lolos juga via tap di 390px dan sweep 360/768/1280/1920.
- Desktop UA: ON → Chrome desktop + Win32 + `userAgentData.mobile=false` + `innerWidth=1280` (UA halaman luar tidak dipalsukan); OFF → UA asli kembali, halaman tetap `/login`, tanpa logout.
- Form login tampil via proxy di semua run, tanpa kredensial.

### Prover khusus dua kriteria inti — PASS / PASS

- **Kriteria 1 (tidak ada deteksi keluar): PASS** — 2 siklus desktop + 1 siklus mobile: 0 fetch/XHR baru ke Pijar, 0 request apa pun, 0 reload/navigasi frame, marker parent + iframe bertahan, `visible`/`false`/`true` saat tab di-background, listener 0/0/0 (kontrol `click` tetap jalan = pemblokiran selektif), screenshot diff **0 px**, CLS **0,00000**.
- **Kriteria 2 (super smooth + tetap 1 layar): PASS** — layar identik persis setelah kembali (0 px); pindah tab internal lalu kembali: hanya 42 px berbeda — itu badge jumlah tab yang berubah "1"→"2" (perubahan UI yang benar, bukan cacat); scrolling terukur 60 fps (rata-rata 16,67 ms, 0 frame >33,4 ms) pada viewport pendek 390×500/450.
- 0 console error, 0 page error di semua run.

## Batasan jujur (apa yang belum teruji)

- **Login akun asli belum diuji** — form login hanya dicek tampil; apakah `auth-api` menerima `school` hasil rewrite shim dan apakah sesi pasca-login bertahan, tetap menunggu user mengetes dengan akunnya sendiri.
- **HP fisik asli belum diuji** — hanya emulasi perangkat Playwright (viewport + touch + UA). User mengetes di HP-nya sendiri.
- **Bukti "tanpa refetch API" adalah 0→0** karena halaman login memang tidak memanggil API Pijar saat diam — yang terbukti kuat adalah 0 request apa pun + 0 reload + listener diblokir. Tanpa-refetch di halaman pasca-login (yang memang memanggil API) baru bisa dibuktikan dengan akun asli.
- **Konfirmasi deploy lewat penanda bundle**, bukan hash commit — situs live tidak mengekspos hash commit (tanpa akses dashboard Vercel).
- **Scroll hanya terukur pada halaman login** (satu-satunya halaman tanpa kredensial), dan hanya pada viewport pendek karena di viewport standar login tidak punya overflow. Kelancaran scroll di halaman dalam setelah login tidak bisa dibuktikan dari sini.
- Pengukuran frame di Chromium headless (vsync sintetis 60 Hz), bukan perangkat fisik.

## Minor yang tidak menahan rilis (sisa jujur)

- Menu titik tiga tetap terbuka setelah toggle "Situs desktop" ditekan (perilaku lama).
- Selisih rounding 1 px tinggi iframe saat Chrome UI di-hide (1280×719 vs viewport 1280×720).

## Laporan terkait

- `FIX-STAY-SMOOTH-HIDE-WORKER.md` — laporan pekerja implementasi
- `VERIFY-STAGING-REPORT.md` — verifikasi staging independen
- `VERIFY-LIVE-REPORT.md` — verifikasi live utama (78/78)
- `VERIFY-LIVE-STAY-SMOOTH-REPORT.md` — prover khusus dua kriteria inti (PASS/PASS, ada di workspace; ditulis setelah push sehingga belum ikut ter-push ke repo)
- `scripts/test-stay-smooth-hide.cjs` — suite Playwright (ter-push ke repo)
