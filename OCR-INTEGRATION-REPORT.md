# GATE REPORT — Integrasi OCR untuk "Terjemah Paksa di Tempat" (§12b)

**Tanggal:** 2 Des 2026, ~12:47–13:35 WIB
**Repo:** `prataava/pijar-web-public` (lokal `~/workspace/pijar-web-public/`, tanpa `.git`;
base = hardening terakhir, shim hash `45339daaeee9`)
**Staging:** `next start` port 3301 (PID terakhir 25357 — sudah dimatikan by PID; server DOWN)
**Keputusan: LULUS** — E2E stub 52/52 PASS (kasus f OCR 9/9), 0 pageerror, regresi
teks/seleksi/shadow/iframe/dinamis semua hijau. Uji halaman nyata (Wikipedia via relay)
jujur di §5: pipeline jalan, tapi akurasi OCR di gambar soal nyata belum tentu sama
seperti di gambar uji bersih.

Tidak ada push. Tidak ada key/token. `/api/gsearch` tidak disentuh. `research/` tidak
disentuh. Repo tetap publik. Fitur anti-cheat/hide-chrome yang sudah ada tidak disentuh.

---

## 1. Yang dibangun

Teks di dalam `<img>`/`<canvas>` kini ikut diterjemahkan saat "Terjemah halaman" aktif,
di atas implementasi terjemah teks yang sudah ada (tidak ada perilaku teks yang diubah
kecuali dua perbaikan bug di §6, keduanya juga memperbaiki jalur teks).

- **Vendor — Tesseract.js v6.0.1 (pin, BUKAN v7) + core 6.1.2, data `fast` eng+ind**,
  disalin dari PoC yang sudah terverifikasi (`~/workspace/pijar-translate-test/ocr-poc/vendor/`)
  ke `public/ocr/`: `tesseract.min.js`, `worker.min.js`,
  `tesseract-core-simd-lstm.js` (+ `.wasm`), `lang/{eng,ind}.traineddata.gz`.
  Total di disk **5.766.271 byte (~5,5 MB)**.
- **Shim §12b baru** (`lib/bridge-shim.ts`, ~+430 baris, sebelum `__trRestore`):
  `__trCollectImages()` (dokumen ini + shadow DOM + `<iframe>` same-origin, seperti
  teks; maks 20 gambar/aktivasi, lewati `<40×12` px / `display:none` / belum load),
  lazy-load `tesseract.min.js` sekali + SATU worker `eng+ind` (`workerPath/corePath/
  langPath` absolut `/ocr/...`, **`workerBlobURL:false`** — jebakan v6 #1),
  `recognize(img, {}, {text:true, blocks:true})` + kata/bbox dari
  `blocks→paragraphs→lines→words` (jebakan v6 #2), OCR sekuensial 1 worker,
  timeout ~15 dtk/gambar (gagal → dilewati diam-diam), downscale >2000 px ke
  maks 1600 px, cache shim per `src+ukuran` (canvas: + sidik jari dataURL),
  fallback `alt` bila OCR kosong/rata-rata conf <60 (satu baris penuh menutupi gambar),
  buang baris sampah conf <50 bila ada baris bagus (lihat §6.5).
- **Overlay per BARIS** (bukan per kata): satu div absolut per baris di wrapper
  `position:relative` tiap gambar, font auto-fit (kecilkan sampai muat, min 8 px),
  latar **putih solid** (bukan 0,92 — lihat §6.6), `pointer-events:none`,
  disimpan di `__trOcrOverlayById` supaya `__trRestore()` menghapus overlay +
  melepas wrapper. Id gambar **stabil per elemen** (`el.__trOcrId`) supaya
  recollect tidak menempelkan overlay ganda (lihat §6.3).
- **Parent** (`app/page.tsx`): `runOcrTranslate()` — menerima hasil OCR per gambar,
  menerjemahkan tiap baris lewat `/api/translate` yang sudah ada (satu item per
  baris; baris `failed` TIDAK di-overlay), mengirim balik `apply-ocr` ke shim
  pengirim; dedupe per tab (`trOcrDoneRef`, dibersihkan saat toggle OFF);
  toast "Memuat OCR…" saat shim melaporkan gambar, "Teks pada gambar
  diterjemahkan" saat overlay ditempel. Pesan baru:
  `pijar-translate-images` / `pijar-translate-ocr` (shim→parent),
  `apply-ocr` (parent→shim, dirutekan ke bawah bila id bukan milik dokumen ini).
- **`middleware.ts` (+1 baris + matcher):** `pathname.startsWith("/ocr/")`
  dikecualikan dari rewrite ke `/pijar/portal/*` — **tanpa ini OCR mati total**
  (lihat §6.1). Pola yang sama seperti `/api/translate` sebelumnya.
- **`next.config.ts`:** `/ocr/:path*` → `Cache-Control: public, max-age=31536000, immutable`.
- **`scripts/minify-shim.cjs`:** MARKERS 32 → 36
  (`pijar-translate-images`, `pijar-translate-ocr`, `apply-ocr`, `/ocr/worker.min.js`).
- **Shim hash baru: `f591e5bf5257`** (sebelumnya `45339daaeee9`).
  Minify terakhir: 141.573 → 48.285 chars (34,1%), markers 36/36 OK.
- **Harness E2E** (di LUAR repo, `~/workspace/pijar-translate-test/e2e.cjs`):
  kasus f ditulis ulang untuk OCR — alt tetap terkumpul, canvas tidak terkumpul
  sebagai teks, pesan `images`/`ocr`, 2 overlay berisi terjemahan stub, toggle OFF
  menghapus overlay + wrapper.

## 2. Hasil gate — typecheck & build

| Pemeriksaan | Hasil |
|---|---|
| `npx tsc --noEmit` | **0 error** |
| `npm run build` | **OK** (prebuild minify-shim hash `f591e5bf5257`, markers 36/36; 5/5 static pages; rute `/api/translate` + `/api/gsearch` utuh) |
| `GET /shim.js` staging | **200**, `x-shim-hash: f591e5bf5257` |
| `GET /ocr/*` staging (6 file) | **200 semua, ukuran byte persis sama dengan disk** (`tesseract.min.js` 62.961, `worker.min.js` 111.162, core `.js` 124.752, `.wasm` 2.871.377, `eng` 1.984.278, `ind` 611.741), `content-type` benar (`application/javascript` / `application/wasm` / `application/gzip`), `cache-control: public, max-age=31536000, immutable` |

## 3. Hasil gate — E2E Playwright staging, mode `--stub` (terjemahan deterministik)

Harness `~/workspace/pijar-translate-test/e2e.cjs --stub`, staging port 3301,
Chromium 1255, desktop 1280×800. **52/52 checks PASS** (trivial, a, b, c, d, e, f).
Kasus f (OCR) 9/9:

| # | Pemeriksaan | Hasil |
|---|---|---|
| 1 | alt `<img>` tetap TERKUMPUL sebagai teks (P3) | PASS — items=3, alt hadir |
| 2 | teks canvas TIDAK terkumpul sebagai teks (jalur OCR) | PASS |
| 3 | shim melaporkan gambar (`pijar-translate-images`) | PASS — 1 pesan |
| 4 | hasil OCR sampai ke parent (`pijar-translate-ocr`, 2 gambar) | PASS — 2 pesan |
| 5 | overlay muncul untuk img + canvas | PASS — 2 overlay |
| 6 | overlay img = "Rubah cokelat yang cepat melompati anjing yang malas." | PASS |
| 7 | overlay canvas = "Latihan membuat sempurna dalam setiap bahasa." | PASS |
| 8 | toggle OFF menghapus overlay + wrapper | PASS — 0 overlay, 0 wrapper |
| 9 | 0 pageerror selama kasus | PASS |

Bukti: screenshot `~/workspace/pijar-translate-test/shots/f-after-ocr.png`
(overlay putih solid berisi terjemahan Indonesia, menutupi tepat baris teks
asli di img 760×70 dan canvas 700×60); hasil JSON
`~/workspace/pijar-translate-test/results-stub.json`.
Probe terarah tambahan (skrip `/tmp/ocr-probe2.cjs`, tidak disimpan di repo):
setelah toggle dibiarkan 9 detik, tetap **tepat 2 overlay + 2 wrapper** (tidak ada
duplikat), recollect berhenti setelah 2 siklus tanpa teks baru (3 pesan collect
total: 1 awal + 2 recollect), pesan OCR per gambar stabil di `img:1`/`img:2`.

## 4. Hasil gate — smoke HTTP staging

| # | Pemeriksaan | Hasil |
|---|---|---|
| 1 | `GET /` | 200 |
| 2 | `GET /shim.js` | 200, hash `f591e5bf5257` |
| 3 | `GET /ocr/*` (6 file) | 200, ukuran + header cache benar (§2) |

## 5. Uji halaman nyata (JUJUR — via relay staging, terjemahan stub)

Dua halaman Wikipedia dimuat lewat `/web/…` staging (tanpa login), toggle
"Terjemah halaman", tunggu sampai tidak ada pesan OCR baru selama 10 dtk:

| Halaman | Gambar terlihat | Hasil OCR |
|---|---|---|
| Wikipedia utama (`en.wikipedia.org`) | 6 dari 31 `<img>` | **Semua 6 = fallback `alt` (conf 0), 0 baris OCR asli.** Wajar: keenamnya FOTO (kapal, sepatu bot, palu, Michael Caine, Sheikh Zayed, Arturo Sandoval) — OCR benar tidak menemukan teks di dalamnya. Semua selesai ~6 dtk (termasuk load worker). Restore: 0 overlay. 0 pageerror. |
| `en.wikipedia.org/wiki/Photosynthesis` | 2 dari 42 `<img>` | **OCR asli pada diagram:** `oxygen` conf 96, `carbon` conf 96 (2 overlay). Gambar ke-2 (foto, tanpa alt): 0 baris → tanpa overlay, benar. |

**Artinya yang terbukti:** pipeline OCR end-to-end jalan di halaman relay nyata
(worker load, OCR, overlay, restore). **Yang TIDAK terbukti:** akurasi OCR pada
gambar soal Pijar yang sesungguhnya (foto soal yang miring/buram/tulisan tangan/
huruf kecil) — gambar uji bersih f (9/9 kata, conf 95–96 di PoC) bukan jaminan.
Diagram Photosynthesis sendiri hanya terbaca sebagian (label lain seperti
"Sunlight"/"Water"/"Glucose" tidak terdeteksi — label diagram kecil/miring
memang sulit). Verifikasi di halaman Pijar nyata berisi gambar soal belum
dilakukan (butuh login + soal bergambar) — wajib sebelum mengklaim fitur ini
siap untuk soal.

## 6. Bug yang ditemukan & diperbaiki selama implementasi (bukan di rencana awal)

1. **Middleware me-rewrite `/ocr/*` ke portal (FATAL, OCR mati total).**
   Gejala: `/ocr/*.js` → 404 nginx upstream; `/ocr/*.wasm` + `*.gz` → 200 tapi
   isinya HTML login Pijar 1.065 byte (header `x-middleware-rewrite:
   /pijar/portal/ocr/...`). Penyebab: middleware me-rewrite semua path tak dikenal
   ke `/pijar/portal/*` — jebakan yang sama seperti `/api/translate` dulu.
   Perbaikan: pengecualian `/ocr/` di `middleware.ts` (early-return + matcher).
2. **Overlay diterjemahkan ulang oleh recollect (overlay rusak).**
   Gejala pertama: overlay berisi "[ID] Rubah cokelat…" (teks terjemahan
   diterjemahkan lagi). Penyebab: text node di dalam div overlay ikut terkumpul
   sebagai "teks baru" lalu `runPageTranslate` menerjemahkannya lagi (stub
   memberi prefix `[ID]`). Perbaikan: `__trSkip()` melewati node di dalam
   `[data-tr-ocr-line]`; pengumpulan atribut melewati div overlay (atribut
   `title`-nya = teks terjemahan).
3. **Overlay ganda di gambar yang sama.** Penyebab: `__trCollectImages()`
   memberi id baru (`img:<n>`) di tiap collect, jadi cache-hit dari recollect
   lolos dari dedupe parent (per imageId) dan `__trOcrApply` menempelkan overlay
   kedua. Perbaikan: id stabil per elemen (`el.__trOcrId`).
4. **Recollect tak pernah berhenti di halaman ber-`alt` (bug lama jalur teks).**
   Penyebab: `__trCollectFromDoc` membaca nilai atribut yang SUDAH diterjemahkan
   sebagai "asal" baru di tiap collect — teks Indonesia itu dianggap teks baru
   selamanya (di mode stub alt tumbuh "[ID] [ID] …"). Perbaikan:
   `__trAttrOrigMap` (WeakMap per elemen) menyimpan nilai atribut pertama kali
   dilihat; recollect kini berhenti setelah 2 siklus tanpa teks baru (terbukti
   di probe: 3 pesan collect total). Juga memperbaiki jalur teks biasa.
5. **Baris OCR sampah ikut jadi overlay.** Di diagram Photosynthesis, fragmen
   "Hap" (conf 30) ikut ditempeli overlay. Perbaikan: baris conf <50 dibuang
   bila masih ada baris bagus (≥50); bila semua baris jelek, dipertahankan.
   Setelah perbaikan: hanya `oxygen`/`carbon` (conf 96) yang di-overlay.
6. **Teks asli "membayang" menembus overlay.** Latar overlay `rgba(255,255,255,
   0.92)` (ikut PoC) membuat teks Inggris asli tampak samar di balik terjemahan.
   Perbaikan: latar putih solid `#ffffff` — screenshot akhir bersih.

## 7. File untuk push — FINAL (pisah teks vs biner + ukuran)

Repo lokal tanpa `.git`, jadi daftar ini dari perubahan yang dibuat agen ini
(diperiksa langsung per file).

### 7a. File TEKS (bisa ikut push biasa)

| File | Status | Ukuran (byte) |
|---|---|---|
| `lib/bridge-shim.ts` | Diubah (§12b OCR + perbaikan §6.2–6.5) | 156.250 |
| `lib/bridge-shim.min.ts` | Ter-regenerate (GENERATED, hash `f591e5bf5257`) | 50.367 |
| `app/page.tsx` | Diubah (`runOcrTranslate`, handler `images`/`ocr`, `trOcrDoneRef`) | 179.154 |
| `middleware.ts` | Diubah (pengecualian `/ocr/`) | 8.503 |
| `scripts/minify-shim.cjs` | Diubah (MARKERS 32→36) | 5.646 |
| `next.config.ts` | Diubah (header immutable `/ocr/:path*`) | 2.831 |
| `OCR-INTEGRATION-REPORT.md` | **BARU** (laporan ini) | — |

### 7b. File BINER (kemungkinan besar TIDAK BISA ikut push biasa)

| File | Jenis | Ukuran (byte) |
|---|---|---|
| `public/ocr/tesseract-core-simd-lstm.wasm` | **biner (wasm)** | 2.871.377 |
| `public/ocr/lang/eng.traineddata.gz` | **biner (gzip)** | 1.984.278 |
| `public/ocr/lang/ind.traineddata.gz` | **biner (gzip)** | 611.741 |
| `public/ocr/tesseract.min.js` | teks (JS, 62.961 byte) | 62.961 |
| `public/ocr/worker.min.js` | teks (JS, 111.162 byte) | 111.162 |
| `public/ocr/tesseract-core-simd-lstm.js` | teks (JS, 124.752 byte) | 124.752 |
| **Total `public/ocr/`** | | **5.766.271** |

### 7c. ⚠️ REKOMENDASI CARA PUSH (baca sebelum push)

**Aset-aset di §7b hampir pasti TIDAK BISA ikut push biasa.**
Mekanisme push repo ini (github push-files) MENOLAK file non-UTF-8 dan gagal di
atas ~5 MB — dan `public/ocr/` mengandung 3 file non-UTF-8 (`.wasm` +
2× `.traineddata.gz`, total 5.467.396 byte biner) dengan total direktori
5.766.271 byte (>5 MB). **Bila ketiganya dipaksakan lewat push-files, push
kemungkinan gagal total (atau file biner ditolak) — dan tanpa ketiganya, fitur
OCR mati di production (worker/wasm/lang 404 → shim diam-diam melewati semua
gambar, tanpa error terlihat).**

Rekomendasi: seperti `favicon.ico`/`pijar-logo.png` dulu —
**upload file-file `public/ocr/` lewat GitHub Web UI** (Add file → Upload files),
per file atau per folder, SETELAH file teks (§7a) ter-push. Urutan yang aman:
1. Push file teks (§7a) seperti biasa (termasuk `lib/bridge-shim.min.ts` hash baru).
2. Upload via Web UI: `public/ocr/tesseract.min.js`, `worker.min.js`,
   `tesseract-core-simd-lstm.js`, `tesseract-core-simd-lstm.wasm`,
   `lang/eng.traineddata.gz`, `lang/ind.traineddata.gz` (6 file, total ~5,5 MB).
3. **Verifikasi live pasca-push + pasca-upload:** `GET
   https://siswa-pijarsekolah.vercel.app/ocr/tesseract-core-simd-lstm.wasm`
   harus 200 + 2.871.377 byte (bukan HTML login), `GET /shim.js` hash
   `f591e5bf5257`, lalu "Terjemah halaman" di halaman uji f + 1 halaman nyata
   bergambar. **Bila langkah 2 belum dilakukan, JANGAN klaim OCR live** —
   staging membuktikan kode jalan, tapi file biner belum tentu ada di deploy.

Alternatif bila Web UI bermasalah: Git LFS (butuh setup + kuota) atau hosting
aset OCR di layanan file statis lain + ubah `workerPath/corePath/langPath` —
keduanya di luar ruang lingkup tugas ini dan butuh keputusan parent.

## 8. Batasan jujur + sisa pekerjaan

1. **Akurasi OCR di gambar soal nyata belum teruji** (§5) — gambar uji bersih
   bukan jaminan; uji di halaman Pijar nyata bergambar soal masih menunggu.
2. **Fallback `alt` menempelkan caption di atas FOTO.** Di halaman Wikipedia,
   semua foto ber-`alt` mendapat overlay berisi terjemahan caption-nya — sesuai
   rencana ("alt jadi fallback"), tapi di halaman banyak foto ini terasa berisik.
   Pertimbangan untuk parent: batasi fallback `alt` hanya bila OCR gagal/error,
   bukan bila OCR sukses menemukan 0 baris (foto memang tak berteks).
3. **Overlay tidak mengikuti resize/re-render.** Bila SPA me-render ulang gambar
   (elemen diganti) atau ukuran gambar berubah (responsive/resize jendela),
   overlay lama menempel di posisi lama atau hilang — tidak ada penghitungan
   ulang posisi saat ini. Toggle OFF lalu ON menghitung ulang dari cache.
4. **Maks 20 gambar/aktivasi** (yang terlihat dulu); gambar ke-21+ tidak di-OCR
   sampai recollect berikutnya menemukannya (recollect hanya jalan bila ada teks
   baru — gambar yang muncul belakangan karena scroll TIDAK otomatis di-OCR).
   Gambar >2000 px di-downscale ke 1600 px (OCR tetap jalan, bbox diskalakan).
5. **Worker tetap hidup selama halaman dibuka** (~50–100 MB RAM wasm) setelah
   pertama kali dipakai; tidak ada `terminate()` saat toggle OFF (sengaja —
   toggle ON lagi jadi cepat via cache). `alt`/`title`/`placeholder` yang diubah
   halaman itu sendiri setelah collect pertama tetap memakai nilai asal lama
   (WeakMap `__trAttrOrigMap`, §6.4) — edge case.
6. **Tidak diuji:** HP Android fisik user; gambar soal Pijar asli; teks
   tulisan tangan; gambar >2000 px (jalur downscale hanya dibaca, belum dieksekusi
   di E2E); mode gelap/kontras overlay di gambar gelap (teks hitam di putih —
   terbaca, tapi menutupi gambar).

## 9. Yang TIDAK disentuh (sesuai batasan)

- `app/api/gsearch/route.ts` — tidak diubah (0 referensi OCR), perilaku
  pencarian seleksi diverifikasi tetap jalan di suite (kasus a–e + trivial).
- `app/api/translate/route.ts` — tidak diubah (OCR memakai API yang sudah ada).
- `research/` — tidak disentuh. Repo tetap **publik**. Tidak ada push.
- Fitur hide-Chrome + "ngakalin" yang sudah ada tetap di build; tidak ada
  perubahan anti-cheat/deteksi-keluar.
