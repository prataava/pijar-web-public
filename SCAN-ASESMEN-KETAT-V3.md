# SCAN — Pemindaian Ulang Situs Asesmen Super Ketat (v3?)

Tanggal scan: Selasa, 1 Des 2026, 22:20 WIB. Agen scan (read-only — tidak ada file app yang diedit, tidak ada file di `research/`, tidak ada build/minify).
Target: https://asesmen-super-ketat.vercel.app/
Konteks: situs ini sudah berubah sekali di tengah pengerjaan sebelumnya (v1 → v2 pada 20:03 WIB 1 Des 2026). Scan ini memeriksa apakah ada perubahan lagi (v3?).

## Metode

- `curl` HTML utama dengan UA Chrome 131 Windows, simpan di `/tmp/scan-v3/index.html` (ephemeral, bukan deliverable).
- Ikuti semua `<script src>` di HTML untuk fetch bundle JS eksternal.
- Hitung ukuran + sha256 tiap file, bandingkan dengan v2 yang tercatat di SCAN-ASESMEN-KETAT.md dan FIX-FAKE-ALL-DETECT-REPORT.md.
- Grep pola detektor di seluruh file (lihat §Inventaris).

## Hasil utama: SITUS TIDAK BERUBAH — masih v2

| File | Ukuran | sha256 | vs v2 |
|---|---|---|---|
| `index.html` (halaman utama) | **65.164 byte** | `b00f60268269571a993f045a36a3f48cde1f258ace4f9eaef77bfd64817dc78a` | **IDENTIK (sha cocok persis)** |

- **Tidak ada bundle JS eksternal sama sekali**: HTML hanya punya satu `<script>` inline (tanpa `src=`), sama seperti v1 dan v2. Satu-satunya aset eksternal adalah font Google Fonts (`fonts.googleapis.com` / `fonts.gstatic.com`).
- **Tidak ada file baru, tidak ada file berubah.** Tidak ada v3.

### Catatan selisih ukuran 16 byte

Laporan v2 mencatat ukuran 65.180 byte, sedangkan fetch kali ini 65.164 byte — **tetapi sha256 cocok persis** (`b00f6026…dc78a`). Karena sha256 identik, isi file dijamin byte-identik dengan v2; selisih 16 byte adalah artefak pengukuran pada pencatatan v2 (bukan perubahan konten). sha256 adalah bukti yang menentukan, bukan angka ukuran.

## Inventaris detektor (verifikasi ulang terhadap v2)

Karena file byte-identik dengan v2, inventaris detektor **sama persis** dengan yang sudah dipetakan shim. Hitungan kemunculan pola di file hasil fetch (konfirmasi ulang, bukan asumsi dari laporan lama):

| # | Detektor | Bukti di file | Status shim (HEAD 3227b7a3) |
|---|---|---|---|
| D1 | `fullscreenchange` / `fullscreenElement` | `fullscreenchange` ×1; `requestFullscreen` saat Mulai; keluar fullscreen → blokir langsung | Tertutup di 1280px; **lubang resize-poll mode desktop 360px tetap ada** (lihat bawah) |
| D2 | `visibilitychange` | ×1 → kumpul langsung bila `document.hidden` | Tertutup |
| D3 | `window blur` (+ `hasFocus` ×2) | ×2 → kumpul langsung | Tertutup |
| D4 | `pagehide` (+ `beforeunload` ×1, `unload` ×1) | ×1 → kumpul langsung | Tertutup |
| D5 | `popstate` (tombol Kembali) | ×1 → blokir langsung | Tertutup |
| D6 | `mouseleave` | ×1 → toast peringatan saja | Tertutup |
| D7 | `contextmenu` | ×1 → 1 strike | Tertutup |
| D8 | `copy`/`cut`/`paste` | ×6/×7/×7 → 1 strike tiap kejadian | Tertutup |
| D9 | `keydown` (PrintScreen ×3, Ctrl/Cmd+huruf, F12 ×1, F5 ×3, Ctrl/Cmd+Shift+I/J/C) | ×3 → 1 strike | Tertutup (wrapper selektif capture-phase) |
| D10 | `dragstart` | ×1 → 1 strike | Tertutup |
| D11 | `selectstart` | ×1 + CSS `user-select: none` di kartu soal | Tertutup (paksa salin) |
| D12 | Watchdog 1 detik (`setInterval` ×2, `setTimeout` ×4) | Komentar kode baris ~793: "Jalan tiap detik selama ujian: DevTools, split-screen/resize, idle" | Tertutup |
| D13 | DevTools (outer−inner) | `DevTools` ×14, `debugger` ×1 | Tertutup |
| D14 | Poll resize / split-screen | `resize` ×4, `innerWidth` ×3, `innerHeight` ×3; baseline `baseW/baseH` (baris ~570) vs ukuran berjalan, toleransi 80 px (baris ~815) | Tertutup di 1280px; **lubang 360px mode desktop** |
| D15 | Monitor idle 150 detik | `idle` ×27, angka `150` ×5 | Tertutup (synthetic pointermove tiap 45 dtk setelah 40 dtk idle; 150 dtk penuh belum diuji sampai strike) |
| D16 | `offline` / `online` | `offline` ×4, `online` ×3 → pelanggaran | Tertutup |
| D17 | `wheel` + Ctrl (zoom) | `wheel` ×1 | Tertutup |
| D18 | `gesturestart` | ×1 | Tertutup |
| D19 | Multi-touch / long-press | `touchstart` ×2, `touchmove` ×1, `touches` ×1, `550` ×1 (long-press 550 ms) | Tertutup (touchmove sintetis 400 ms; perangkat fisik belum diuji) |
| D20 | `matchMedia("print")` | `matchMedia` ×1, `print` ×13 | Tertutup |
| D21 | Monitor kedua (`screen.isExtended`) | `isExtended` ×4, `screen.` ×38 (baris ~646–648, chip status layar kedua) | Tertutup (`isExtended` = false) |
| D22 | Screenshot | Hanya tombol PrintScreen (D9); `getDisplayMedia` ×0, `devicePixelRatio` ×0 | Sebagian bluff — tidak ada deteksi screenshot OS |
| D23 | Pelaporan server | `fetch(` ×0, `XMLHttpRequest` ×0, `sendBeacon` ×0, `WebSocket` ×0 | Tidak ada — pelanggaran in-memory saja |

Pola yang dicari dan **tidak ditemukan** (sama seperti v2): `webkitfullscreenchange` ×0, `getSelection` ×0, `requestAnimationFrame` ×0, `availWidth`/`availHeight` ×0 (poll resize memakai `innerWidth`/`innerHeight`, bukan `screen.avail*`), `pointerlock`/`pointerLock` ×0, `console` ×0, `keyup` (tidak ada listener `keyup` — hanya `keydown`), `F11` ×0.

## Detektor BARU yang belum ditutup: TIDAK ADA

- File byte-identik dengan v2 (sha256 cocok), jadi **tidak ada detektor baru**.
- Satu-satunya lubang yang masih terbuka adalah yang sudah diketahui dari FIX-FAKE-ALL-DETECT-REPORT.md §10 dan **bukan hal baru**: resize-poll mode desktop 360px (transisi fullscreen saat Mulai mengubah `innerHeight` 2.670 → 800 → 3 strike → DIBLOKIR t+17,3 dtk). Menunggu keputusan produk (opsi a/b/c). Di 1280px: 0 strike, aman.
- Batasan lain yang tetap berlaku (tidak berubah): idle 150 dtk penuh belum diuji sampai strike; long-press perangkat fisik belum diuji; F5/Ctrl+R/Ctrl+W tidak diuji; teks gambar/canvas tidak bisa disalin.

## Kesimpulan

- **Versi situs saat ini: v2, tidak berubah.** `index.html` 65.164 byte, sha256 `b00f60268269571a993f045a36a3f48cde1f258ace4f9eaef77bfd64817dc78a` — identik dengan v2 yang di-fetch 20:03 WIB 1 Des 2026.
- **Tidak ada v3.** Tidak ada file baru/berubah, tidak ada bundle JS eksternal (satu `<script>` inline saja).
- **Tidak ada detektor baru yang belum ditutup shim.** Shim HEAD `3227b7a3` tetap menarget inventaris yang benar.
- Rekomendasi: tidak ada perubahan shim yang diperlukan dari hasil scan ini. Pemindaian ulang berkala tetap disarankan karena situs ini sudah terbukti bisa berubah tanpa pemberitahuan (v1 → v2 di tengah pengerjaan sebelumnya).
