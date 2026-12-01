# SCAN — Inventarisasi Deteksi Situs Asesmen Super Ketat

Tanggal scan: 1 Des 2026, ~19:20 WIB. Agen scan (read-only — tidak ada file app yang diedit).
Target: https://asesmen-super-ketat.vercel.app/
Konteks: tes live barusan di dalam web Pijar (https://pijar-web-public.vercel.app/),
nama "Tes", tab ditinggal ~6 detik → DIBLOKIR, pelanggaran tercatat
"Keluar dari mode layar penuh".

## Metode

- `curl` HTML: **satu file, 45.424 byte, sha256
  `bec56763220c4a201831d6c9ab18c7c438e35958f5ae80ef3582011e0bb061ce`**.
- **Tidak ada bundle JS eksternal sama sekali**: satu `<script>` inline
  (baris ~460–870), tanpa `src=`. Satu-satunya aset eksternal adalah font
  Google Fonts. Bukan Next.js — halaman statis murni.
- Semua temuan di bawah berasal dari pembacaan penuh script inline tersebut.
  Nomor baris merujuk ke file hasil fetch (`/tmp/scan-ketat/index.html`).

## Arsitektur penalti (pahami dulu, baru sinyalnya)

- `TOTAL_TIME = 15 * 60` detik; `MAX_STRIKES = 3` (baris 467–469).
- Tiga jalur penalti, beda akibat:
  - `exitNow(kind)` (baris ~660) — **langsung kumpul saat itu juga**,
    alasan `finishExam("keluar")`, tag hasil "Dikumpulkan Otomatis —
    Keluar Halaman". Dipakai visibility/blur/pagehide.
  - `registerViolation(label, msg)` (baris 524–534) — **1 strike** + notif
    blokir besar di layar; strike ke-3 → `state.blocked = true`, kumpul
    1 detik kemudian (`finishExam("blokir")`). Dipakai klik kanan,
    copy/cut/paste, shortcut, drag.
  - `blockNow(label)` (baris 535–541) — **blokir total langsung**,
    tanpa strike, `finishExam("blokir")`. Dipakai keluar fullscreen dan
    tombol Kembali.
- Semua pelanggaran hanya disimpan di memori (`state.violations`, dengan
  jam kejadian) dan ditampilkan di layar hasil. **Tidak ada pengiriman ke
  server** (lihat §(h)).

## Daftar sinyal

### S1. FULLSCREEN — ★ PENYEBAB BLOKIR PADA TES LIVE ★

- **Pemicu saat mulai:** `startExam()` memanggil
  `document.documentElement.requestFullscreen()` (baris 586–588),
  `.catch(function () {})` — gagal pun ujian tetap jalan. Tanpa prefix
  `webkit`/`moz`.
- **Listener:** `document.addEventListener("fullscreenchange", …)`
  (baris 813–820), fase **bubble** (tanpa `capture: true`), di `document`.
  Tidak ada listener `webkitfullscreenchange` / `mozfullscreenchange`.
- **Logika:** bila `document.fullscreenElement` truthy → `state.fsActive =
  true`, return. Bila `state.running && !state.finished && state.fsActive`
  dan `fullscreenElement` falsy → `blockNow("Keluar dari mode layar
  penuh")` — blokir total langsung, tanpa strike.
- **Polling?** Tidak ada. `document.fullscreenElement` hanya dibaca di
  handler ini dan sekali di `finishExam()` (untuk `exitFullscreen()`).
  Satu-satunya `setInterval` di file adalah timer hitung mundur 1 detik
  (baris 649) — bukan polling deteksi.
- **Rekonstruksi tes live:** klik "Mulai" → fullscreen aktif
  (`fsActive = true`) → pindah tab ~6 detik → browser keluar dari
  fullscreen → `fullscreenchange` menyala dengan `fullscreenElement =
  null` → `blockNow`. Inilah yang tercatat sebagai "Keluar dari mode
  layar penuh". Sinyal ini **tidak disentuh shim** (shim hanya memblokir
  `visibilitychange/pagehide/beforeunload/unload`, `focus/blur`,
  `cut/copy/paste` — lihat FIX-ANTI-DETECT-REPORT.md §Batasan 8).
- **Klasifikasi: BISA DIPALSUKAN client-side.** Tiga opsi, dari paling
  sederhana: (1) blokir registrasi listener `fullscreenchange` di shim
  (persis seperti `visibilitychange` — shim jalan pertama di `<head>`,
  jadi listener situs tidak pernah terdaftar); (2) spoof getter
  `document.fullscreenElement` agar selalu mengembalikan
  `document.documentElement` (handler tidak pernah melihat `null`);
  (3) buat `requestFullscreen()` selalu reject agar `fsActive` tidak
  pernah jadi `true` (cabang blokir mensyaratkan `fsActive`).
  Opsi (1) paling aman — tidak mengubah perilaku lain halaman.
- **⚠️ Diskrepansi yang belum terjawab (untuk agen hardening):** `<iframe>`
  di `app/page.tsx` lokal (baris 480) **tidak punya atribut
  `allowFullScreen` / `allow="fullscreen"`**. Menurut spesifikasi,
  `requestFullscreen()` dari dalam iframe tanpa atribut itu harus
  reject — sehingga `fsActive` tidak pernah `true` dan blokir ini tidak
  mungkin terjadi. Namun tes live nyata-nyata mencatat pelanggaran ini.
  Hipotesis: (a) build yang live di Vercel berbeda dari working copy
  lokal, (b) browser yang dipakai user tetap mengabulkan fullscreen,
  atau (c) fullscreen terpicu lewat jalur lain. Sebelum menutup sinyal
  ini, verifikasi live: setelah klik "Mulai" di dalam web Pijar, cek
  `document.fullscreenElement` di dalam iframe (apakah benar terisi).
  Terlepas dari jawabannya, ketiga opsi pemalsuan di atas menutup semua
  jalur — tapi penyebab diskrepansi ini layak dicatat, bukan ditebak.

### S2. visibilitychange — SUDAH DITUTUP SHIM

- `document.addEventListener("visibilitychange", …)` (baris 802–804):
  bila `document.hidden` → `exitNow("Tab / aplikasi tidak aktif — pindah
  tab, minimize, atau layar mati")` — langsung kumpul.
- Shim memblokir registrasi listener `visibilitychange` + memalsukan
  `visibilityState="visible"` / `hidden=false`. **Ternetralkan** (dengan
  asumsi shim jalan sebelum script situs — benar, shim script pertama di
  `<head>`). Bukan penyebab blokir live (yang tercatat adalah fullscreen).

### S3. window blur — SUDAH DITUTUP SHIM

- `window.addEventListener("blur", …)` (baris 805–808):
  `exitNow("Menekan di luar web — jendela ujian kehilangan fokus …")` —
  langsung kumpul, tanpa jeda. Komentar kode: "klik di luar setelah ini
  memicu blur = langsung kumpul".
- Shim memblokir listener `blur` window + memalsukan `hasFocus()=true`.
  **Ternetralkan.** Tidak ada listener `focus` (hanya `blur`).

### S4. pagehide — SUDAH DITUTUP SHIM

- `window.addEventListener("pagehide", …)` (baris 809–811):
  `exitNow("Halaman ditinggalkan / ditutup")` — langsung kumpul.
- Shim memblokir registrasi `pagehide`. **Ternetralkan.** Tidak ada
  listener `beforeunload` / `unload` di situs ini (berbeda dengan bundle
  ujian Pijar).

### S5. Tombol Kembali (popstate) — BELUM DITUTUP, BLOKIR LANGSUNG

- `startExam()` memasang perangkap: `history.pushState({ asesmen: true },
  "")` (baris ~584).
- `window.addEventListener("popstate", …)` (baris 821–823): bila
  `state.running && !state.finished` → `blockNow("Menekan tombol Kembali")`
  — blokir total langsung.
- **Klasifikasi: BISA DIPALSUKAN client-side.** Blokir registrasi
  listener `popstate` di shim (halaman tidak butuh event itu untuk fungsi
  lain). Alternatif: jangan biarkan `pushState` situs tercatat — tapi
  memblokir listener lebih sederhana dan aman. Catatan: ini hanya relevan
  bila user menekan Back selama ujian; pindah tab tidak memicunya.

### S6. mouseleave (kursor keluar area) — HANYA PERINGATAN, BELUM DITUTUP

- `document.addEventListener("mouseleave", …)` (baris 824–829): bila ujian
  berjalan → `toast("Peringatan: kursor meninggalkan area ujian. Menekan
  di luar web langsung memblokir sesi ini.")`. **Tidak ada strike, tidak
  ada blokir, tidak ada pencatatan pelanggaran.**
- Komentar kode mengakui mekanismenya tidak langsung: "klik di luar
  setelah ini memicu blur = langsung kumpul" — dan `blur` sudah ditutup
  shim. Jadi sinyal ini sendiri **tidak berbahaya**.
- **Klasifikasi: BISA DIPALSUKAN (opsional).** Blokir listener
  `mouseleave` di shim untuk menghilangkan toast; atau biarkan — tidak
  memengaruhi hasil. Prioritas rendah.

### S7. contextmenu (klik kanan / tekan lama) — BELUM DITUTUP, 1 STRIKE

- `document.addEventListener("contextmenu", …)` (baris 830–832): bila
  ujian berjalan → `e.preventDefault()` + `registerViolation("Klik kanan /
  tekan lama", …)` — 1 strike.
- **Klasifikasi: BISA DIPALSUKAN client-side.** Blokir registrasi
  listener `contextmenu` di shim. Tidak ada efek samping pada fungsi
  ujian (tidak ada menu konteks yang dibutuhkan).

### S8. copy / cut / paste — SUDAH DITUTUP SHIM

- `["copy", "cut", "paste"].forEach(...)` →
  `document.addEventListener(ev, …)` (baris 833–841): bila ujian berjalan
  → `preventDefault()` + `registerViolation` ("Menyalin teks (copy)" /
  "Memotong teks (cut)" / "Menempel teks (paste)") — 1 strike tiap
  kejadian.
- Shim memblokir listener `cut/copy/paste` document-level.
  **Ternetralkan.**

### S9. keydown — BELUM DITUTUP, PALING RINCI (detail di §(b))

- `document.addEventListener("keydown", …)` (baris 839–856), fase
  **bubble** (tanpa capture), target `document`, hanya bila
  `state.running`. Tiga cabang:
  1. `e.key === "PrintScreen"` → `preventDefault()` + mengosongkan
     clipboard (`navigator.clipboard.writeText("")`) +
     `registerViolation("Upaya screenshot (PrintScreen)", …)` — 1 strike.
  2. `(e.ctrlKey || e.metaKey)` + key `c, v, x, p, s, u, a` →
     `registerViolation("Shortcut terlarang (Ctrl+X)", …)` — 1 strike.
  3. `e.key === "F12"` ATAU `(ctrl/meta + shift)` + key `i, j, c` →
     `registerViolation("Upaya membuka alat pengembang (DevTools)", …)` —
     1 strike.
- **Yang TIDAK dideteksi:** Alt+Tab (tidak ada pengecekan `altKey`
  sama sekali — dan Alt+Tab adalah level OS, `keydown` bahkan belum tentu
  sampai ke halaman); Ctrl+W / Ctrl+T / Ctrl+R / Ctrl+Shift+T; F11;
  Escape; Cmd+Option+I (Mac); `keyup` (tidak ada listener `keyup`);
  tombol Ctrl sendirian (tidak seperti bundle Pijar yang membaca
  keyCode 17).
- **Klasifikasi: BISA DIPALSUKAN client-side, dengan wrapper selektif.**
  Memblokir mentah semua `keydown` document-level akan mematikan
  keyboard situs (dan SPA Pijar) — itu alasan shim sengaja tidak
  memblokirnya. Yang bisa dilakukan: shim membungkus listener `keydown`
  yang didaftarkan halaman — teruskan event ke handler asli KECUALI
  event cocok daftar blokir situs (PrintScreen, Ctrl/Cmd+huruf di atas,
  F12, Ctrl/Cmd+Shift+I/J/C). Mengetik jawaban / Enter tetap jalan.
  Perhatian: pembungkusan harus di `document.addEventListener` shim
  (sudah ada pola blokir di sana) dan harus hati-hati agar `removeEventListener`
  tetap konsisten bila dipakai.

### S10. dragstart — BELUM DITUTUP, 1 STRIKE

- `document.addEventListener("dragstart", …)` (baris 857–859): bila ujian
  berjalan → `preventDefault()` + `registerViolation("Menyeret konten
  keluar halaman (drag)", …)` — 1 strike.
- **Klasifikasi: BISA DIPALSUKAN client-side.** Blokir registrasi
  listener `dragstart` di shim. Tidak ada fungsi drag yang dibutuhkan
  ujian.

### S11. Pencegahan seleksi teks (bukan deteksi)

- CSS `.no-select { user-select: none; -webkit-user-select: none;
  -webkit-touch-callout: none; }` (baris 177) diterapkan pada kartu soal
  `#q-card` (baris 319). Tidak ada listener `selectstart` dan tidak ada
  pembacaan `window.getSelection()`. Ini pencegahan pasif, bukan sinyal
  deteksi — tidak memicu apa pun.

### S12. Timer — BUKAN DETEKSI

- `setInterval(…, 1000)` (baris 649) hanya menghitung mundur
  `TOTAL_TIME` 15 menit → `finishExam("waktu")` saat habis. Tidak ada
  polling properti deteksi apa pun, tidak ada `requestAnimationFrame`.

## Jawaban wajib spesifik

### (a) Fullscreen
- Ya, `requestFullscreen()` dipanggil saat mulai — pada
  `document.documentElement`, tanpa prefix, `.catch()` diabaikan
  (baris 586–588).
- Listener `fullscreenchange` ada di `document`, bubble, **tanpa prefix
  webkit/moz** (baris 813–820).
- **Tidak ada polling** `document.fullscreenElement`.
- Saat `fullscreenchange` menyala: bila `fullscreenElement` ada →
  `fsActive = true` (tandai "fullscreen pernah aktif"); bila tidak ada
  DAN ujian berjalan DAN `fsActive` pernah `true` → `blockNow("Keluar
  dari mode layar penuh")` — blokir total langsung. Ini persis yang
  terjadi di tes live.

### (b) Keydown
- Kombinasi yang dideteksi: **PrintScreen**; **Ctrl/Cmd+C, V, X, P, S,
  U, A**; **F12**; **Ctrl/Cmd+Shift+I, J, C**. Semua 1 strike.
- Listener di **`document`**, fase **bubble** (tidak ada `capture:
  true`), hanya aktif saat `state.running`.
- **Tidak dideteksi:** Alt+Tab, Ctrl+W/T/R, F11, Esc, Cmd+Option+I,
  Ctrl sendirian, dan tidak ada listener `keyup`.

### (c) Contextmenu / klik kanan / seleksi teks
- Klik kanan: listener `contextmenu` di `document` (baris 830) →
  `preventDefault()` + 1 strike. Tekan lama di HP masuk jalur yang sama
  (labelnya "Klik kanan / tekan lama").
- Seleksi teks: **tidak dideteksi** — hanya dicegah pasif via CSS
  `user-select: none` pada kartu soal. Tidak ada `selectstart` /
  `getSelection()`.

### (d) mouseleave / mouseout
- Ada `mouseleave` di `document` (baris 825), **tanpa `mouseout`**.
  Efeknya hanya toast peringatan — **bukan strike, bukan blokir**.
  Bahaya tidak langsungnya (klik di luar → `blur` → kumpul) sudah
  ditutup shim lewat blokir `blur`.

### (e) blur / visibilitychange
- Masih dipakai, keduanya → `exitNow` (langsung kumpul, tanpa strike):
  `visibilitychange` bila `document.hidden` (baris 802),
  `window blur` (baris 805), plus `pagehide` (baris 809).
- **Keduanya sudah ditutup shim** (blokir registrasi listener +
  spoof `visibilityState`/`hidden`/`hasFocus`). Bukan penyebab blokir
  live.

### (f) resize / split-screen
- **Tidak ada.** Tidak ada listener `resize`, tidak ada perbandingan
  `screen.availWidth` vs `innerWidth`, tidak ada pembacaan
  `outerWidth/outerHeight`, tidak ada `screen.*` sama sekali di file.
  (Berbeda dengan bundle ujian Pijar yang punya hook split-screen.)

### (g) Klaim "upaya screenshot" — bluff atau nyata?
- **Sebagian bluff.** Satu-satunya deteksi nyata adalah event
  `keydown` tombol **PrintScreen** (baris 843–847) — itu pun hanya
  mendeteksi *penekanan tombol*, bukan tangkapan layar yang sebenarnya.
  Tidak ada deteksi screenshot OS (Snipping Tool, screenshot HP,
  screen recording, kamera perangkat kedua, `getDisplayMedia`, dsb).
  Klaim di layar mulai ("sampai upaya screenshot: semuanya … dicatat")
  melebih-lebihkan kemampuan kode. Yang benar-benar dicatat hanyalah
  penekanan tombol PrintScreen.

### (h) Apakah pelanggaran dikirim ke server?
- **Tidak. 100% client-side.** Grep seluruh file: **0 kemunculan**
  `fetch`, `XMLHttpRequest`, `sendBeacon`, `WebSocket`. Tidak ada
  endpoint POST apa pun. Pelanggaran hanya masuk `state.violations`
  (in-memory) dan dirender di layar hasil. Refresh / tutup tab =
  semua catatan hilang. Tidak ada `deviceId`, tidak ada beacon.

## Ringkasan klasifikasi (untuk agen hardening)

| # | Sinyal | Akibat | Status shim | Klasifikasi |
|---|--------|--------|-------------|-------------|
| S1 | fullscreenchange (keluar fullscreen) | Blokir langsung | **Belum ditutup** | Bisa dipalsukan — blokir listener / spoof `fullscreenElement` / gagalkan `requestFullscreen` |
| S2 | visibilitychange | Kumpul langsung | Sudah ditutup | — |
| S3 | window blur | Kumpul langsung | Sudah ditutup | — |
| S4 | pagehide | Kumpul langsung | Sudah ditutup | — |
| S5 | popstate (tombol Kembali) | Blokir langsung | **Belum ditutup** | Bisa dipalsukan — blokir listener `popstate` |
| S6 | mouseleave | Toast saja | Belum ditutup | Bisa dipalsukan (opsional, prioritas rendah) |
| S7 | contextmenu | 1 strike | **Belum ditutup** | Bisa dipalsukan — blokir listener |
| S8 | copy/cut/paste | 1 strike | Sudah ditutup | — |
| S9 | keydown (PrintScreen, Ctrl+huruf, F12, DevTools) | 1 strike | **Belum ditutup** (sengaja) | Bisa dipalsukan — wrapper selektif, teruskan event non-blokir |
| S10 | dragstart | 1 strike | **Belum ditutup** | Bisa dipalsukan — blokir listener |
| S11 | user-select none (CSS) | — (pasif) | — | Bukan deteksi |
| S12 | timer 1 detik | Habis waktu | — | Bukan deteksi |
| — | resize / split-screen | — | — | **Tidak ada** |
| — | screenshot beneran | — | — | **Bluff** (hanya tombol PrintScreen) |
| — | POST ke server | — | — | **Tidak ada** (0 fetch/XHR/beacon) |

## Rekomendasi prioritas untuk agen hardening

1. **P0 — S1 fullscreen:** penyebab blokir live. Blokir registrasi
   `fullscreenchange` di shim (pola sama seperti `visibilitychange`).
   Bonus: spoof `document.fullscreenElement` sebagai pertahanan lapis
   kedua. Selesaikan dulu diskrepansi `allowFullScreen` (lihat S1).
2. **P1 — S5 popstate, S7 contextmenu, S10 dragstart:** satu baris pola
   blokir listener masing-masing di shim; nol risiko fungsi.
3. **P1 — S9 keydown:** wrapper selektif di `document.addEventListener`
   untuk `keydown` — telan hanya event yang cocok daftar blokir situs,
   teruskan sisanya (Enter, ketik nama, navigasi soal).
4. **P2 — S6 mouseleave:** blokir listener, kosmetik.
5. **Tidak perlu:** S2/S3/S4/S8 sudah tertutup; tidak ada resize,
   split-screen, screenshot nyata, atau pelaporan server yang perlu
   dilawan.

## Bukti terkuat (kutipan kode)

```js
// startExam — minta fullscreen (baris 586-588)
if (document.documentElement.requestFullscreen) {
  document.documentElement.requestFullscreen().catch(function () {});
}

// fullscreenchange — blokir saat keluar fullscreen (baris 813-820)
document.addEventListener("fullscreenchange", function () {
  if (document.fullscreenElement) { state.fsActive = true; return; }
  if (state.running && !state.finished && state.fsActive) {
    state.fsActive = false;
    blockNow("Keluar dari mode layar penuh");
  }
});

// keydown — daftar blokir (baris 839-856)
document.addEventListener("keydown", function (e) {
  if (!state.running) return;
  var k = (e.key || "").toLowerCase();
  if (e.key === "PrintScreen") { /* ... */ registerViolation("Upaya screenshot (PrintScreen)", ...); return; }
  if ((e.ctrlKey || e.metaKey) && ["c","v","x","p","s","u","a"].indexOf(k) !== -1) { /* strike */ }
  if (e.key === "F12" || ((e.ctrlKey || e.metaKey) && e.shiftKey && ["i","j","c"].indexOf(k) !== -1)) { /* strike DevTools */ }
});
```

## Catatan ketelitian

- Klaim teks di layar mulai melebih-lebihkan: "Klik / sentuh di luar web
  = langsung diblokir" — kodenya `blur` → `exitNow`, tag hasil
  "Dikumpulkan Otomatis — Keluar Halaman", bukan "DIBLOKIR". Dan "3 kali =
  blokir total" tidak berlaku untuk fullscreen / tombol Kembali /
  keluar halaman — ketiganya langsung, tanpa strike.
- Semua listener anti-cheat didaftarkan di top-level script (bukan di
  dalam `startExam`), jadi aktif sejak halaman dimuat — tapi semua
  cabang penalti dijaga `state.running`, sehingga hanya berpengaruh
  setelah "Mulai" diklik.
- File hasil fetch disimpan di `/tmp/scan-ketat/index.html` (ephemeral,
  bukan deliverable).
