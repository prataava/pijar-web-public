# Verifikasi Live — Pijar Web Publik: Tidak Ada Deteksi Keluar + Super Smooth / Tetap 1 Layar

- **Situs live:** https://pijar-web-public.vercel.app/
- **Tanggal/jam uji:** 1 Des 2026, 08:44–08:49 WIB
- **Metode:** Playwright (Chromium headless, `playwright-core` dari VM) — skrip prover independen yang ditulis khusus untuk verifikasi ini (bukan memakai ulang gate script repo). Dua page dalam satu context + `bringToFront` untuk perpindahan tab nyata, ditambah dispatch `visibilitychange` sintetis. **Tidak ada kredensial dipakai; tidak login** — form login hanya dicek tampil.
- **Konfirmasi deploy:** sebelum menguji, chunk JS yang disajikan live (`/_next/static/chunks/app/page-70079195b91f9b57.js`, 9.453 byte) diperiksa mengandung `chrome-hide-toggle` DAN `chrome-restore-fab` pada poll pertama (08:44:06) — kode baru sudah tersaji, tidak perlu menunggu. (Catatan jujur: konfirmasi lewat keberadaan penanda di bundle yang disajikan, bukan lewat hash commit — hash commit tidak terekspos oleh situs live.)
- **Tidak ada push, tidak ada perubahan source repo.**

## Verdict

| Kriteria | Verdict |
|---|---|
| **1 — Tidak ada deteksi keluar (blocker)** | **PASS** |
| **2 — Super smooth + tetap 1 layar (blocker)** | **PASS** |

---

## Kriteria 1 — Tidak ada deteksi keluar: PASS

### Angka utama (desktop 1280×720, 2 siklus penuh pergi → kembali)

| Ukuran | Siklus 1 | Siklus 2 |
|---|---|---|
| Request fetch/XHR baru ke host Pijar selama pergi + kembali | **0** | **0** |
| Request baru apa pun (semua host/resource) selama pergi + kembali | **0** | **0** |
| Navigasi/reload frame anak (iframe) | **0** | **0** |
| Event `load` iframe tambahan (counter parent) | **0** | **0** |
| Marker `window` parent bertahan | ya | ya |
| Marker `window` iframe bertahan | ya | ya |
| Iframe saat tab di-background: `visibilityState` / `hidden` / `hasFocus()` | `visible` / `false` / `true` | `visible` / `false` / `true` |
| Listener probe iframe setelah dispatch sintetis: `visibilitychange` / `focus` / `blur` | 0 / 0 / 0 | 0 / 0 / 0 |
| Kontrol probe: listener `click` elemen (harus tetap jalan) | 1 (jalan) | 1 (jalan) |
| CLS (layout-shift) selama siklus, parent + iframe | 0,00000 + 0,00000 | 0,00000 + 0,00000 |
| Diff screenshot sebelum pergi vs sesudah kembali | **0 px (0,0000%)** dari 921.600 px | **0 px (0,0000%)** dari 921.600 px |

Definisi "request ke host Pijar": fetch/XHR yang URL-nya mengandung `/pijar/` atau `/pijar-api/` (jalur reverse proxy same-origin). Skenario tiap siklus: buka web → tunggu form login termuat → diam 4 dtk → buka tab kedua di context yang sama, `bringToFront` (tab utama jadi background sungguhan) → tunggu 5 dtk → dispatch `visibilitychange` + `focus`/`blur` sintetis di iframe → tunggu 2 dtk → tutup tab kedua → `bringToFront` kembali → tunggu 3 dtk → ukur.

### Siklus mobile (390×844, touch) — 1 siklus tambahan

| Ukuran | Hasil |
|---|---|
| Request fetch/XHR baru ke Pijar | **0** |
| Marker parent / iframe bertahan | ya / ya |
| Iframe saat background | `visible` / `false` / `true` |
| Diff screenshot | **0 px (0,0000%)** dari 329.160 px |

### Bukti tidak ada refresh: DOM identik setelah settle

Pada run pertama, hash DOM berubah SEKALI antara sebelum/sesudah siklus 1 (parent `b963fb5a` → `df34b8e6`, iframe `a295353c` → `28a1a2a0`), lalu **tidak berubah lagi** di siklus 2 (`df34b8e6` → `df34b8e6`, `28a1a2a0` → `28a1a2a0`). Untuk memastikan itu bukan refresh, diulang dengan settle 12 detik sebelum snapshot: **hash DOM parent dan iframe identik persis, 0 fragmen HTML berubah (66/66 parent, 202/202 iframe), 0 request Pijar baru**. Jadi perubahan di run pertama adalah mutasi pasca-load satu kali (settle SPA), bukan reload — dikuatkan oleh marker `window` yang bertahan + 0 navigasi frame + 0 request.

### Mekanisme shim terkonfirmasi langsung

- `document.visibilityState` iframe = `"visible"`, `document.hidden` = `false`, `document.hasFocus()` = `true` — bahkan saat tab benar-benar di-background.
- Listener `visibilitychange`/`focus`/`blur` level window tidak pernah terpanggil meski event di-dispatch secara sintetis (0/0/0), sementara listener `click` elemen tetap jalan (1) — pemblokiran selektif, bukan `addEventListener` yang rusak.
- Form login tampil (input `username` + `password` ditemukan di iframe) di semua run; tidak pernah diisi/dikirim.

### Error console/halaman

0 console error, 0 page error di semua run (desktop + mobile).

---

## Kriteria 2 — Super smooth + tetap 1 layar: PASS

### a) Pergi → kembali: layar identik persis

- Desktop siklus 1 & 2: screenshot sebelum vs sesudah **0 px berbeda** (921.600 px, ambang diff >8 per channel), DOM identik setelah settle, CLS **0,00000**.
- Mobile: screenshot **0 px berbeda** (329.160 px).
- Tidak ada flash putih, tidak ada layout shift yang terukur.

### b) Pindah tab internal lalu kembali ke tab 1: instan, tab 1 utuh

Skenario: screenshot (panel tab **tertutup**) → buka panel tab → tambah tab 2 (login tab 2 ikut termuat) → kembali ke tab 1 lewat panel → tunggu 2,5 dtk → screenshot.

| Ukuran | Hasil |
|---|---|
| Request fetch/XHR Pijar baru saat kembali ke tab 1 | **0** |
| Request fetch/XHR Pijar baru saat tab 2 dimuat | **0** (muatan tab 2 adalah navigasi dokumen, bukan fetch/XHR) |
| Marker parent / iframe tab 1 bertahan | ya / ya |
| Diff screenshot kembali-ke-tab-1 | **42 px (0,0046%)** dari 921.600 px |
| Bounding box 42 px itu | **x 1209–1215, y 24–31 (7×8 px)**, di dalam badge jumlah tab |
| Stabilitas: diff yang sama setelah +4 dtk; antar-dua-shot-sesudah | 42 px (sama) / **0 px** |
| DOM tab 1 | berubah hanya pada badge + daftar tab (wajar, lihat bawah) |

**Penjelasan 42 px (bukan cacat):** badge jumlah tab `.badge-num` berubah teks `"1"` → `"2"` (rect badge x 1194, y 10, 36×36 — kotak diff 7×8 px tepat berada di dalam glyph digitnya). Itu perubahan UI yang benar karena kini ada 2 tab, bukan flash/layout shift. Isi iframe tab 1 sendiri tidak berubah (marker bertahan, 0 request, 0 reload).

### c) Scrolling mulus (diukur pada halaman login Pijar yang asli)

Konteks penting: pada viewport standar (1280×720, 390×844, mode desktop ON maupun OFF) halaman login **tidak punya overflow sama sekali** — `scrollHeight == clientHeight` di iframe maupun di `.content-scroll` parent — jadi tidak ada yang bisa di-scroll di sana. Scroll diukur pada viewport pendek, di mana form login (±795 px) meluap:

| Viewport | Overflow | Frame rAF (scroll smooth turun → naik, ±3 dtk) |
|---|---|---|
| 390×500, desktop ON | 87 px | 181 frame, rata-rata **16,67 ms**, median 16,7 ms, p95 16,7 ms, maks **16,8 ms**, frame >33,4 ms: **0**, frame >50 ms: **0**, 60 fps, kembali ke `scrollTop` 0 |
| 390×450, desktop ON | 112 px | 181 frame, rata-rata **16,67 ms**, median 16,7 ms, p95 16,8 ms, maks **16,8 ms**, frame >33,4 ms: **0**, frame >50 ms: **0**, 60 fps, kembali ke `scrollTop` 0 |

CSS pendukung terkonfirmasi via computed style: `scroll-behavior: smooth` pada `html` parent, `.content-scroll`, **dan** `html` di dalam iframe (hasil injeksi shim); `overscroll-behavior: contain` pada `.content-scroll`.

---

## Caveat (jujur, bukan blocker)

1. **Scroll hanya terukur pada halaman login** — itu satu-satunya halaman yang bisa dijangkau tanpa kredensial, dan hanya pada viewport pendek (390×500/450) karena di viewport standar tidak ada overflow. Tidak ada jank yang terlihat di mana pun scroll dimungkinkan; tetapi kelancaran scroll di halaman dalam setelah login (di luar jangkauan tanpa kredensial) tidak bisa dibuktikan dari sini.
2. **Pengukuran frame di Chromium headless** (vsync sintetis 60 Hz), bukan perangkat fisik/Android. Angka 16,67 ms yang sempurna mencerminkan pacing headless; yang dibuktikan adalah tidak adanya long frame/jank, bukan FPS perangkat nyata.
3. **Verifikasi deploy lewat penanda bundle**, bukan hash commit (lihat Metode).
4. **Catatan metode run ke-2 (tab):** satu pengambilan "before" dilakukan saat panel tab masih terbuka sehingga diff-nya 99,9% — itu kesalahan pengukuran saya sendiri, bukan cacat situs; diulang bersih di run ke-3 (angka di atas adalah hasil ulangan yang bersih).
5. **Kendala harness (bukan cacat situs):** Chromium di VM ini tidak bisa CONNECT langsung lewat egress proxy VM (tidak mengirim `Proxy-Authorization` preemptif seperti curl); pengujian dijalankan lewat relay lokal kecil di `127.0.0.1:18080` yang meneruskan ke egress proxy dengan auth preemptif. Ini hanya memengaruhi cara browser uji mencapai internet, bukan perilaku situs.

## Artefak bukti

- Skrip prover (independen, ditulis untuk tugas ini): `/tmp/pijar-verify/verify.cjs`, `verify2.cjs`, `verify3.cjs`, `verify4.cjs`
- Hasil JSON mentah: `/tmp/pijar-verify/results.json`, `results2.json`, `results3.json`, `results4.json`
- Screenshot sebelum/sesudah (desktop siklus 1–2, mobile, tab): `/tmp/pijar-verify/shots/` (`c1-*.png`, `c2-*.png`, `m-*.png`, `tab3-*.png`)
- Log run: `/tmp/pijar-verify/run3.log`, `run4.log`, `run5.log`, `run6.log`
