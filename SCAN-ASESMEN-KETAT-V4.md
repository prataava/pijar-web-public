# SCAN — Pemindaian Ulang Situs Asesmen Super Ketat (v3)

Tanggal scan: Selasa, 1 Des 2026, ~23:15 WIB. Agen scan (read-only — tidak ada file app yang diedit, tidak ada file di `research/`, tidak ada build/minify/test yang dijalankan).
Target: https://asesmen-super-ketat.vercel.app/
Konteks: situs berubah v2 → v3 antara 22:20 dan ~23:10 WIB 1 Des 2026. Verifikasi-ulang dari nol terpaksa STOP di §2 sebelum suite apa pun dijalankan (0/315, "belum teruji") karena target berubah. Scan ini memverifikasi v3 dari nol.

## Metode

- `curl` HTML utama dengan UA Chrome 131 Windows, simpan di `/tmp/scan-v4/index.html` (ephemeral, bukan deliverable).
- HTML tidak punya `<script src>` sama sekali (satu `<script>` inline) — tidak ada bundle JS eksternal. Satu-satunya aset eksternal adalah Google Fonts: fetch `fonts.googleapis.com` CSS + ke-10 file `fonts.gstatic.com` woff2 yang dirujuknya.
- Hitung ukuran + sha256 tiap file, bandingkan dengan v2 yang tercatat di SCAN-ASESMEN-KETAT-V3.md.
- Grep pola detektor + baca penuh seluruh 1.442 baris file (bukan hanya grep): alur mulai, `finishExam`, mode isolasi, PIN, laporan, watchdog, dan semua listener anti-cheat.
- Baca ringkasan shim di FIX-FAKE-ALL-DETECT-REPORT.md + STRICT-GAP-AUDIT.md dan potongan `lib/bridge-shim.ts` yang relevan (hold `requestFullscreen`/`exitFullscreen` opsi (c), spoof `fullscreenElement`), serta helper/asersi `scripts/test-fake-all-detect.cjs` dan `scripts/test-option-c.cjs`.

## 0. Hasil utama: SITUS BERUBAH — v3 TERKONFIRMASI

| File | Ukuran | sha256 | vs v2 |
|---|---|---|---|
| `index.html` (halaman utama) | **83.352 byte** | `cc6eeb71941f296092760db0c3d9d93efa87e97a32bb38d937045725a951a5bc` | **BERUBAH** (v2: 65.164 B, `b00f6026…dc78a`; +18.188 B, +28%) |
| Google Fonts CSS (`fonts.googleapis.com/css2?...Plus+Jakarta+Sans...JetBrains+Mono...`) | 13.332 byte | `39a321a8b49dbfd58371d79471abb0118b0f847a732e3e91ce9a5a5fb5f0b2bc` | Baru dicatat (bukan penentu versi) |
| 10 file woff2 (`fonts.gstatic.com`, total 125.436 B) | 1.640–31.432 B tiap file | lihat tabel §1 | Aset font statis Google, bukan kode situs |

- **Tidak ada detektor sensor BARU.** Semua sensor v2 (D1–D23) masih ada dengan mekanisme yang sama. Yang baru adalah **konsekuensi sesudah blokir (mode isolasi + PIN), alur mulai (fullscreen-first gate), dan Laporan Pengawas** — ketiganya mengubah apa yang harus diasersi suite, bukan menambah sensor.
- **Koreksi atas inventaris v2 (dari pembacaan sumber v3 penuh):** `debugger` ×1 ternyata **bukan statement `debugger`** — satu-satunya kemunculan kata itu adalah teks pemasaran di daftar fitur ("jeda debugger", baris 380); di dalam `<script>` jumlahnya **0**. D13b di STRICT-GAP-AUDIT ("kemungkinan GAP, perlu baca sumber") kini terjawab: **N/A, bukan detektor**. Dua pertanyaan mekanisme lain dari audit itu juga terjawab dari sumber v3 (lihat §3): target `mouseleave` = `document` (D6 tertutup mekanisme shim), dan `offline`/`online` = listener `window` bukan polling `navigator.onLine` (D16 tertutup mekanisme shim).
- **Catatan diff:** salinan file v2 tidak tersedia di repo maupun `/tmp` (scratch scan v3 hilang saat VM restart), jadi diff baris-per-baris v2→v3 tidak bisa dihitung ulang di sini. Perbandingan di laporan ini bersandar pada inventaris D1–D23 di SCAN-ASESMEN-KETAT-V3.md + ringkasan diff 315 baris dari tugas. Angka-angka v3 di bawah adalah hasil fetch + baca penuh kali ini, bukan asumsi.

## 1. Aset yang di-fetch (semua 200)

| # | Aset | Ukuran | sha256 |
|---|---|---|---|
| 1 | `index.html` — https://asesmen-super-ketat.vercel.app/ | 83.352 B | `cc6eeb71941f296092760db0c3d9d93efa87e97a32bb38d937045725a951a5bc` |
| 2 | Google Fonts CSS (`css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;700&display=swap`) | 13.332 B | `39a321a8b49dbfd58371d79471abb0118b0f847a732e3e91ce9a5a5fb5f0b2bc` |
| 3 | woff2 JetBrains Mono (6 subset) + Plus Jakarta Sans (4 subset), `fonts.gstatic.com` | total 125.436 B | `62213be8…`, `db5ff4db…`, `83c005d4…`, `0a557721…`, `e17cfd15…`, `c89b9cc0…`, `153fc85b…`, `38e3b8fd…`, `b275d125…`, `c46a510a…` (sha lengkap di `/tmp/scan-v4/`, ephemeral) |

Tidak ada `<script src>`, tidak ada `fetch(`/`XHR`/`sendBeacon`/`WebSocket` di halaman (tetap 0 — lihat D23).

## 2. Yang baru/berubah di v3 (bukan sensor — konsekuensi, gerbang, laporan)

Konstanta TIDAK berubah: 12 soal (4 Matematika, 2 Bahasa Indonesia, 2 Bahasa Inggris, 2 Penalaran Umum, 1 Fisika Dasar, 1 Pengetahuan Umum), `TOTAL_TIME = 15 * 60` detik, `PASS_SCORE = 70`, `MAX_STRIKES = 3`, watchdog 1 detik, idle 60 dtk toast / 150 dtk strike, ambang DevTools outer−inner > 170 px, toleransi resize >25% DAN >80 px dengan 2 tick.

### N1 — Mode isolasi / remote block (BARU, konsekuensi blokir berubah total)

- v2: sesudah blokir → langsung `renderResult("blokir")` (hasil terlihat).
- v3: `finishExam("blokir")` → **`showIsolation()`** (baris ~1046): layar `#screen-locked` (`.iso-card`) menampilkan nama peserta, alasan blokir, jam diblokir, jumlah percobaan; `#screen-result` tetap tersembunyi. Teks situs: "tidak bisa lanjut dan tidak bisa diulang dari halaman ini".
- Satu-satunya jalan keluar dari layar isolasi adalah PIN pengawas (N2) → `renderResult("blokir")`. Tombol `#btn-ulang` ("coba lagi") hanya ada di layar hasil — peserta terblokir tidak bisa mencapai tombol itu tanpa PIN.
- **Celah enforcement situs (bukan celah shim):** isolasi murni in-memory — tidak ada pelaporan server (D23 tetap 0), tidak ada persistensi. Reload halaman lewat address bar me-reset state dan menampilkan layar mulai yang segar. Klaim "tidak bisa diulang dari halaman ini" hanya benar tanpa reload. Ini justru membantu pemulihan suite (restart via `goAddress` tetap bekerja), tapi berarti model "remote block" situs ini tidak bertahan terhadap reload.

### N2 — PIN pengawas (BARU)

- Layar mulai: `#input-pin` (`type=password`, `inputmode=numeric`, `maxlength=6`, placeholder `1234`) + `#err-pin`. Validasi di `startExam()`: PIN terisi harus 4–6 angka; kosong → `state.supPin = "1234"` (PIN bawaan).
- Layar isolasi: `#input-unlock-pin` + `#btn-unlock` + `#err-unlock` + `tryUnlock()` (baris ~1060): PIN benar → `state.unlocked = true`, `logTrail("Blokir dibuka oleh pengawas dengan PIN …")`, tampilkan hasil; PIN salah → `state.pinFails++`, trail "Percobaan membuka blokir dengan PIN SALAH (ke-N)", kartu bergetar (`.shake`), input dikosongkan + fokus. Enter di input unlock juga memanggil `tryUnlock()`.
- Tidak ada batas percobaan PIN salah (bisa brute-force 0000–9999 secara teori; tidak relevan untuk shim).
- State baru: `supPin: "1234"`, `pinFails: 0`, `unlocked: false`, `finalReason: ""`, `res: null`, `trail: []`.

### N3 — Laporan Pengawas (BARU)

- `state.trail[]` + `logTrail(text)` mencatat SEMUA peristiwa berurutan dengan jam: mulai ujian (termasuk "Dimulai TANPA layar penuh" bila via fallback), tiap soal dikunci, tiap percobaan diblokir, keluar halaman, diblokir, dibuka PIN, PIN salah.
- `renderResult()` kini merender `#r-trail-list` (rekam jejak lengkap) + `#r-viol-list` (daftar pelanggaran berjam) + banner `#r-blocked` (teks berbeda bila `state.unlocked`).
- `#btn-salin-laporan` → `copyReport()`: `navigator.clipboard.writeText` + fallback `execCommand("copy")` via textarea tersembunyi. `#btn-unduh-laporan` → `downloadReport()`: `Blob` teks → `laporan-pengawas-<slug-nama>.txt` via `a.click()`.
- `buildReportText()` / `reportStatus()`: teks "LAPORAN PENGAWAS — ASESMEN SUPER KETAT" berisi nama, tanggal, status akhir (`DIBLOKIR — sesi diisolasi sistem (remote block)` / `DIKUMPULKAN OTOMATIS …` / `WAKTU HABIS …` / `SELESAI — LULUS/BELUM LULUS`), nilai, waktu terpakai, jumlah percobaan, dan seluruh trail.

### N4 — Alur mulai fullscreen-first (BERUBAH — gerbang baru)

- v3 `startExam()` (baris ~751): validasi nama → validasi PIN → lalu **meminta layar penuh dulu**: `document.documentElement.requestFullscreen()`; `beginExam(false)` HANYA dipanggil di `.then` bila `document.fullscreenElement` non-null; bila promise reject atau fullscreen tidak aktif setelah 400 ms (jalur non-promise) → `fsGateFail()` menampilkan `#err-fs` + tombol `#btn-mulai-tanpa-fs` ("Tetap Mulai Tanpa Layar Penuh (Tercatat)") → `beginExam(true)`, dicatat di trail untuk pengawas.
- `beginExam(fsSkipped)` menangkap `baseW/baseH = innerWidth/innerHeight` SETELAH gerbang, dan `state.fsActive = !!document.fullscreenElement`.
- Dampak terhadap shim: lihat §4 — gerbang ini **lolos** dengan opsi (c), karena hold opsi (c) mengembalikan `Promise.resolve()` dan spoof `fullscreenElement` non-null (bukti kode di §4). Tapi gerbang ini adalah titik kegagalan baru: bila hold opsi (c) tidak live, ujian tidak mulai (atau hanya mulai lewat tombol fallback yang tidak dikenal suite mana pun).

### N5 — `finishExam()` kini memanggil `exitFullscreen()` (BARU sebagai call-site)

- Baris ~1011: `if (document.fullscreenElement && document.exitFullscreen) { document.exitFullscreen().catch(function () {}); }`. Shim menahan `exitFullscreen` di halaman ujian (mengembalikan resolved promise, membersihkan flag `__fsFake`) — tidak ada error. SUDAH TERTUTUP (lihat §4).

### N6 — Jeda 1 detik sebelum `finishExam("blokir")` (perilaku sesudah strike ke-3)

- `registerViolation()`: strike ke-3 → `state.blocked = true`, lalu `setTimeout(function () { finishExam("blokir"); }, 1000)` ("beri jeda singkat supaya notif blokir sempat terbaca"). Apakah jeda ini sudah ada di v2 tidak dapat diverifikasi dari laporan v2 (tidak dicatat) — dicatat sebagai perilaku teramati v3. Konsekuensi untuk suite: sesudah strike ke-3, layar ujian masih terlihat ~1 detik sebelum isolasi muncul; asersi "langsung terblokir" harus menunggu >1 dtk.

### N7 — Listener `beforeprint` di `window` (teramati di v3; status vs v2 tak terverifikasi)

- Baris ~1365: `window.addEventListener("beforeprint", …)` → `registerViolation("Upaya mencetak soal (print)", …)`, di samping `matchMedia("print")` change listener yang sudah ada di v2. Scan v2 tidak menghitung `beforeprint` secara terpisah (hanya `print` ×13 — jumlah yang sama di v3), jadi kemungkinan besar sudah ada di v2; dicatat di sini agar tidak dikira baru. Shim memblokir registrasi `beforeprint`/`afterprint` (STRICT-GAP-AUDIT D20, `S:534`) — tertutup di level kode.

### N8 — Selisih hitungan pola yang BUKAN detektor baru

| Pola | v2 | v3 | Penjelasan |
|---|---|---|---|
| `copy` | ×6 | ×9 | +3 dari fitur laporan: `navigator.clipboard.writeText` + `execCommand("copy")` di `copyReport`/`fallbackCopy` |
| `setTimeout` | ×4 | ×6 | +1 jeda blokir 1 dtk (N6), +1 `revokeObjectURL` 2 dtk di `downloadReport` |
| `fullscreenElement` | (tidak dihitung terpisah di v2) | ×7 | Gerbang mulai (N4) + `fsActive` + `finishExam` (N5) |
| `block` (case-insensitive) | — | ×50 | Teks/ID baru isolasi + laporan (bukan sensor baru) |
| `pin`/`PIN` | 0 | ×68 | Seluruh fitur N2 |
| `isolasi` | 0 | ×17 | Seluruh fitur N1 |
| `lapor` | 0 | ×25 | Seluruh fitur N3 |

## 3. Inventaris detektor v3 vs v2 (D1–D23)

Semua sensor v2 **tetap ada dengan mekanisme identik** (baris kode bergeser karena file membesar; logika sama). Hitungan pola v3 di file hasil fetch:

| # | Detektor | Bukti v3 | vs v2 | Status shim |
|---|---|---|---|---|
| D1 | `fullscreenchange` / `fullscreenElement` — keluar fullscreen → blokir langsung | `fullscreenchange` ×1, `fullscreenElement` ×7; `blockNow("Keluar dari mode layar penuh")` | **BERUBAH (konsekuensi + gerbang)**: gerbang mulai N4 + `exitFullscreen` di `finishExam` (N5); inti sensor sama | Tertutup di 1280px; kaki 360px = opsi (c), **belum pernah di-run** (lihat §4) |
| D2 | `visibilitychange` → kumpul langsung bila `document.hidden` | ×1, `document.hidden` ×5 | Tetap | Tertutup (PROVEN) |
| D3 | `window blur` (+ `hasFocus` ×2) → kumpul langsung | `blur` ×2, `hasFocus` ×2 | Tetap | Tertutup (PROVEN) |
| D4 | `pagehide` (+ `beforeunload` ×1, `unload` ×1) → kumpul langsung | ×1/×1/×1 | Tetap | Tertutup (PROVEN) |
| D5 | `popstate` (tombol Kembali) → blokir langsung | ×1 | Tetap | Tertutup (PROVEN) |
| D6 | `mouseleave` ×1 → toast peringatan saja | ×1, **target kini diketahui: `document.addEventListener("mouseleave", …)`** (baris ~1303) | **TERJAWAB (S6 audit)**: target = document → blokir registrasi window/document di shim (`S:532`) menutupnya | CLOSED-UNPROVEN → **CLOSED (level kode)**; tetap tanpa tes runtime |
| D7 | `contextmenu` ×1 → 1 strike | ×1 | Tetap | Tertutup (PROVEN) |
| D8 | `copy`/`cut`/`paste` ×7/×7/×9 → 1 strike tiap kejadian | `copy` ×9 (lihat N8), `cut` ×7, `paste` ×7 | Tetap (selisih `copy` dari fitur laporan, bukan sensor) | Tertutup (PROVEN) |
| D9 | `keydown` (PrintScreen ×3, Ctrl/Cmd+huruf, F12 ×1, F5 ×3, Ctrl/Cmd+Shift+I/J/C) → 1 strike | `keydown` ×4 listener, pola sama; `SHORTCUT_LABELS` c/v/x/p/s/u/a/f/g/k/l/e/t/n/w/h/j (R tidak ada di label — Ctrl+R ditangani cabang F5/R terpisah) | Tetap | Tertutup subset PROVEN; kombinasi belum ditekan tetap UNPROVEN |
| D10 | `dragstart` ×1 → 1 strike | ×1 | Tetap | CLOSED-UNPROVEN (tidak ada tes) |
| D11 | `selectstart` ×1 + CSS `user-select: none` | ×1 | Tetap | Tertutup (PROVEN) |
| D12 | Watchdog 1 detik (`setInterval` ×2, `setTimeout` ×6) | Komentar baris ~930: "Jalan tiap detik selama ujian: DevTools, split-screen/resize, idle" | Tetap (selisih `setTimeout` dari N6/N8) | Tertutup 1280px (PROVEN); kaki 360px mengikuti D14b |
| D13 | DevTools (outer−inner > 170) | `DevTools` ×14 | Tetap | Tertutup (PROVEN), residu docked-viewport tetap |
| D13b | Statement `debugger` | **`debugger` ×1 di seluruh file — semuanya teks pemasaran baris 380 ("jeda debugger"); 0 di dalam `<script>`** | **TERJAWAB (S12 audit): BUKAN detektor** | **N/A** (koreksi atas STRICT-GAP-AUDIT yang mencatatnya "kemungkinan GAP") |
| D14 | Poll resize / split-screen (baseline `baseW/baseH`, toleransi >25% DAN >80 px, 2 tick = strike) | `resize` ×4, `innerWidth` ×3, `innerHeight` ×3 | Tetap; baseline kini ditangkap sesudah gerbang fs (N4) | Tertutup 1280px (PROVEN); kaki 360px = opsi (c), belum pernah di-run |
| D15 | Monitor idle 150 detik | `idle` ×27, angka `150` ×5 | Tetap | CLOSED-UNPROVEN (soak 150 dtk penuh belum pernah dilewati) |
| D16 | `offline` / `online` → pelanggaran | `offline` ×4, `online` ×3 | **TERJAWAB (S8 audit)**: mekanisme = `window.addEventListener("offline"/"online")` (listener, bukan polling); `navigator.onLine` hanya dibaca untuk teks chip `dc-net` | CLOSED-UNPROVEN → **CLOSED (level kode)**; tetap tanpa tes emulasi offline |
| D17 | `wheel` + Ctrl (zoom) | ×1 | Tetap | CLOSED-UNPROVEN |
| D18 | `gesturestart` | ×1 | Tetap | CLOSED-UNPROVEN |
| D19 | Multi-touch / long-press | `touchstart` ×2, `touchmove` ×1, `touches` ×1, `550` ×1 | Tetap | CLOSED-UNPROVEN (klaim CDP 0/3 lama tanpa script reproduksi — tetap berlaku) |
| D20 | `matchMedia("print")` + `beforeprint` | `matchMedia` ×1, `print` ×13, `beforeprint` ×1 (lihat N7) | Tetap (kemungkinan besar) | CLOSED-UNPROVEN |
| D21 | Monitor kedua (`screen.isExtended`) | `isExtended` ×4, `screen.` ×38 | Tetap | CLOSED-UNPROVEN |
| D22 | Screenshot (OS) | `getDisplayMedia` ×0, `devicePixelRatio` ×0 | Tetap | N/A — bluff |
| D23 | Pelaporan server | `fetch(` ×0, `XHR` ×0, `sendBeacon` ×0, `WebSocket` ×0 | Tetap | N/A — tidak ada; pelanggaran in-memory saja (ini yang membuat isolasi bisa dilewati reload, N1) |

Pola yang dicari dan **tidak ditemukan** (sama seperti v2): `webkitfullscreenchange` ×0, `getSelection` ×0, `requestAnimationFrame` ×0, `availWidth`/`availHeight` ×0, `pointerlock` ×0, `console` ×0, `keyup` ×0, `F11` ×0.

**Detektor sensor BARU di v3: TIDAK ADA.** Yang baru hanya N1–N6 (konsekuensi/gerbang/laporan).

## 4. Pemetaan fitur baru/berubah ke shim (tree saat ini: `lib/bridge-shim.ts` 1.455 baris, hash minified `5d1668e239ce`)

| Fitur v3 | Penutup shim | Status |
|---|---|---|
| N4 gerbang mulai fullscreen-first | Opsi (c), `lib/bridge-shim.ts` ~913–931: wrapper `Element.prototype.requestFullscreen` men-set `__fsFake = true` **sinkron** lalu, bila `isExamPage()`, mengembalikan `Promise.resolve()` **tanpa memanggil native**. Spoof getter `fullscreenElement` (~885–886) mengembalikan `document.documentElement` bila flag menyala. Alur situs: `p.then(() => { if (document.fullscreenElement) beginExam(false); … })` → promise resolve + getter non-null → `beginExam(false)` jalan. | **SUDAH TERTUTUP (bukti kode)** — dengan satu prasyarat kritis (lihat bawah) |
| N5 `exitFullscreen()` di `finishExam` | Opsi (c) ~955–971: hold yang sama, `__fsFake = false`, `Promise.resolve()`; `.catch()` situs tidak pernah terpanggil. | **SUDAH TERTUTUP (bukti kode)** |
| N1 mode isolasi | Tidak butuh penutup baru: shim mencegah strike → blokir tidak pernah terjadi → isolasi tidak pernah tercapai selama semua sensor tertutup. | **SUDAH TERTUTUP (tidak langsung)** — selama tidak ada strike. Bila satu strike lolos, isolasi adalah konsekuensi yang benar-benar baru (lihat §5) |
| N2 PIN pengawas | Tidak ada interaksi: `#input-pin`/`#input-unlock-pin` input biasa; swallow keydown shim hanya menelan kombinasi daftar-blokir (angka + Enter tidak ditelan); Enter di unlock input → `tryUnlock()`. PIN bawaan 1234 berarti suite tidak perlu mengisi `#input-pin`. | **SUDAH TERTUTUP (tidak ada yang ditutup)** — **BUTUH TES BARU** (alur unlock belum pernah diuji) |
| N3 Laporan Pengawas | `copyReport` memakai Clipboard API (`navigator.clipboard.writeText`) — shim tidak mengintersep Clipboard API; fallback `execCommand("copy")` memicu event `copy`, tapi saat itu `state.finished = true` sehingga `registerViolation` early-return. `downloadReport` memakai `Blob` + `a.click()` — di luar jalur `location.*`/`window.open` yang dicegat shim. | **SUDAH TERTUTUP (bukti kode)** — **BUTUH TES BARU** (salin + unduh lewat relay belum pernah diuji; unduhan blob lewat iframe relay adalah jalur yang belum terbukti) |
| N6 jeda blokir 1 dtk | Tidak ada interaksi shim. | Bukan celah — catatan timing untuk asersi |
| D6 (target = document) | Blokir `mouseleave`/`mouseout` window/document (`S:532`). | **CELAH TERTUTUP** (naik dari CLOSED-UNPROVEN; tes runtime tetap tidak ada) |
| D16 (listener, bukan polling) | Blokir `offline`/`online` window/document (`S:541`). `navigator.onLine` tetap tidak di-spoof — tidak lagi relevan karena situs tidak mem-poll-nya. | **CELAH TERTUTUP** (naik dari "kemungkinan GAP"; tes emulasi offline tetap tidak ada) |
| D13b (`debugger`) | Tidak ada statement `debugger` di situs — tidak ada yang ditutup. | **N/A** (bukan celah) |

### Prasyarat kritis untuk N4 (dan D1b/D14b): opsi (c) harus LIVE

Seluruh penutup N4/D1b/D14b di atas bersandar pada opsi (c) yang ada di **tree** (1.455 baris, hash `5d1668e239ce`). STRICT-GAP-AUDIT §0/§7 sudah mencatat: opsi (c) **belum pernah melewati satu pun suite** (`test-option-c.cjs` ada, 0 hasil run di repo), dan skor PROVEN 275/275 di FIX-FAKE-ALL-DETECT-REPORT.md §8 diukur pada HEAD `3227b7a3` (shim 1.331 baris, hash `64a5124c73b4`) — **tanpa opsi (c)**. Bila yang live ternyata masih HEAD `3227b7a3`:

- Gerbang N4 tetap lolos secara fungsional (native `requestFullscreen` masuk fullscreen beneran → `fullscreenElement` non-null → `beginExam`), TAPI transisi fullscreen nyata di mode desktop 360px kembali memicu lubang resize-poll (innerHeight 2.670 → 800 → 3 strike → DIBLOKIR t+17,3 dtk, seperti pra-(c)).
- Jadi v3 **tidak menambah** lubang baru di sini — ia hanya membuat lubang lama itu lebih mudah terpicu (gerbang fs kini wajib dilewati di setiap start, bukan opsional).

**Celah baru vs shim: TIDAK ADA celah sensor baru.** Yang ada adalah (a) ketergantungan baru pada opsi (c) yang belum terbukti live, dan (b) permukaan asersi baru (isolasi/PIN/laporan) yang belum tercakup suite mana pun.

### Yang tetap berlaku dari STRICT-GAP-AUDIT (tidak berubah oleh v3)

GAP: P11 (rAF stall/timer throttling saat hidden), P12 (cross-realm bypass), P13 (Safari/iOS WebView — `location.*` lolos), P14 (F5/Ctrl+R/Ctrl+W — aksi browser tetap terjadi), P21 (`webkitEnterFullscreen` iOS video tidak di-wrap). LIMIT: P8 (timer sesi), P9/P10 (flag/logging server-side — tetap tidak ada di situs ketat, D23). UNPROVEN yang tersisa: D9b, D10, D15, D17, D18, D19, D20, D21 + P2, P15–P20.

## 5. Asersi suite: mana yang basi, mana yang valid, mana yang harus ditambah

**Koreksi atas tugas: "E4–E6" tidak ada di repo.** Grep `E4|E5|E6` di `scripts/*.cjs` = 0 hit. `test-fake-all-detect.cjs` §E hanya punya **E1/E2** (popstate); `test-option-c.cjs` tidak punya §E. Daftar di bawah memakai penomoran yang benar-benar ada.

### 5.1 `scripts/test-fake-all-detect.cjs` (41 cek, 40 `check(` + helper)

| Asersi / bagian | Status untuk v3 |
|---|---|
| `startExam()` helper (isi `#input-nama` "Tes", round-trip Ctrl+A/C/V, klik `#btn-mulai`, tunggu `examRunning`) | **VALID, dengan celah**: tidak mengisi `#input-pin` (OK — default 1234), tapi **tidak menangani `#err-fs` / `#btn-mulai-tanpa-fs`**. Bila gerbang fs gagal, helper menunggu 30 dtk lalu gagal dengan detail yang tidak menyebut gerbang. **Harus diperbarui**: bila `#btn-mulai-tanpa-fs` terlihat, klik dan catat `fsSkipped=true` (trail situs mencatatnya; asersi harus membedakan "mulai via gate" vs "mulai via fallback"). |
| Komentar header ~116–118: "The strict-site iframe enters real fullscreen when the exam starts" | **BASI** (sejak opsi (c), bukan sejak v3): di halaman ujian tidak ada fullscreen nyata. `exitParentFullscreen()` kini no-op untuk halaman ujian (tidak berbahaya, tapi komentarnya menyesatkan). Perbarui komentar di kedua suite. |
| `examState()`: membaca `#strike-pill`, `#screen-exam`, `#screen-result`, `#r-viol-list`, `#r-blocked`, chip-chip | **VALID untuk jalur tanpa blokir, TIDAK LENGKAP untuk v3**: tidak ada field `lockedVisible` (`#screen-locked`). Sesudah blokir, v3 menampilkan isolasi (examVisible=false, resultVisible=false) — helper saat ini tidak bisa membedakan "ujian mati" dari "terisolasi". **Harus diperbarui** bila ada cek jalur blokir. |
| `examRunning()` (`examVisible && !resultVisible`) | **VALID** untuk semua cek yang ada (tidak ada cek yang sengaja memblokir). |
| §A "strict v2: leave tab ~6 s + return" (judul + A1–A6) | **VALID secara substansi, label BASI**: judul masih "strict v2" — ganti ke v3. Asersi 0 strike / ujian jalan tetap benar (sensor D2–D4 tidak berubah). |
| §B barrage keyboard (8 tombol + Ctrl+T), §C klik kanan, §D drag-seleksi + clipboard, §E popstate (E1/E2), §F soak 120 dtk | **VALID** — tidak satu pun menyentuh fitur baru v3; sensor yang diuji tidak berubah. §F tetap hanya 120 dtk (D15 150 dtk tetap tidak tercakup). |
| **Tidak ada** cek jalur blokir / isolasi / PIN / laporan | **HARUS DITAMBAH bila v3 diterima sebagai target** (lihat §5.3 G1–G8). Saat ini suite tidak bisa membedakan "shim menahan 3 strike" dari "situs v3 mengisolasi setelah 3 strike". |

### 5.2 `scripts/test-option-c.cjs` (23 cek, 25 `check(`)

| Asersi / bagian | Status untuk v3 |
|---|---|
| `startExam()` helper (sama seperti fake-all, tanpa round-trip shortcut) | **VALID, dengan celah yang sama**: tidak menangani fallback `#btn-mulai-tanpa-fs`. Perbarui seperti §5.1. |
| A1 "exam starts at 360 px desktop" | **VALID — dan kini lebih penting**: start kini melewati gerbang fs N4; A1 secara implisit menguji gerbang lolos via hold opsi (c). **Harus diperbarui**: tambah asersi eksplisit `#err-fs` tersembunyi + `#btn-mulai-tanpa-fs` tersembunyi sesudah mulai (membuktikan mulai via gate, bukan via fallback). |
| A3 "exam page still believes it is fullscreen (spoofed fullscreenElement non-null)" | **VALID — naik prioritas**: di v3, bukan hanya keyakinan kosmetik — gerbang mulai dan `state.fsActive` bergantung padanya. |
| A2, A4, A5, A6, A7 (0 strike, soak, chip stabil, drift <80 px DAN <25%) | **VALID** — baseline `baseW/baseH` kini ditangkap sesudah gerbang; dengan hold opsi (c) nilainya sama (tidak ada fullscreen nyata → tidak ada lompatan). |
| B0 "parent iframe carries allowFullScreen" | **VALID, rasional melemah**: untuk halaman ujian, native `requestFullscreen` tidak pernah dipanggil (hold) sehingga atribut `allow` tidak lagi menentukan; B0 tetap diperlukan untuk §B (halaman generik, fullscreen nyata). Perbarui komentar rasional. |
| B1–B4 (fullscreen nyata di halaman generik) | **VALID** — tidak tersentuh v3. |
| C1–C3 (regresi 1280px) | **VALID**. |
| Komentar header ~134 (sama seperti fake-all) | **BASI** — perbarui seperti §5.1. |

### 5.3 `scripts/test-anti-detect.cjs` (51 cek)

**Tidak tersentuh v3**: 0 referensi ke `asesmen-super-ketat`, `#input-nama`, `#btn-mulai`, atau `screen-*` (grep). Suite probe generik; tidak ada asersi yang basi karena v3.

### 5.4 Cek baru yang harus ditambahkan bila v3 diterima sebagai target (usulan G1–G8, di luar cakupan scan ini)

- **G1 — Gerbang fs lolos via hold:** sesudah klik `#btn-mulai`, `#err-fs` tersembunyi, `#btn-mulai-tanpa-fs` tersembunyi, `fsChip` = "Layar penuh: aktif", ujian jalan. (Memperkuat A1/A3.)
- **G2 — Fallback gate:** bila gerbang gagal (simulasikan dengan menonaktifkan hold? atau di halaman non-ujian), `#btn-mulai-tanpa-fs` muncul dan mengkliknya memulai ujian dengan catatan trail "Dimulai TANPA layar penuh". (Jalur ini belum pernah diuji; cara mensimulasikan kegagalan gate butuh desain — jangan asal mematikan shim.)
- **G3 — Blokir → isolasi:** picu 3 strike sengaja (mis. 3× klik kanan) → tunggu >1 dtk (N6) → `#screen-locked` terlihat, `#screen-result` tersembunyi, `#iso-strikes` = "3 percobaan tercatat".
- **G4 — PIN salah:** di layar isolasi, masukkan PIN salah → tetap terkunci, `#err-unlock` tampil, `pinFails` bertambah (terbaca lewat trail sesudah unlock benar).
- **G5 — PIN benar (1234):** masukkan `1234` → `#screen-locked` tersembunyi, `#screen-result` terlihat, `#r-blocked` tampil dengan teks "pengawas membuka blokir dengan PIN", `#r-trail-list` berisi entri blokir + buka-blokir.
- **G6 — Salin laporan:** klik `#btn-salin-laporan` → clipboard berisi teks yang diawali "LAPORAN PENGAWAS — ASESMEN SUPER KETAT" dan memuat status "DIBLOKIR".
- **G7 — Unduh laporan:** klik `#btn-unduh-laporan` → file `laporan-pengawas-tes.txt` terunduh lewat relay (jalur blob + `a.click()` di iframe — belum terbukti).
- **G8 — Isolasi tidak bertahan reload:** sesudah G3 (sebelum unlock), reload iframe via address bar → layar mulai segar muncul (bukti N1: isolasi in-memory saja).

## 6. Kesimpulan

- **Versi situs saat ini: v3, TERKONFIRMASI.** `index.html` 83.352 byte, sha256 `cc6eeb71941f296092760db0c3d9d93efa87e97a32bb38d937045725a951a5bc` — berbeda dari v2 (`b00f6026…dc78a`). Tidak ada bundle JS eksternal; satu-satunya aset eksternal adalah Google Fonts.
- **Tidak ada detektor sensor baru.** D1–D23 tetap, mekanisme sama. Dua pertanyaan audit lama terjawab dari sumber v3 (D6 target=document, D16 listener-based — keduanya tertutup mekanisme shim), dan satu koreksi: tidak ada statement `debugger` di situs (D13b → N/A).
- **Yang baru adalah konsekuensi + gerbang + laporan** (N1–N6): isolasi/PIN, fullscreen-first gate dengan tombol fallback, Laporan Pengawas (salin/unduh), jeda blokir 1 dtk.
- **Celah baru vs shim: tidak ada.** Gerbang fs lolos lewat hold opsi (c) yang sudah ada (bukti kode) — tetapi opsi (c) sendiri belum pernah di-run (`test-option-c.cjs` 0 hasil di repo) dan skor 275/275 lama diukur tanpa opsi (c). Sebelum v3 diterima sebagai target, yang harus hijau adalah `test-option-c.cjs` 23/23 + `test-fake-all-detect.cjs` 41/41 di atas v3, bukan sekadar scan ini.
- **Asersi basi:** komentar "real fullscreen" di kedua suite; judul §A "strict v2"; helper `startExam` tanpa penanganan fallback `#btn-mulai-tanpa-fs`; `examState` tanpa field isolasi. **"E4–E6" tidak ada di repo** — tidak ada yang bisa dinyatakan basi di sana. **Yang harus diperbarui/ditambah:** penanganan fallback gate, asersi eksplisit gerbang (G1–G2), dan seluruh jalur blokir→isolasi→PIN→laporan (G3–G8).
- Rekomendasi: terima v3 sebagai target baru (tidak ada sensor baru yang memaksa perubahan shim), lalu jalankan ulang semua suite dari nol di atas v3 + tambahkan G1–G8. Pemindaian ulang berkala tetap disarankan — situs ini sudah berubah dua kali tanpa pemberitahuan (v1→v2, v2→v3).
