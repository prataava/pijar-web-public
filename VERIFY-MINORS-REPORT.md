# Verifikasi Minor — Pijar Web Publik

**Tanggal:** 1 Des 2026, ~17:20–17:40 WIB (10:20–10:40 UTC)
**Lingkup:** verifikasi + perbaikan papercut KECIL saja. Tidak ada push. Repo utama
tidak diubah kecuali file laporan ini. `research/` tidak disentuh.
**Staging:** `~/workspace/pijar-web-public-staging-minors` (salinan repo utama,
`node_modules` di-`cp -r`, tanpa `research/`). Build: `npm run build` OK
(Next.js 15, 9 route, First Load JS `/` 107 kB). Server staging: `PORT=3101 npm start`.
**Harness:** `scripts/test-minors.cjs` (baru, hanya di staging; Playwright-core 1.65.1
dari `coachline-staging-20261201/node_modules`, browser Chromium dari cache VM).
Tidak ada kredensial yang diisi/submit — form login hanya dicek keberadaannya.

## Hasil ringkas

**48/48 checks PASS, 0 gagal — dua kali run** (sebelum dan sesudah perbaikan papercut).
Keempat perbaikan minor yang sudah ada di working copy **terverifikasi bekerja**.
Satu papercut kecil baru ditemukan dan diperbaiki (hanya `app/globals.css`):
font address bar 16px di layar ≤480px supaya iOS Safari tidak auto-zoom.
Patch: `~/workspace/pijar-web-public-minors.patch`.

## 1. Verifikasi empat perbaikan (1280x720)

| # | Perbaikan | Hasil | Bukti |
|---|-----------|-------|-------|
| (a) | Menu titik tiga tertutup setelah toggle "Situs desktop" | **PASS** | Setelah klik toggle: `overlay count=0, visible=false`; badge DESKTOP hilang (1 → 0, mode benar-benar OFF). Toggle kembali ON: menu juga tertutup (`overlay count=0`). Sebelumnya harness lama masih perlu `mouse.click(10,10)` untuk menutup menu — tidak lagi. |
| (b) | Selisih 1px tinggi iframe saat Chrome di-hide | **PASS — selisih 0** | Iframe **1280x720** vs viewport **1280x720** (`dW=0 dH=0`), tinggi toolbar 0, opacity 0. `border-bottom-width: 0` di `.chrome-hidden .toolbar` bekerja. FAB restore muncul; toolbar kembali (57px) setelah klik FAB. |
| (c) | Placeholder address bar | **PASS** | `placeholder="Cari atau ketik alamat web"` (atribut + tampil saat field kosong). |
| (d) | Tab baru langsung fokus ke address bar | **PASS** | Via menu "Tab baru": `document.activeElement` adalah `INPUT.addr-input`; tab count 1 → 2. Via switcher "Tab baru": fokus juga benar; tab count → 3. |

Form login Pijar tetap tampil via proxy di semua run (`form input[name="username"]`
ditemukan) — tidak ada regresi pada alur utama.

## 2. Sweep responsif (per ukuran)

Semua ukuran: tanpa overflow horizontal, toolbar muat, hide-chrome + FAB restore
jalan, address bar bisa dipakai (ketik `example.com` → value terbaca kembali).
Iframe saat hidden mengisi viewport dengan selisih **0x0 di semua ukuran**.

| Ukuran | Overflow (scrollW / innerW) | Toolbar (scrollW / clientW, tinggi) | Lebar address bar | Hide → iframe vs viewport | FAB restore |
|---|---|---|---|---|---|
| 360x800 touch | tidak ada (360 / 360) | muat (360 / 360, 49px) | 172px | 360x800 vs 360x800 (dW=0 dH=0) | OK, toolbar 49px |
| 768x1024 touch | tidak ada (768 / 768) | muat (768 / 768, 57px) | 478px | 768x1024 vs 768x1024 (dW=0 dH=0) | OK, toolbar 57px |
| 1280x720 | tidak ada (1280 / 1280) | muat (1280 / 1280, 57px) | 990px | 1280x720 vs 1280x720 (dW=0 dH=0) | OK, toolbar 57px |
| 1920x1080 | tidak ada (1920 / 1920) | muat (1920 / 1920, 57px) | 1630px | 1920x1080 vs 1920x1080 (dW=0 dH=0) | OK, toolbar 57px |

Catatan: lebar address bar 172px di 360px memang sempit tapi fungsional (4 tombol
ikon 32px + gap + padding ≈ 188px dari 360px); teks alamat terpotong ellipsis
seperti omnibox pada umumnya. Bukan defect.

## 3. Papercut yang diperbaiki (hanya `app/globals.css`)

**P1 — iOS Safari auto-zoom saat mengetuk address bar di HP (DIPERBAIKI, patch terlampir).**
`.addr-input` berukuran 14px; di layar ≤480px tingginya 36px. iOS Safari
memperbesar (zoom) halaman setiap kali input dengan font <16px difokuskan —
tepat pada alur yang paling sering dipakai di HP: ketuk address bar / tab baru
fokus ke address bar. Perbaikan: di media query `max-width: 480px`,
`.addr-input { font-size: 16px; }`. Desktop tidak berubah.
Verifikasi ulang setelah perbaikan: **48/48 tetap hijau**, tanpa overflow di
360x800 maupun 768x1024, toolbar tetap muat. Batasan jujur: perilaku zoom iOS
itu sendiri tidak bisa diuji langsung di VM ini (tidak ada Safari iOS);
perbaikan ini adalah praktik standar iOS yang sudah mapan, dan efek layout-nya
sudah diverifikasi di Chromium.

## 4. Papercut / masalah yang ditemukan tapi TIDAK diperbaiki (di luar `globals.css`)

**P2 — Keyboard HP mungkin tidak muncul saat tab baru fokus otomatis (butuh `app/page.tsx`, dicatat untuk merge).**
`openNewTab` memanggil `addrInputRef.current?.focus()` di dalam `setTimeout(…, 60)`.
iOS Safari hanya menampilkan keyboard bila `focus()` dipanggil sinkron di dalam
handler gesture pengguna; `setTimeout` 60ms memutus konteks gesture itu, jadi di
iPhone keyboard kemungkinan tidak naik walau address bar ter-fokus (fokusnya
sendiri terverifikasi benar di Chromium). Android umumnya tetap menampilkan
keyboard karena user-activation masih berlaku. Perbaikan yang diusulkan saat
merge: panggil `focus()` sinkron di dalam handler klik "Tab baru" (tanpa
`setTimeout`, atau simpan referensi dan fokus sebelum `setState` selesai),
bukan di CSS. Tidak diedit di sini sesuai aturan tugas.

**P3 — Bukan papercut: 56–65 console error `ERR_TUNNEL_CONNECTION_FAILED` per run.**
Semua berasal dari aset upstream Pijar sendiri (bukan kode kita): 9 URL gagal per
kali muat — CDN Alibaba OSS Pijar (`edu-pijar-sekolah-images-public-prod.
oss-ap-southeast-5.aliyuncs.com`, logo/background/ilustrasi login) dan
`apis.google.com/js/api.js`. Egress VM ini gagal membuka tunnel ke host-host
tersebut; form login tetap tampil dan berfungsi. **0 page error** di semua run.
Ini noise lingkungan/upstream yang sudah ada sebelumnya, bukan regresi dari
perbaikan minor. Perlu dicek dari jaringan normal (browser user) bila ingin
memastikan gambar login tampil — di luar lingkup tugas ini.

## 5. Catatan proses

- Repo utama tidak diubah selama tugas ini, kecuali penulisan laporan ini.
  Perbandingan akhir main vs staging: hanya `app/globals.css` yang berbeda
  (perbaikan P1) + harness baru `scripts/test-minors.cjs` (hanya di staging).
- `scripts/test-any-link.cjs` di repo utama berubah selama tugas ini berjalan
  (10:28 UTC, oleh worker lain — perbaikan targeting iframe visible); salinan
  staging saya dibuat 10:21 UTC sehingga tidak mengandung perubahan itu.
  Tidak berpengaruh pada verifikasi ini (`page.tsx`/`lib` identik di kedua
  salinan; harness saya menarget iframe sebelum tab baru dibuka, dan sweep
  memakai konteks baru satu tab).
- Tidak ada push, pembelian, atau kredensial yang dipakai.
