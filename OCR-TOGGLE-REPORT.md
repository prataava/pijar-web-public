# OCR-TOGGLE-REPORT — Tombol "Terjemah gambar (OCR)" (2 Des 2026, ~21:30 WIB)

Perbaikan temuan investigasi: item menu "Terjemah gambar (OCR)" tidak pernah
ada di kode — OCR hanya otomatis di dalam "Terjemah halaman". Pekerjaan ini
MENAMBAH kontrol OCR khusus + umpan balik jujur. JANGAN PUSH — push urusan parent.

## Perubahan

### `app/page.tsx`
- State per tab in-memory `trOcr: Record<tabId, {enabled, suppressed}>` +
  `trOcrRef` + `setTrOcrEntry` + `trOcrPendingRef` (pola cermin `trPage`,
  TIDAK masuk PersistedState).
- Item menu ⋮ baru "Terjemah gambar (OCR)" tepat setelah "Terjemah halaman",
  `data-testid="translate-ocr-toggle"`, centang ✓ saat efektif menyala.
  Efektif menyala = `!suppressed && (trOcr.enabled || trPage.enabled)`.
- `toggleOcrTranslate()`: ON = `collect-ocr` ke shim (OCR saja, tanpa
  collect teks); OFF = `clear-ocr` (hapus overlay OCR SAJA, teks halaman
  tidak di-restore; `suppressed=true` supaya recollect "Terjemah halaman"
  tidak menghidupkan lagi overlay).
- `requestOcrCollect(tabId, frame, {quiet})`: timeout 45 dtk → toast
  "OCR gagal dimuat — coba lagi" + tombol bisa dicoba ulang.
- Handler pesan baru: `pijar-translate-ocr-done` (0 gambar → "Tidak ada
  gambar di halaman ini"; 0 baris → "Tidak ada teks terdeteksi di gambar";
  >0 baris → toast sukses dari `runOcrTranslate`) dan
  `pijar-translate-ocr-error` (worker gagal → "OCR gagal dimuat — coba lagi").
  Keduanya hanya untuk collect-ocr manual yang ditunggu (cocok requestId);
  jalur "Terjemah halaman" tetap diam seperti semula.
- `runOcrTranslate`: DUA gate lama yang hanya cek `trPage.enabled` (sebelum
  fetch + sesudah fetch) diganti kondisi tiga arah (manual pending / manual
  on / halaman on tanpa supresi). Gate kedua sesudah fetch sempat terlewat —
  ketahuan saat E2E pertama (done lines=2 tapi overlay 0), lalu diperbaiki.
- `togglePageTranslate`: OFF + OCR manual menyala → re-kick OCR diam-diam
  (restore ikut menghapus overlay); ON/OFF mereset `suppressed`.
- `onLoad` iframe: OCR manual menyala → re-kick diam-diam + bersihkan
  `trOcrDoneRef` tab itu (dedupe tidak membuang hasil cache shim).
- Kontrak parent↔shim di komentar diperbarui (aksi + pesan baru).

### `lib/bridge-shim.ts` (§12b)
- Aksi baru: `collect-ocr` (panggil `__trOcrKickoff(requestId, manual=true)`)
  dan `clear-ocr` (`__trOcrClearOverlays()` + teruskan ke iframe bersarang).
- `__trOcrKickoff(requestId, manual)`: manual mereset latch `__trOcrFailed`
  (bukan permanen lagi untuk pemicu tombol); 0 gambar → `ocr-done`
  langsung; hitung job per requestId (`__trOcrJobs`).
- Pesan baru ke parent: `pijar-translate-ocr-done` {requestId, images, lines}
  (dikirim sesudah semua gambar terposting, termasuk 0 baris) dan
  `pijar-translate-ocr-error` {requestId, reason:"load-failed"} (worker gagal).
- `__trOcrRun`: jalan saat worker sibuk DIANTREKAN (`__trOcrQueue`, dikuras
  saat selesai) bukan dibuang; gambar gagal di-OCR tetap diposting 0 baris
  supaya hitung job selesai; error worker mem-posting error + menguras antrean.
- `__trForward`: teruskan juga `ocr-error` / `ocr-done` dari iframe bersarang.

### `scripts/minify-shim.cjs`
- MARKERS 36 → 40: `pijar-translate-ocr-error`, `pijar-translate-ocr-done`,
  `collect-ocr`, `clear-ocr`.

### `lib/bridge-shim.min.ts` (GENERATED)
- Regenerate via prebuild. Hash baru: **`ade78f4c7070`** (lama `f591e5bf5257`).

### `~/workspace/pijar-translate-test/e2e.cjs` (DI LUAR repo, tidak di-push)
- Kasus baru `g` (pakai `pages/f-image-text.html` yang sama dengan f) +
  helper `openMenu/closeMenu/ocrToggleState/clickOcrToggle/waitOcrOverlays`.
- Kasus g: item ada + belum centang → ON tanpa terjemah halaman → overlay 2
  berisi terjemahan stub + `ocr-done` lines=2 → OFF hapus overlay+wrapper,
  caption tetap Inggris → ON lagi dari cache tanpa ganda → muat ulang tab
  (menu "Muat ulang") tetap centang + overlay kembali → tab baru: item ada,
  tidak centang, tombol jalan. Kasus f/g berbagi cabang probe page-translate.

## Verifikasi
- `npx tsc --noEmit`: 0 error. `npm run build`: OK (prebuild minify-shim
  40/40 markers, hash `ade78f4c7070`).
- Staging lokal `http://localhost:3301` (PID 8949, masih jalan).
- E2E stub dari nol: **`node e2e.cjs --stub` → 76/76 PASS**
  (trivial 7, a 7, b 7, c 8, d 8, e 7, f 8, g 24 — semua 0 pageerror).
  Kasus g sendiri: 24/24 PASS.
- `probe-extra.cjs --stub`: 6/6 PASS (150 node + toast 0-teks).
  `probe-trivial.cjs`: BUBBLE PASS.
- Bukti overlay: `shots/g-ocr-on.png`, `shots/g-new-tab-ocr.png`,
  `shots/g-after-translate.png`; hasil: `results-stub.json`.

## Catatan / batasan
- Toast sukses "Teks pada gambar diterjemahkan" hanya muncul bila minimal
  satu baris berhasil diterjemahkan; bila fetch `/api/translate` gagal total
  untuk semua baris, tidak ada toast (done lines>0 tapi apply 0) — celah
  kecil yang tersisa, jalur manual tetap tidak menggantung (pending
  dibersihkan oleh pesan done).
- Timeout manual 45 dtk: halaman dengan 20 gambar × 15 dtk bisa melewatinya
  (kasus ekstrem, bukan halaman uji).
- Hide-Chrome / desktop-toggle / force-copy TIDAK punya kasus otomatis di
  harness ini — tidak disentuh oleh diff ini (hanya jalur terjemah/OCR,
  menu ⋮, dan onLoad); verifikasi manual tetap berlaku bila parent mau.
- `app/page.tsx` saat ini JUGA memuat perubahan FILE-VAULT dari worker
  paralel (lib/file-vault.ts, components/file-vault.tsx, app/globals.css —
  belum di-push, menunggu perbaikan ini). Push `app/page.tsx` akan membawa
  kedua fitur sekaligus; koordinasikan manifest push-nya.

## File berubah untuk push (repo `prataava/pijar-web-public`)
- `app/page.tsx` (OCR + FILE-VAULT — lihat catatan di atas)
- `lib/bridge-shim.ts`
- `lib/bridge-shim.min.ts` (generated, hash `ade78f4c7070`)
- `scripts/minify-shim.cjs`
- (FILE-VAULT, bukan pekerjaan ini: `lib/file-vault.ts`,
  `components/file-vault.tsx`, `app/globals.css`)
- TIDAK di-push: `~/workspace/pijar-translate-test/e2e.cjs`,
  `OCR-TOGGLE-REPORT.md` ini (opsional — ikut pola `*-REPORT.md` repo),
  `.next/`, `tsconfig.tsbuildinfo`.
