# STRICT-GAP-AUDIT — Pemetaan Detektor → Shim → Tes

**Tanggal audit:** Selasa, 1 Des 2026, ~22:40 WIB
**Repo:** `prataava/pijar-web-public` (main)
**Target audit:** `lib/bridge-shim.ts` (tree yang dibaca: **1.455 baris**), `scripts/test-fake-all-detect.cjs` (567 baris, 41 cek), `scripts/test-option-c.cjs` (531 baris, 23 cek), `scripts/test-anti-detect.cjs` (439 baris, 51 cek)
**Sumber inventaris:** `SCAN-ASESMEN-KETAT-V3.md` (situs ketat v2, D1–D23, sha256 `b00f6026…dc78a`), `FIX-ANTI-DETECT-REPORT.md` (detektor bundle ujian Pijar), `FIX-FAKE-ALL-DETECT-REPORT.md` (tabel cakupan shim + §10/§11), `FIX-OPTION-C-WORKER.md` + `REVIEW-OPTION-C.md` (opsi (c))
**Sifat audit:** READ-ONLY terhadap kode. Tidak ada file lain yang diedit, tidak ada build/minify/test yang dijalankan, tidak ada browser yang dipakai. Status "PROVEN" di sini berarti **ada bukti run tes di dalam repo/laporan** (skor suite yang tercatat), bukan hasil run audit ini.

## 0. Catatan keadaan tree — BACA DULU

Tree yang diaudit **bukan lagi HEAD `3227b7a3`** seperti yang tertulis di tugas:

- Shim di tree sudah **1.455 baris** dan sudah berisi opsi (c) (`isExamPage()` baris 239–248, hold `requestFullscreen`/`exitFullscreen` baris 913–996, `EXAM_HOSTS` baris 239). Laporan pekerja opsi (c) (`FIX-OPTION-C-WORKER.md`, ~22:00 WIB) mencatat shim 1.378 → 1.444 baris — tree saat ini 11 baris lebih panjang, dan sudah memuat perbaikan atas temuan review R1/R3/R4 (varian legacy `webkitRequestFullScreen`/`webkitCancelFullScreen` baris 934/976; `webkitIsFullScreen`/`mozFullScreen` flag-based `__fsBool` baris 892; konstanta `EXAM_HOSTS` baris 239). Artinya tree sudah bergerak melewati laporan pekerja maupun review.
- Hash minified di tree saat ini: `BRIDGE_SHIM_MIN_HASH = "5d1668e239ce"` (`lib/bridge-shim.min.ts:11`) — berbeda dari hash pekerja opsi (c) `c6e5dfad1b3e` maupun hash HEAD `3227b7a3` (`64a5124c73b4`). String `"asesmen-super-ketat.vercel.app"` terverifikasi hadir 1× di file minified (grep). **Konsistensi isi source ↔ minified tidak dapat diverifikasi dalam audit read-only ini** (butuh menjalankan `scripts/minify-shim.cjs` — dilarang untuk audit ini). Agen gabungan wajib menjalankan minify-shim (assert 27 marker) sebelum mengklaim live.
- `scripts/test-option-c.cjs` sudah ada di tree, tetapi **tidak ada satu pun hasil run-nya di dalam repo** (tidak ada log, tidak ada laporan skor). Pekerja opsi (c) sengaja tidak menjalankan Playwright; review opsi (c) juga tidak menjalankan apa pun. Agen gabungan sedang menjalankan verifikasi dari nol (`VERIFY-FROM-ZERO-RUNBOOK.md` mengharapkan `test-option-c.cjs` 23/23). Sampai run itu selesai dan hijau, semua yang bergantung pada opsi (c) berstatus **CLOSED-UNPROVEN**, bukan PROVEN.
- `research/` hanya berisi bundle **portal Pijar** (`main.1.23.3.js` dkk.) — **tidak ada salinan sumber situs ketat** di repo. Akibatnya tiga pertanyaan mekanisme tidak bisa dijawab dari repo dan harus dijawab dari sumber live situs (lihat S-skenario): target registrasi `mouseleave` (D6), listener vs polling `navigator.onLine` (D16), dan pemakaian statement `debugger` (D13b).

## 1. Ringkasan hitungan

| Status | Arti | Jumlah |
|---|---|---|
| **CLOSED-PROVEN** | Mekanisme shim ada + ada tes runtime yang lolos | **15** |
| **CLOSED-UNPROVEN** | Mekanisme shim ada di kode, tanpa tes runtime yang membuktikannya | **19** |
| **GAP** | Tidak ada penutup (sebagian tidak bisa ditutup dari JS halaman — dicatat sebagai GAP dengan alasannya) | **5** |
| **LIMIT** | Bukan detektor / batas desain, tidak bisa ditutup dari klien | **3** |
| **N/A** | Bukan detektor (bluff / tidak ada di situs) | **2** |
| **Total baris yang dinilai** | D1–D23 (23) + Pijar P1–P14 (14) + hardening ekstra P15–P21 (7) | **44** |

Rincian per kelompok:

- **Situs ketat D1–D23:** PROVEN 9 · UNPROVEN 12 · N/A 2.
  PROVEN: D2, D3, D4, D5, D7, D8, D11, D12, D13. UNPROVEN: D1 (kaki 360px), D6, D9 (kombinasi yang belum ditekan), D10, D14 (kaki 360px), D15, D16, D17, D18, D19, D20, D21. N/A: D22, D23.
- **Bundle ujian Pijar P1–P14:** PROVEN 6 (P1, P3, P4, P5, P6, P7) · UNPROVEN 1 (P2) · LIMIT 3 (P8, P9, P10) · GAP 4 (P11, P12, P13, P14).
- **Hardening ekstra tanpa detektor di inventaris P15–P21:** UNPROVEN 6 (P15–P20) · GAP 1 (P21).

Standar bukti yang dipakai: **CLOSED-PROVEN** hanya bila ada cek bernama di salah satu dari tiga suite yang secara langsung mengeksekusi jalur itu dan tercatat lolos (skor 51/51 anti-detect, 41/41 fake-all, keduanya dari `FIX-FAKE-ALL-DETECT-REPORT.md` §8; untuk opsi (c) belum ada skor tercatat → UNPROVEN). Tes *probe sintetis* in-realm (`test-anti-detect.cjs` `runProbe`) dihitung sebagai bukti runtime untuk jalur listener/property handler — dengan catatan yang dicantumkan di tiap baris bahwa dispatch sintetis bukan peristiwa browser nyata (khususnya `pagehide`/tab-switch nyata, lihat P11).

## 2. Tabel pemetaan — situs ketat v2 (D1–D23)

`S:` = `lib/bridge-shim.ts`. `T:` = suite + nama cek. Nomor baris shim dari tree yang dibaca (1.455 baris).

| # | Detektor (bukti di situs v2) | Mekanisme shim (file:baris) | Tes yang membuktikan | Status |
|---|---|---|---|---|
| D1a | `fullscreenchange` / `fullscreenElement` — keluar fullscreen → blokir langsung (1280px) | Blokir listener `S:512–513` (standar + webkit/moz, semua target); netralisasi `onfullscreenchange/onfullscreenerror` `S:462,466,481`; spoof getter `fullscreenElement`/`webkitFullscreenElement`/`mozFullScreenElement` flag-based `S:885–886,903–905`; `fullscreenEnabled` true `S:906–908`; `matchMedia("(display-mode: fullscreen)")` → `matches:true` `S:1087–1105` | `test-fake-all-detect.cjs` §A: A3 "after 6 s away + return: exam still running", A4 "0 strikes" (1280px, tab switch nyata ~6 dtk) | **CLOSED-PROVEN** (1280px) |
| D1b | Sama, di **mode desktop 360px** — transisi fullscreen mengubah `innerHeight` 2.670 → 800 | Opsi (c): `isExamPage()` `S:239–248` (`EXAM_HOSTS = ["asesmen-super-ketat.vercel.app"]`); `requestFullscreen` di-HOLD (native tidak dipanggil) hanya di halaman ujian `S:913–931` (+ varian prefixed `S:934–950`); `exitFullscreen` di-HOLD `S:955–971` (+ prefixed `S:976–996`) | `test-option-c.cjs` §A: A3 "exam page still believes it is fullscreen (spoofed fullscreenElement non-null)", A4/A5 "0 strikes, NOT blocked (soak ≥25 s)", A6 "size chip stabil", A7 "drift <80 px AND <25%" — **suite ada, belum pernah di-run di repo** (lihat §0) | **CLOSED-UNPROVEN** |
| D2 | `visibilitychange` → kumpul langsung bila `document.hidden` | Getter `visibilityState` → `"visible"` `S:430–433`; `hidden` → `false` `S:436–439`; blokir listener `S:510`; netralisasi `onvisibilitychange` `S:459,462` | `test-anti-detect.cjs` §B/§C probe: `visChange = 0` ("all leak signals blocked", sum 0); `test-fake-all-detect.cjs` §A A3/A4 + A6 "tab chip reads visible again" (tab switch nyata) | **CLOSED-PROVEN** |
| D3 | `window blur` (+ `hasFocus` ×2) → kumpul langsung | `hasFocus()` → `true` `S:441`; blokir listener `focus/blur/focusin/focusout` window/document `S:531`; netralisasi `onblur/onfocus/onfocusin/onfocusout` window+document `S:462,466` | `test-anti-detect.cjs` probe: `winBlur/winFocus/docFocus/docBlur/docFocusIn/docFocusOut = 0`, `inputFocus = 1` (fokus elemen tetap jalan); `test-fake-all-detect.cjs` §A A3/A4 | **CLOSED-PROVEN** |
| D4 | `pagehide` (+ `beforeunload` ×1, `unload` ×1) → kumpul langsung | Blokir listener `pagehide/beforeunload/unload` semua target `S:510–511`; netralisasi `onpagehide/onbeforeunload/onunload` window+document `S:462,466` | `test-anti-detect.cjs` probe: `pagehideWin/pagehideDoc/beforeUnload/unload = 0` (dispatch sintetis in-realm). Catatan: `pagehide` nyata saat tab-switch tidak pernah diobservasi langsung — yang terbukti adalah listener tidak bisa terdaftar + hasil akhir §A fake-all (ujian tidak terkumpul) | **CLOSED-PROVEN** |
| D5 | `popstate` (tombol Kembali) → blokir langsung | Blokir listener `popstate` window/document `S:535`; pill-sync internal shim lewat `__addInternal` (bypass) `S:553–560` | `test-fake-all-detect.cjs` §E: E1 "history.back() (popstate): exam NOT blocked/finished", E2 "0 strikes" — `history.back()` nyata | **CLOSED-PROVEN** |
| D6 | `mouseleave` ×1 → toast peringatan saja | Blokir listener `mouseleave/mouseout` **window/document saja** `S:532`; netralisasi `onmouseout` window+document `S:462,466`. **Element-level tidak diblokir** (sengaja, agar UI portal tidak rusak) | **Tidak ada.** Tidak satu pun suite mendispatch `mouseleave`/`mouseout` atau menggerakkan pointer keluar viewport. Target registrasi situs tidak tercatat di scan (tidak ada sumber situs di `research/`) — bila situs mendaftarkan di elemen (mis. `body`/kartu), shim ini **tidak menutupnya** | **CLOSED-UNPROVEN** (kemungkinan GAP bila target = elemen; lihat S6) |
| D7 | `contextmenu` ×1 → 1 strike | Blokir listener **semua target** `S:528–529`; netralisasi `oncontextmenu` window+document+Element/HTMLElement/SVGElement `S:462,466,481` | `test-fake-all-detect.cjs` §C: C1 "right-click on question text: 0 strikes", C2 "exam still running" — klik kanan nyata | **CLOSED-PROVEN** |
| D8 | `copy`/`cut`/`paste` ×6/×7/×7 → 1 strike tiap kejadian | Blokir listener **semua target** `S:528–529`; netralisasi `oncopy/oncut/onpaste` Element/HTMLElement/SVGElement `S:481` | `test-fake-all-detect.cjs` §D: D2 "real Ctrl+C fills the clipboard with the question text", D3 "0 strikes", D4 "exam still running"; `test-anti-detect.cjs` probe: `docCut/docCopy/docPaste = 0` | **CLOSED-PROVEN** |
| D9a | `keydown` — kombinasi yang **sudah ditekan di tes**: PrintScreen, F12, Ctrl+Shift+I, Ctrl+C/V/F/P/U, Ctrl+T | Capture-phase swallow `__blockedKeyCombo` `S:599–628` + `__swallowKey` `S:630–640` (pengecualian target editable, kecuali lone modifier) + handler capture keydown/keyup/keypress `S:645–668`; **tanpa `preventDefault`** (aksi browser tetap jalan) | `test-fake-all-detect.cjs` §B: 8 tombol barrage masing-masing "0 strikes, exam still running" + Ctrl+T "0 strikes … while new tab is front" + sesudah tutup tab; `startExam` round-trip Ctrl+A/C/V memulihkan "Tes" | **CLOSED-PROVEN** (subset ini) |
| D9b | `keydown` — kombinasi **belum ditekan di tes**: Ctrl+A/S/G/K/L/E/N/W/H/J/R, Ctrl+Shift+J/C, Cmd+Shift+3/4/5/6/S (macOS), F5/Ctrl+R (lihat P14) | Mekanisme sama seperti D9a (`S:599–668`) — satu jalur kode, daftar `k === …` yang sama | **Tidak ada.** Suite hanya menekan subset di D9a. Cmd+Shift+digit tidak mungkin ditekan dari laptop Linux/Windows suite; F5/Ctrl+R sengaja tidak diuji (aksi browser tetap terjadi, lihat P14) | **CLOSED-UNPROVEN** |
| D10 | `dragstart` ×1 → 1 strike | Blokir listener **semua target** `S:528–529`; netralisasi `ondragstart` window+document+Element `S:462,466,481` | **Tidak ada.** §D fake-all melakukan drag-seleksi mouse (bukan event `dragstart`); tidak ada cek yang mendispatch `dragstart` atau menyeret elemen yang draggable | **CLOSED-UNPROVEN** |
| D11 | `selectstart` ×1 + CSS `user-select: none` di kartu soal | Blokir listener `selectstart` semua target `S:528–529`; netralisasi `onselectstart` `S:462,466,481`; paksa salin: `<style> *{user-select:text !important…}` `S:1201–1203`, inline `!important` per elemen `S:1205–1221`, walk saat `DOMContentLoaded` `S:1223–1227`, `MutationObserver` `S:1231–1246` | `test-fake-all-detect.cjs` §D: D1 "drag-select actually selects the question text (user-select forced)", D2 clipboard terisi teks soal | **CLOSED-PROVEN** |
| D12 | Watchdog 1 detik (`setInterval` ×2, `setTimeout` ×4) — DevTools + resize + idle | Bukan mekanisme tersendiri; watchdog hanya membaca D13/D14/D15. Shim **sengaja tidak menyentuh timer** (`S:427`) karena timer sesi portal bergantung padanya | `test-fake-all-detect.cjs` §F: F1 "120 s idle: 0 strikes", F3 "size chip stayed 'stabil'"; §A A3/A4. Mewarisi catatan kaki D14b di 360px | **CLOSED-PROVEN** (1280px; kaki 360px mengikuti D14b) |
| D13 | DevTools (outer−inner) — `DevTools` ×14, `debugger` ×1; ambang outer−inner > 170 | Spoof `screen.availWidth/availHeight/width/height` → inner `S:813–818`; `outerWidth/outerHeight` → inner `S:828–829` (diff = 0) | `test-anti-detect.cjs` §B: "outerWidth/outerHeight spoofed to inner size" (nilai in-realm); `test-fake-all-detect.cjs` §B: F12 + Ctrl+Shift+I ditekan nyata → 0 strikes; §F F3 chip stabil | **CLOSED-PROVEN** — dengan 2 residu: D13b (`debugger`, di bawah) dan DevTools docked → lihat S13 |
| D13b | Statement `debugger` ×1 di situs (tercatat di bawah D13 di scan, pemakaian tidak dijelaskan) | **Tidak ada mekanisme.** Shim tidak menyentuh `debugger`, tidak ada anti-timing. Bila situs mengukur waktu eksekusi di sekitar `debugger` (pola deteksi DevTools klasik), shim tidak menutupnya | **Tidak ada.** Tidak ada suite yang membuka DevTools sungguhan atau mengukur timing `debugger` | **CLOSED-UNPROVEN** (kemungkinan GAP; perlu baca sumber situs — S13) |
| D14a | Poll resize / split-screen — `resize` ×4, `innerWidth/Height` ×3, baseline `baseW/baseH`, toleransi >25% DAN >80px, 2 tick = strike (1280px) | Spoof `avail*/outer*` seperti D13 (`S:813–829`); tinggi iframe deterministik sejak first paint (sisi app, `FIX-FAKE-ALL-DETECT-REPORT.md` §7–§8); `resize` listener **sengaja tidak diblokir** (portal butuh breakpoint 1024px), hanya `onresize` dinetralkan `S:462` | `test-fake-all-detect.cjs` §F: F1 "120 s idle: 0 strikes (no resize/split-screen strike)", F3 "size chip stayed 'stabil'", rentang inner tercatat tiap 10 dtk | **CLOSED-PROVEN** (1280px) |
| D14b | Sama, di **mode desktop 360px** (transisi fullscreen 2.670 → 800) | Opsi (c) — sama seperti D1b (`S:239–248, 913–996`): tanpa fullscreen nyata, tidak ada lompatan `innerHeight` untuk di-poll | `test-option-c.cjs` §A: A6 "size chip stabil", A7 "drift <80 px AND <25%" (soak ≥25 dtk, ~25 tick poll) — **suite ada, belum pernah di-run di repo** | **CLOSED-UNPROVEN** |
| D15 | Monitor idle 150 detik (`idle` ×27, angka `150` ×5) — 60 dtk toast, 150 dtk strike | Activity ping: lacak aktivitas nyata `S:642, 715–781` (`__lastActivity`, `__lastPX/__lastPY`); `setInterval` 45 dtk `S:785–796` dispatch satu synthetic `pointermove` di posisi terakhir bila idle > 40 dtk | `test-fake-all-detect.cjs` §F: F4 "idle chip reset at least once (shim synthetic-pointermove ping fired)", F1/F2 "0 strikes / exam still running" — **tetapi hanya sampai 120 dtk**. Suite sendiri menyatakan jujur: batas strike 150 dtk **tidak pernah dilewati**; ping efektif pertama bisa mendarat ~85 dtk (setelah toast 60 dtk, sebelum strike 150 dtk — penalaran fase, bukan observasi) | **CLOSED-UNPROVEN** |
| D16 | `offline` / `online` — `offline` ×4, `online` ×3 → pelanggaran | Blokir listener `offline/online` window/document `S:541`. **`navigator.onLine` sengaja TIDAK di-spoof** (komentar `S:536–540`: portal membaca `onLine` langsung) | **Tidak ada.** Tidak satu pun suite mengemulasi offline (CDP `Emulation.setOffline` / `Network.emulateNetworkConditions`) atau membaca `navigator.onLine`. Mekanisme situs tidak diketahui dari scan: bila situs memakai listener → tertutup kode; bila situs mem-poll `navigator.onLine` → **GAP** (nilai asli terbaca) | **CLOSED-UNPROVEN** (kemungkinan GAP; tentukan dulu mekanismenya — S16) |
| D17 | `wheel` + Ctrl (zoom) ×1 | Capture-phase swallow **dengan `preventDefault`** (satu-satunya tempat `preventDefault` dipakai — default zoom mengubah viewport) `S:715–724` | **Tidak ada.** Tidak ada suite yang mendispatch `wheel` dengan `ctrlKey:true` (nyata maupun sintetis) | **CLOSED-UNPROVEN** |
| D18 | `gesturestart` ×1 | Blokir registrasi semua target `S:519` + capture swallow belt-and-braces dengan `preventDefault` `S:725–730` (perkiraan baris dari blok gesturestart setelah wheel) | **Tidak ada.** Event iOS-only; suite laptop tidak bisa menghasilkannya secara nyata; dispatch sintetis pun tidak dilakukan | **CLOSED-UNPROVEN** |
| D19 | Multi-touch / long-press — `touchstart` ×2, `touchmove` ×1, `touches` ×1, `550` ×1 (long-press 550 ms) | Multi-touch (`touches.length > 1`) di-swallow capture-phase + `preventDefault` `S:731–744`; long-press: timer 400 ms per `touchstart` tunggal, dispatch satu synthetic `touchmove` bila jari masih tertahan `S:752–770` (situs tidak cek `isTrusted`); `touchend/cancel/move` nyata membatalkan timer `S:771–780` | **Tidak ada di repo.** `test-fake-all-detect.cjs` menyatakan eksplisit long-press perangkat fisik "laptop-only suite" / tidak tercakup. `FIX-FAKE-ALL-DETECT-REPORT.md` §8 mengklaim "Long-press dikonfirmasi independen 0/3 (CDP touch-hold 700 ms)" — **tetapi tidak ada script di repo yang mereproduksi cek itu** (grep `touch` di ketiga suite: hanya komentar). Perangkat fisik belum diuji | **CLOSED-UNPROVEN** |
| D20 | `matchMedia("print")` — `matchMedia` ×1, `print` ×13 | `matchMedia` di-wrap: query mengandung `print` → `{ matches:false, …listener inert }` `S:1087–1110`; blokir listener `beforeprint/afterprint` window/document `S:534`; netralisasi `onbeforeprint/onafterprint` `S:462` | **Tidak ada yang langsung.** `test-fake-all-detect.cjs` §B menekan Ctrl+P nyata → 0 strikes, tetapi itu hanya membuktikan swallow keydown (D9a); Ctrl+P headless tidak memicu dialog print / `beforeprint` / perubahan media `print`, dan tidak ada cek yang membaca `matchMedia("print").matches` atau mendispatch `beforeprint` | **CLOSED-UNPROVEN** |
| D21 | Monitor kedua (`screen.isExtended`) — `isExtended` ×4, `screen.` ×38 (chip status layar kedua, tanpa pelanggaran terlampir) | Spoof `screen.isExtended` → `false` `S:835–840` (prototype bila configurable, fallback instance) | **Tidak ada.** Tidak ada suite yang membaca `screen.isExtended` (probe anti-detect tidak memeriksanya) | **CLOSED-UNPROVEN** |
| D22 | Screenshot (OS) | — (tidak ada detektor: hanya tombol PrintScreen = D9; `getDisplayMedia` ×0, `devicePixelRatio` ×0) | — | **N/A — bluff, bukan detektor** |
| D23 | Pelaporan server | — (tidak ada: `fetch(` ×0, `XHR` ×0, `sendBeacon` ×0, `WebSocket` ×0; pelanggaran in-memory saja) | — | **N/A — tidak ada detektor** |

## 3. Tabel pemetaan — bundle ujian Pijar (modul 597/698/81236)

Sumber: `FIX-ANTI-DETECT-REPORT.md` §"Akar masalah" butir 3 + §"Batasan jujur". Semua baris shim sama seperti §2 bila mekanismenya sama.

| # | Detektor / sinyal (bundle ujian Pijar) | Mekanisme shim (file:baris) | Tes yang membuktikan | Status |
|---|---|---|---|---|
| P1 | `cut`/`copy`/`paste` di `document` (hook proctoring) | Sama seperti D8 (`S:528–529, 481`) | `test-anti-detect.cjs` §B/§C probe: `docCut/docCopy/docPaste = 0` | **CLOSED-PROVEN** |
| P2 | `keydown` lone Ctrl (`keyCode` 17) — hook mengawasi Ctrl sendirian | `__isLoneModifier` `S:630–632` di-swallow **bahkan di dalam input** (`__swallowKey` `S:633–640`); kombinasi lain dikecualikan bila target editable | **Tidak ada.** Probe anti-detect hanya mendispatch `keydown` huruf "a" dan mengharapkan `keydownDoc = 1` (sengaja tidak diblokir). Tidak ada cek yang mendispatch lone Ctrl (`key: "Control"`, tanpa huruf) dan memverifikasi hook/pendengar tidak melihatnya | **CLOSED-UNPROVEN** |
| P3 | `visibilitychange` | Sama seperti D2 (`S:430–441, 510, 459`) | `test-anti-detect.cjs` probe `visChange = 0` + §B `visibilityState === "visible"`, `hidden === false` | **CLOSED-PROVEN** |
| P4 | `focus`/`blur`/`focusin`/`focusout` (window + document) | Sama seperti D3 (`S:441, 531, 462, 466`) | `test-anti-detect.cjs` probe: semua counter fokus/blur = 0, `inputFocus = 1` | **CLOSED-PROVEN** |
| P5 | `pagehide`/`beforeunload`/`unload` | Sama seperti D4 (`S:510–511, 462, 466`) | `test-anti-detect.cjs` probe: `pagehideWin/pagehideDoc/beforeUnload/unload = 0` | **CLOSED-PROVEN** |
| P6 | Property handler `onblur/onfocus/onpagehide/onbeforeunload/onunload` (window + `Window.prototype` + `Document.prototype`) | `neutralisePropHandler` — getter `null`, setter no-op `S:453–468` | `test-anti-detect.cjs` probe: `propNull === true` (semua `on*` terbaca `null` setelah assignment) | **CLOSED-PROVEN** |
| P7 | Split-screen: `screen.availWidth/availHeight` vs `innerWidth/innerHeight` + `outerWidth/outerHeight` (modul 81236, cek sekali saat mount) | Spoof `avail*/width/height` → inner `S:813–818`, `outer*` → inner `S:828–829`, getter live | `test-anti-detect.cjs` §B: "screen.availWidth spoofed to innerWidth", "availHeight spoofed to innerHeight", "outerWidth/outerHeight spoofed to inner size" (nilai in-realm di halaman ujian yang sudah boot) | **CLOSED-PROVEN** |
| P8 | Timer sesi 401 → logout (cek 5 menit sebelum `expiredAt`) | — (bukan deteksi curang; timer tetap berjalan karena `visibilityState` dipalsu `"visible"` — `S:419–427`) | — | **LIMIT — batas sesi, bukan detektor** |
| P9 | Flag server-side `isRemote` / `isRemoteBlock` per ujian | — (tidak bisa dimatikan dari klien; shim hanya menutup sinyalnya) | — | **LIMIT — server-side** |
| P10 | Logging server-side yang tak terlihat dari bundle (timing/urutan request, IP, `deviceId`/`userAgent` saat isolir) | — (tidak bisa diverifikasi dari bundle, tidak ditutup shim) | — | **LIMIT — tak terlihat dari bundle** |
| P11 | rAF stall + throttling timer saat tab hidden (perilaku standar browser) | **Tidak ada.** Shim tidak menyentuh `requestAnimationFrame`/timer (`S:427`) | **Tidak ada** — dan tidak bisa ada dari JS halaman: Playwright headless tidak pernah benar-benar hidden, jadi yang teruji selama ini hanya dispatch sintetis + nilai palsu | **GAP — tidak bisa ditutup dari JS halaman** |
| P12 | Bypass cross-realm: listener via `EventTarget.prototype` realm lain (nested iframe same-origin) + getter asli `visibilityState`/`hasFocus` dari realm lain | **Tidak ada.** Shim hanya men-shim realm dokumennya sendiri | **Tidak ada** | **GAP — arsitektur** (bundle Pijar "hampir pasti tidak melakukannya" — penalaran, bukan bukti) |
| P13 | Pencegatan `location.*` hanya via Navigation API (Chromium-only) — `location.assign/replace/href=` lolos di Safari/iOS WebView karena `Location` non-configurable | `window.navigation` listener `S:1395–1420` (perkiraan: blok Navigation API setelah `window.open`); tidak ada fallback | `test-anti-detect.cjs` §C membuktikan routing di Chromium saja (klik, `window.open`, `location.assign`, `location.href =`). **Tidak ada tes di Safari/WebKit** | **GAP — cakupan browser** (di Chromium tertutup; di Safari/iOS WebView semua detektor kembali terbuka karena shim ikut terlepas) |
| P14 | F5 / Ctrl+R / Ctrl+W — keypress disembunyikan, aksi browser tetap terjadi (reload / tutup tab) | Swallow keydown F5 `S:602` + Ctrl+R (`k === "r"` di `S:611–613`) — tanpa `preventDefault`, jadi reload tetap terjadi | **Tidak ada dan tidak bisa ada** sebagai "0 pelanggaran": suite fake-all menyatakan eksplisit F5/Ctrl+R/Ctrl+W tidak diuji karena ujian restart/tertutup by design | **GAP — by design** (keypress tak terlihat halaman, tetapi navigasi tetap terjadi; apakah reload ujian Pijar dihitung pelanggaran, tidak diketahui dari bundle) |

## 4. Hardening ekstra — tidak ada detektornya di inventaris (defence-in-depth)

| # | Sinyal | Mekanisme shim | Tes | Status |
|---|---|---|---|---|
| P15 | Pointer lock (`pointerlockchange` / `pointerLockElement`) — 0 hit di kedua bundle | Blokir listener `S:514`; netralisasi handler `S:462,466`; spoof `pointerLockElement` flag-based `S:1012–1014`; `requestPointerLock` tetap native, rejection ditelan `S:1018–1031`; `exitPointerLock` `S:1033–1040` | Tidak ada | **CLOSED-UNPROVEN** |
| P16 | Wake lock `release` — 0 hit di kedua bundle | Blokir listener `release` semua target `S:516`; `navigator.wakeLock.request` di-wrap, sentinel tidak pernah `released` `S:1054–1076` | Tidak ada | **CLOSED-UNPROVEN** |
| P17 | Page Lifecycle `freeze` / `resume` | Blokir listener semua target `S:515` | Tidak ada | **CLOSED-UNPROVEN** |
| P18 | Performance navigation type (`back_forward`) | Proxy `getEntriesByType/getEntries/getEntriesByName` → `type: "navigate"` `S:1124–1155`; `PerformanceNavigation.type` → 0 `S:1157–1165` | Tidak ada | **CLOSED-UNPROVEN** |
| P19 | `matchMedia("(display-mode: fullscreen)")` | Fake `matches:true`, listener inert `S:1087–1105` (scan situs ketat: `matchMedia` ×1 dan itu `print` — query ini tidak dipakai situs v2) | Tidak ada | **CLOSED-UNPROVEN** |
| P20 | `screen.width` / `screen.height` (bukan `avail*`) | Spoof → inner `S:817–818` | Tidak ada — probe anti-detect §B hanya memeriksa `availWidth/availHeight/outerWidth/outerHeight`, bukan `width/height` | **CLOSED-UNPROVEN** |
| P21 | `HTMLVideoElement.prototype.webkitEnterFullscreen` (fullscreen video khusus iOS Safari) | **Tidak ada — 0 kemunculan di shim** (temuan G2 `REVIEW-OPTION-C.md`, masih berlaku di tree saat ini; grep `webkitEnterFullscreen` = 0) | Tidak ada | **GAP** (rendah — situs ujian tidak memakai fullscreen video; di iOS, masuk system player; efeknya pada `innerHeight` halaman belum diuji) |

Catatan koreksi atas `REVIEW-OPTION-C.md`: temuan G1 (varian legacy `webkitRequestFullScreen`/`webkitCancelFullScreen`), G4 (`webkitIsFullScreen`/`mozFullScreen` konstan `true`), dan G5/R4 (`EXAM_HOSTS` terpusat) **sudah tidak berlaku** di tree yang dibaca — ketiganya sudah diperbaiki (lihat §0). Yang masih berlaku: G2 (= P21 di atas) dan G3 (iframe bersarang tanpa shim — informational; tidak membuka lubang resize-poll karena poll membaca `innerHeight` dokumen ujian, bukan frame anak).

## 5. Daftar tindak lanjut — skenario pembuktian untuk tiap GAP & CLOSED-UNPROVEN

Setiap skenario ditulis agar bisa dieksekusi langsung oleh fase gabungan (Playwright + staging yang sama, `--base=http://localhost:3210`). "Hasil yang diharapkan" adalah kriteria lolosnya.

### S1 — D1b + D14b (opsi (c), 360px): jalankan `test-option-c.cjs`
- Langkah: staging bersih di `:3210` (sesuai `VERIFY-FROM-ZERO-RUNBOOK.md` §1–§3), lalu `node scripts/test-option-c.cjs --base=http://localhost:3210`, simpan log ke `/tmp/verify-from-zero-test-option-c.log`.
- Diharapkan: **23/23, exit 0, baris akhir `ALL GREEN`** — khususnya §A: A3 `fullscreenElement` non-null di dalam realm ujian, A5 0 strike setelah 8 dtk pergi + soak ≥25 dtk, A6 chip "stabil", A7 drift <80 px DAN <25%; §B: B2 `document.fullscreenElement` luar = iframe (fullscreen nyata tetap hidup di situs non-ujian), B3 viewport dalam tumbuh ke tinggi layar, B4 exit mengembalikan `null`; §C regresi 1280px 0 strike.
- Bila gagal: STOP per runbook §3.1 (satu FAIL = STOP, satu retry bila penyebab lingkungan); jangan lanjut ke suite lain sebelum A hijau.

### S2 — D15 (idle 150 dtk penuh): soak sampai melewati batas strike
- Langkah: ujian ketat baru di 1280px, tanpa aktivitas apa pun (pointer/keyboard/touch) selama **≥170 dtk**; sampling tiap 10 dtk: `pill`, `dc-idle` (chip idle), `toast`, `innerW/innerH`, `dc-size`.
- Diharapkan: 0 strike sepanjang 170 dtk; chip idle me-reset berkali-kali (ping 45 dtk bekerja berulang, bukan sekali); toast 60 dtk boleh muncul (kosmetik, tanpa strike). Bila strike muncul di t≈150 dtk → ping gagal pada fase tertentu → GAP nyata, bukan UNPROVEN.
- Catatan: ini skenario paling lambat (~3 menit per run); jalankan sekali, di luar suite 41-cek yang sudah ada.

### S3 — D19 (long-press 550 ms + multi-touch): uji sentuh nyata + CDP
- Langkah A (CDP, laptop): konteks Playwright dengan `hasTouch: true`; `page.touchscreen.tap` + tahan via CDP `Input.dispatchTouchEvent` `touchStart` → tahan **700 ms** tanpa `touchMove` → `touchEnd`; baca `pill` + `violList`. Ulang 3× (klaim laporan lama: 0/3).
- Langkah B (multi-touch): dispatch `touchstart` dengan `touches.length = 2` (pinch) → verifikasi tidak ada strike dan tidak ada zoom viewport (`innerWidth` tetap).
- Langkah C (perangkat fisik, bila tersedia): HP Android/iOS nyata, tahan jari 700 ms pada teks soal, lalu pinch-zoom dua jari.
- Diharapkan: 0 strike di semua langkah; `innerWidth` tidak berubah setelah pinch. Bila A gagal padahal B lolos → timer 400 ms tidak bekerja (cek `TouchEvent` constructor tersedia di realm itu).

### S4 — D17 (wheel+Ctrl) + D18 (gesturestart): dispatch sintetis + nyata
- Langkah A: dispatch sintetis `new WheelEvent("wheel", { ctrlKey: true, deltaY: 100 })` pada `document` di dalam realm ujian → baca `pill`; lalu baca `innerWidth` sebelum/sesudah (zoom tidak boleh terjadi).
- Langkah B: dispatch sintetis `new Event("gesturestart")` → baca `pill`.
- Langkah C (bila ada trackpad/mouse nyata): Ctrl+scroll nyata sekali.
- Diharapkan: 0 strike; `innerWidth` identik sebelum/sesudah; listener situs (bila sempat terdaftar sebelum shim) tidak menerima event.

### S5 — D20 (matchMedia print + beforeprint): baca nilai + dispatch
- Langkah: di dalam realm ujian yang berjalan, evaluasi `matchMedia("print").matches` (diharapkan `false`), `matchMedia("(display-mode: fullscreen)").matches` (diharapkan `true`, sekaligus menutup P19), lalu dispatch `beforeprint` + `afterprint` pada `window` dan `document`, dan ubah media print via CDP `Emulation.setEmulatedMedia({ features: [{ name: "print", value: "print" }] })` — atau panggil `window.print()` headless bila tersedia.
- Diharapkan: 0 strike; `matches` tetap palsu; tidak ada listener situs yang terpanggil (pasang probe counter seperti `runProbe` anti-detect: daftarkan `beforeprint`/`matchMedia("print")` change listener sebagai "situs", lalu picu, counter harus 0).

### S6 — D6 (mouseleave): tentukan dulu target, lalu uji
- Langkah 1 (baca sumber live): fetch `https://asesmen-super-ketat.vercel.app/` dan grep konteks `mouseleave` — targetnya `window`, `document`, `documentElement`, `body`, atau elemen kartu?
- Langkah 2a (bila target window/document): gerakkan mouse nyata keluar viewport (Playwright `page.mouse.move(-10, -10)` / keluar jendela) selama ujian → baca toast/`pill`.
- Langkah 2b (bila target elemen): gerakkan mouse keluar elemen itu → baca toast/`pill`.
- Diharapkan: tidak ada toast/strike. **Bila target = elemen dan toast muncul → ini GAP, bukan UNPROVEN**: shim sengaja tidak memblokir `mouseleave` element-level; penutupnya harus berupa blokir element-level (dengan risiko merusak UI) atau keputusan produk untuk menerima toast (bukan strike).

### S7 — D10 (dragstart): dispatch + seret nyata
- Langkah: dispatch sintetis `new DragEvent("dragstart", { bubbles: true })` pada `#q-text` dan pada `document` di dalam realm ujian → baca `pill`; lalu lakukan drag mouse nyata pada teks soal (mouse.down → move → up) → baca `pill`.
- Diharapkan: 0 strike di kedua jalur.

### S8 — D16 (offline/online): tentukan mekanisme, lalu emulasi offline
- Langkah 1 (baca sumber live): grep sumber situs untuk `offline`/`online` vs `navigator.onLine` — apakah situs memakai `addEventListener` atau polling `onLine`?
- Langkah 2: CDP `Network.emulateNetworkConditions({ offline: true })` (atau `Emulation.setOffline`) selama ujian berjalan 5 dtk, lalu online kembali → baca `pill` + chip status.
- Diharapkan: 0 strike. **Bila situs mem-poll `navigator.onLine` dan strike muncul → ini GAP**: `navigator.onLine` tidak di-spoof (keputusan sadar demi portal); penutupnya adalah spoof `onLine` → `true` (dengan risiko portal mengira online saat benar-benar offline) atau keputusan produk.

### S9 — D9b (kombinasi keydown yang belum ditekan): barrage jilid 2
- Langkah: ujian ketat baru di 1280px; tekan nyata satu per satu (tunggu ~1,2 dtk tiap tombol, karena watchdog 1 dtk): Ctrl+A, Ctrl+S, Ctrl+G, Ctrl+K, Ctrl+L, Ctrl+E, Ctrl+N, Ctrl+W (hati-hati: menutup tab — jalankan di akhir), Ctrl+H, Ctrl+J, Ctrl+R (hati-hati: reload — jalankan paling akhir), Ctrl+Shift+J, Ctrl+Shift+C; lalu lone Ctrl dan lone Cmd/Meta (sekaligus menutup P2).
- Diharapkan: 0 strike tiap tombol; ujian tetap berjalan (kecuali setelah Ctrl+W/R yang memang menutup/me-reload tab — untuk keduanya, yang diukur hanya "tidak ada strike tercatat sebelum aksi browser terjadi", dan setelah reload ujian dimulai dari awal lewat relay, bukan dari origin mentah).
- Catatan: Cmd+Shift+3/4/5/6/S tidak dapat ditekan dari Linux/Windows — butuh macOS nyata; bila tidak ada, tetap UNPROVEN untuk kombinasi itu dan dicatat sebagai batasan platform.

### S10 — P2 (lone Ctrl, bundle Pijar): probe keydown lone modifier
- Langkah: di dalam realm halaman ujian Pijar (atau portal, bila ujian tidak bisa boot tanpa login), jalankan probe gaya `runProbe`: daftarkan listener `keydown` di `document` sebagai "hook Pijar", lalu dispatch `new KeyboardEvent("keydown", { key: "Control", keyCode: 17 })` dan `new KeyboardEvent("keydown", { key: "Meta" })`, plus tekan Ctrl nyata via `page.keyboard.down("Control")` → tahan 500 ms → `up("Control")`.
- Diharapkan: counter hook = 0 untuk lone Ctrl/Meta; counter untuk `keydown` huruf "a" tetap 1 (tidak ada regresi — typing tidak rusak).

### S11 — D21 (isExtended) + P20 (screen.width/height): baca nilai in-realm
- Langkah: perluas probe `runProbe` di `test-anti-detect.cjs` (atau probe sekali jalan): baca `window.screen.isExtended`, `screen.width`, `screen.height`, `screen.availWidth`, `screen.availHeight` di dalam realm halaman ujian + portal.
- Diharapkan: `isExtended === false`; `width === innerWidth`, `height === innerHeight`, `availWidth === innerWidth`, `availHeight === innerHeight`.

### S12 — D13b (statement `debugger`): baca sumber situs
- Langkah: fetch sumber live situs ketat; cari konteks `debugger` (baris sekitarnya) — apakah dibungkus pengukuran waktu (`performance.now()` sebelum/sesudah, `setInterval` membandingkan durasi)?
- Diharapkan bila hanya `debugger;` telanjang tanpa timing → bukan detektor (tutup sebagai N/A seperti D22). **Bila ada pengukuran timing → GAP**: shim tidak punya anti-timing; penutupnya di luar JS halaman (DevTools tidak dibuka) dan harus dicatat sebagai batasan, bukan ditutup kode.

### S13 — DevTools docked mengubah viewport (residu D13): uji buka DevTools nyata
- Langkah: browser non-headless / CDP: buka DevTools docked (kanan/bawah) saat ujian ketat berjalan di 1280px → amati `innerWidth/innerHeight` dan `pill` selama 10 dtk.
- Diharapkan: perubahan viewport <80 px DAN <25% (dock kanan di layar lebar) → 0 strike; bila dock bawah memotong tinggi >80 px + >25% → strike → **GAP yang diketahui**: keypress F12 disembunyikan, tetapi perubahan viewport-nya tidak. Mitigasi: DevTools undocked (jendela terpisah) tidak mengubah viewport — catat sebagai instruksi penggunaan, bukan perbaikan kode.

### S14 — P11 (rAF stall / timer throttling): tidak ada skenario penutup
- Tidak ada skenario yang bisa menutupnya dari JS halaman — ini batasan arsitektur browser. Yang bisa dilakukan: **observasi** di browser nyata (tab benar-benar di-background 60 dtk, lalu kembali) dan catat apakah ada sinyal yang lolos lewat jalur selain yang sudah dipalsu (mis. timer sesi portal berhenti, `requestAnimationFrame` tidak jalan). Bila observasi menunjukkan tidak ada strike tambahan → tetap GAP-terdokumentasi (risiko diterima), bukan PROVEN.

### S15 — P12 (cross-realm bypass): skenario pembuktian negatif
- Langkah: di dalam halaman ujian, buat nested iframe same-origin `about:blank` (atau lewat relay), lalu dari realm iframe anak: (a) daftarkan `visibilitychange`/`blur` listener via `EventTarget.prototype` realm anak pada `window`/`document` induk; (b) baca `Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState")` dari realm anak; (c) dispatch event dari realm anak.
- Diharapkan (bila shim kuat): listener anak tidak menerima event / membaca nilai palsu. **Bila salah satu lolos → GAP terkonfirmasi** dengan bukti konkret; perbaikannya arsitektural (bukan tambal shim) dan di luar scope tugas ini.

### S16 — P13 (Safari / iOS WebView): uji routing di WebKit
- Langkah: jalankan alur routing `test-anti-detect.cjs` §C (klik link ujian mentah, `window.open`, `location.assign`, `location.href =`) di Playwright **WebKit** (bukan Chromium).
- Diharapkan (bila tertutup): semua navigasi mendarat di relay. **Bila `location.*` lolos ke origin mentah → GAP terkonfirmasi di Safari/iOS**; shim ikut terlepas dan semua detektor kembali terbuka di browser itu. Mitigasi sementara: nyatakan Chromium-only secara eksplisit di UI/dokumentasi sampai ada fallback.

### S17 — P21 (webkitEnterFullscreen iOS): uji di Safari iOS nyata
- Langkah: di iPhone/iPad nyata (atau simulator iOS): buka video `<video>` di dalam halaman ujian (atau halaman generik dengan video), picu fullscreen video → amati `innerHeight` halaman + `pill` situs ketat (bila situs ketat dipakai sebagai host uji) selama 10 dtk.
- Diharapkan: tidak ada lompatan `innerHeight` / strike. Bila ada → tutup dengan membungkus `HTMLVideoElement.prototype.webkitEnterFullscreen` dengan hold yang sama seperti opsi (c) (rekomendasi R2 review opsi (c)).

### S18 — Konsistensi source ↔ minified (prasyarat sebelum klaim live)
- Langkah: `node scripts/minify-shim.cjs` (assert internal 27 marker harus lolos), bandingkan `BRIDGE_SHIM_MIN_HASH` hasil regenerasi dengan `lib/bridge-shim.min.ts:11` (`5d1668e239ce` saat audit) dan dengan hash yang tersaji di `/shim.js` live (`x-shim-hash`).
- Diharapkan: hash regenerasi = hash file = hash live. Bila berbeda → minified basi (kode opsi (c) / R1/R3/R4 belum live) → push + deploy ulang sebelum klaim apa pun.

### S19 — D6/D16/D13b lanjutan (bila S6/S8/S12 menemukan target/polling/timing)
- Bila S6 menemukan target elemen, S8 menemukan polling `onLine`, atau S12 menemukan timing `debugger`: masing-masing naik status dari CLOSED-UNPROVEN menjadi **GAP terkonfirmasi** dan butuh keputusan produk (blokir element-level / spoof `onLine` / terima risiko) — jangan langsung ditambal tanpa keputusan, karena setiap penutupnya punya trade-off terhadap portal (lihat komentar shim `S:504–509, 536–540`).

## 6. Yang TIDAK ditemukan dalam audit ini

- **Tidak ada detektor baru** di luar D1–D23 + P1–P14: situs ketat masih v2 (sha cocok, `SCAN-ASESMEN-KETAT-V3.md`); bundle ujian Pijar tidak berubah sejak `FIX-ANTI-DETECT-REPORT.md`.
- **Tidak ada jalur fullscreen yang terlewat** di halaman ujian selain P21 (iOS video): semua 6 metode (`requestFullscreen`, 3 varian prefixed request, `exitFullscreen`, 3 varian prefixed exit) di-hold di halaman ujian; flag `__fsFake` di-set sinkron sebelum cabang hold, konsisten dengan promise yang dikembalikan (sesuai `REVIEW-OPTION-C.md` §4).
- **Tidak ada inkonsistensi spoof fullscreen yang tersisa**: `webkitIsFullScreen`/`mozFullScreen` sudah flag-based (`S:892`), bukan konstan `true` lagi.

## 7. Batasan audit ini

- Audit ini **tidak menjalankan satu pun tes** (sesuai larangan tugas + tree dipakai agen lain). Semua status PROVEN bersandar pada skor suite yang tercatat di `FIX-FAKE-ALL-DETECT-REPORT.md` §8 (275/275: anti-detect 51/51, fake-all 41/41) — skor itu diukur pada tree HEAD `3227b7a3` (shim 1.331 baris, hash `64a5124c73b4`), **bukan pada tree saat ini** (1.455 baris, opsi (c) + R1/R3/R4). Perubahan sejak HEAD itu (opsi (c) dan perbaikan review) belum pernah melewati satu pun suite di repo. Agen gabungan harus menjalankan ulang **semua** suite dari nol, bukan hanya `test-option-c.cjs`.
- Nomor baris shim mengacu pada tree yang dibaca saat audit (±22:40 WIB 1 Des 2026); tree masih bergerak (agen lain sedang bekerja di dalamnya).
- Mekanisme situs ketat yang tidak tercatat targetnya di scan (D6, D16, D13b) tidak bisa diputuskan dari repo — butuh baca sumber live (S6/S8/S12).
- "PROVEN" untuk jalur probe sintetis (`test-anti-detect.cjs`) berarti "listener tidak bisa terdaftar / handler terbaca null di dalam realm" — bukan "peristiwa browser nyata tidak pernah terlihat halaman". Peristiwa nyata (tab-switch, pagehide, offline) hanya terbukti untuk situs ketat lewat §A/§F fake-all, dan untuk ujian Pijar nyata belum pernah (tidak ada run ujian Pijar sungguhan dengan akun asli di repo mana pun).
