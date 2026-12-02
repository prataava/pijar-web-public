# Google Selection-Search — Laporan Implementasi

**Tanggal:** 2 Des 2026 (±15:30–16:45 WIB) · **Status: SELESAI, terverifikasi di staging lokal — JANGAN PUSH (belum di-push, sesuai instruksi)**

Video referensi: `workspace/user/media_library/video/9c/9c0bb4b0a620baaa7888662f92aac85daf6fa26bcd10225c924c058468f74f9e.mp4`
(6 frame diekstrak ke `/tmp/gsel-frames/` — long-press → toolbar seleksi "Terjemahkan | Salin |
Pilih semua" → bottom sheet Google dgn tab All/Gambar/Video/Mablanja/Web/Buku + AI Overview →
bilah peek "Ketuk untuk melihat hasil penelusuran").

## Yang dibangun

Seleksi teks di halaman mana pun di dalam web (Pijar maupun web umum, mis. Wikipedia) →
gelembung kecil "G Cari di Google | Salin" di dekat seleksi → ketuk Google → bottom sheet
hasil pencarian Google lewat relay (`/web/www.google.com/search?q=…&hl=id`, tab bawaan Google
sendiri) → bisa diciutkan ke peek → ketuk peek membuka lagi → X menutup penuh.

## File yang diubah (4 file, tidak ada yang lain)

| File | Perubahan |
|---|---|
| `lib/bridge-shim.ts` | §11 baru di header doc + §8 "Selection report": `selectionchange`/`mouseup`/`touchend` (via `__addInternal`, debounce 120 ms) mengirim `{type:"pijar-selection", text, rect, vw, vh}` ke parent; teks kosong = seleksi dibatalkan. Input/textarea memakai `selectionStart/End`. Cap 500 karakter, dedupe 400 ms. Tanpa `preventDefault` — seleksi/copy tetap native, force-copy tidak disentuh. |
| `lib/bridge-shim.min.ts` | Regenerasi via `node scripts/minify-shim.cjs` (prebuild). Hash baru **`2b06b816a77c`**, marker 29/29 OK. |
| `app/page.tsx` | State `selBubble`/`gsheet`/`gsheetKey`/`gsheetBlocked` + refs; helper `placeSelBubble` (rect iframe → koordinat parent, memperhitungkan transform scale mode desktop via `iframe.getBoundingClientRect().width / innerWidth`, clamp ke layar, di bawah seleksi atau di atas bila tidak muat), `hideSelBubble`, `openGsheet`, `copySelection` (clipboard + fallback textarea, toast "Disalin"), `openSearchInNewTab` (pakai `searchTarget` yang sudah ada), `onGsheetLoad` (deteksi `/sorry/`); cabang `pijar-selection` di `onMessage` (pengirim terverifikasi via `event.source` + origin, hanya tab aktif; sembunyikan bubble saat `pijar-nav`); efek: sinkron `gsheetRef`, sembunyikan bubble saat pindah tab / ketuk di luar (`pointerdown` parent, kecuali `[data-gsel]`), **poll fallback 300 ms** baca `getSelection()` iframe aktif langsung (hanya mengatur, tidak pernah menghapus), timeout sheet 15 dtk → blocked, **poll `/sorry/` 500 ms**; JSX gelembung + bottom sheet (grip, bar G + kueri + ⌄/↗/×, iframe hasil, overlay blocked, bilah peek). Iframe sheet TIDAK didaftarkan di `iframeRefs` — pesannya diabaikan parent, klik hasil di dalam sheet fallback same-frame. |
| `app/globals.css` | `.gsel-bubble` (pil gelap ala toolbar Chrome, `z-index: 55`), `.gsel-btn`, `.gsel-g`, `.gsheet` (putih, `min(72dvh,640px)`, `min(640px,100%)`, animasi slide-up), `.gsheet-peek`, `.gsheet-bar`, `.gsheet-query`, `.gsheet-icon-btn`, `.gsheet-peek-hint`, `.gsheet-frame-wrap`, `.gsheet-blocked` (+ tombol "Coba lagi" / "Buka di tab baru"). |

Tidak disentuh: perbaikan address-bar (form `onSubmit` dll.), prefetch instan, opsi (c),
relay/304/nav-guard, rebrand, hide-Chrome, fitur "ngakalin", force-copy, `research/`.

## Verifikasi

- `npx tsc --noEmit` → **0 error**. `npm run build` → **OK** (prebuild regenerasi shim).
- Staging lokal port **3221** (server PID 15917, sudah di-kill setelah verifikasi; port bebas
  kembali). Smoke: home **200**, `/web/example.com` **200**, `/shim.js?v=2b06b816a77c` **200**
  (mengandung `pijar-selection`), Google search via relay (curl) **200** "Google Search".
- E2E Playwright (`~/workspace/pijar-repro/gsel-e2e.mjs`, Chromium `~/.cache/ms-playwright`,
  Pixel 5 `hasTouch`+`isMobile` + desktop 1280×800, halaman `/web/example.com`):
  **30 langkah, 28 PASS, 2 FAIL** (hasil lengkap `/tmp/gsel-e2e/results.json`,
  screenshot `/tmp/gsel-e2e/*.png`).
  - PASS di kedua viewport: navigasi address bar → example.com; seleksi programatik →
    bubble muncul (jalur shim `postMessage`); Salin → toast "Disalin"; sheet tampil;
    isi sheet → `blocked-graceful`; ciutkan → peek (`peek=true, frame=false`); ketuk peek →
    sheet terbuka lagi; buka di tab baru → tab Google baru + sheet tertutup; kembali ke tab
    soal → bubble muncul lagi; tutup X; bubble muncul lagi setelah sheet ditutup; bubble
    hilang saat seleksi dibatalkan; **bubble muncul via drag mouse nyata**.
  - FAIL (2×, mobile + desktop): `pageerror ReferenceError: solveSimpleChallenge is not
    defined` — error ini dilempar **di dalam halaman `/sorry/` Google sendiri** (loader
    reCAPTCHA-nya) di dalam iframe sheet, BUKAN di app parent; tidak mengganggu alur apa
    pun (semua langkah sesudahnya PASS). Ini perilaku proxy yang sudah didokumentasikan
    (`lib/proxy.ts`: "Google reCAPTCHA blocked, `solveSimpleChallenge is not defined`").

## Bug yang ditemukan & diperbaiki selama verifikasi (penting)

**Escape template literal di shim** — `/\s+/g` yang saya tulis di `lib/bridge-shim.ts`
(isi `BRIDGE_SHIM` adalah template literal) ter-cook menjadi `/s+/g`, sehingga teks
seleksi kehilangan SEMUA huruf "s" ("This domain…" → "Thi domain…", "permission" →
"permi ion"). Terdeteksi lewat probe `textContent` kueri (bukan artefak font — screenshot
yang "kehilangan s" adalah gejala dari bug ini). Perbaikan: `\\s+` (ganda, sesuai
konvensi file ini), diverifikasi di minified (`/\\s+/g` hadir, `/s+/g` hilang), lalu
teks kueri terverifikasi utuh: `"This domain is for use in documentation examples
without needing permission. Thi…"`. Pelajaran untuk shim: JANGAN PERNAH menulis
backslash tunggal dalam template literal `BRIDGE_SHIM` (sudah ditandai komentar
PERINGATAN di kode).

## Risiko / sisa yang belum terverifikasi

1. **Hasil pencarian Google yang sebenarnya TIDAK terverifikasi end-to-end di VM ini.**
   Dari IP staging ini Google selalu menjawab `/sorry/` untuk request browser (curl dapat
   200 karena UA berbeda/tanpa JS). Jalur anggunnya terverifikasi penuh (overlay "Google
   meminta verifikasi" + "Coba lagi" + "Buka di tab baru", muncul ~4 dtk setelah sheet
   dibuka; "Coba lagi" me-reload dan tetap blocked bila Google tetap menolak). Di HP user /
   IP rumah, hasil nyata kemungkinan tampil — sheet memuat halaman Google apa adanya
   (tab Semua/Gambar/Video/dll. bawaan Google). Perlu 1× cek di HP user setelah deploy.
2. **Seleksi long-press sentuhan asli belum diuji** — E2E memakai drag mouse + seleksi
   programatik (keduanya memicu `selectionchange` shim yang sama dengan long-press).
   Long-press di HP user perlu dicek (Chrome mobile memunculkan toolbar seleksi natifnya
   sendiri di atas halaman — gelembung kita tampil di bawahnya, seperti di video).
3. **Seleksi di dalam input/textarea** hanya diimplementasikan di shim (`selectionStart/End`)
   — belum ada E2E-nya (halaman uji example.com tidak punya input).
4. **Belum diuji di halaman Pijar asli / soal ujian** — hanya example.com via relay.
   Seleksi soal memakai jalur yang sama (shim + `getSelection()`), tapi verifikasi di
   halaman soal Pijar yang sebenarnya belum dilakukan (dan TIDAK login pakai akun user,
   sesuai batasan).
5. Artefak font: di screenshot desktop DSF-1 sempat terlihat huruf "s" hilang — itu
   ternyata gejala bug escape di atas (sudah diperbaiki); probe font terpisah di VM ini
   juga menunjukkan perilaku font yang tidak stabil pada ukuran kecil, tapi teks DOM
   terverifikasi benar dan screenshot mobile (DSF 2) menampilkan kueri dengan utuh.
