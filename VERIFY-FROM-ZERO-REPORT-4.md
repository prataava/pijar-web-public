# VERIFY-FROM-ZERO — Laporan hasil RUN 4 (rerun suite 6 — STOP di G2 + G8)

- Tanggal/jam (WIB): 2 Des 2026, ~06:02–06:15 WIB (deadline user 07:00 WIB)
- Agen: subagent perbaikan alur tes + ulangi suite 6 (depth 2)
- Tree yang diuji: `~/workspace/pijar-web-public` (tanpa `.git`); staging
  `~/workspace/.scratch-pijar-verify-from-zero`, port **3210**, server
  `next-server` PID **16235** — MASIH HIDUP, `GET / -> 200`.
  Server lama port 3230 (PID 15474) tidak disentuh.
- Yang dijalankan di run ini: HANYA suite 6 (`test-fake-all-detect.cjs`),
  di staging yang sama, tanpa build ulang.

## Keputusan: GAGAL — STOP di suite 6 (G2 + G8)

Gate TIDAK hijau. **Jangan push.** Suite 7 (option-c), suite 8
(perf-bug), §4 HTTP, §5 E2E E1–E8 TIDAK dijalankan, sesuai aturan
satu FAIL = STOP.

## Hasil suite 6 (rerun): 50/52 — 2 FAIL (G2, G8)

Log: `/tmp/verify-from-zero-test-fake-all-detect-rerun.log`
(`SUITE6-EXIT: 1`).

| Bagian | Hasil |
|---|---|
| A (leave tab 6 dtk) | 6/6 PASS (A1–A6) |
| B (keyboard barrage) | 10/10 PASS |
| C (klik kanan) | 2/2 PASS |
| D (drag-seleksi + Ctrl+C) | 4/4 PASS |
| E (history.back) | 2/2 PASS |
| F (idle 120 dtk) | 5/5 PASS (F0–F4) |
| G (Pijar smoke P1–P3) | 3/3 PASS |
| H (desktop 360 px) | 5/5 PASS (H1–H5) |
| I: G1 | PASS (fs gate opsi (c), pill 0/3) |
| I: **G2** | **FAIL** — start screen `#input-nama` never appeared on the fresh tab |
| I: G3 | **PASS — PERTAMA KALI TERBUKTI**: 3 strikes → isolasi (`#screen-locked` visible, `#iso-strikes` = "3 percobaan tercatat", pill 3/3, method `registerViolation`) |
| I: **G8** | **FAIL** — reload: `#input-nama` tidak muncul; `examState` semua null (`lockedVisible=null examVisible=null resultVisible=null`) |
| I: G4 | **PASS — PERTAMA KALI TERBUKTI**: PIN salah → tetap terkunci, `#err-unlock` tampil |
| I: G5 | **PASS — PERTAMA KALI TERBUKTI**: PIN 1234 → result tampil, banner blokir + trail mencatat "PIN SALAH" dan "Blokir dibuka oleh pengawas" |
| I: G6 | **PASS — PERTAMA KALI TERBUKTI**: clipboard = "LAPORAN PENGAWAS — ASESMEN SUPER KETAT…" berisi "DIBLOKIR" |
| I: G7 | **PASS — PERTAMA KALI TERBUKTI**: file `laporan-pengawas-tes.txt` terunduh via relay, berisi supervisor report |
| Console/page errors | 0 page error; 11 console error (9× `ERR_TUNNEL_CONNECTION_FAILED` noise + **2× HTTP 500**, lihat bawah) — cek "zero console errors caused by our changes" PASS |

Catatan hitung: total runtime kini **52** (bukan 50 seperti run 3):
+1 cek shortcut `[I-g2recover]` dan +1 `[I-2]` — keduanya kini lolos
sampai ke shortcut check, yang di run 3 gagal sebelum cek itu. Total
gate menjadi 326 bila memakai total runtime aktual
(51+47+24+62+50+52+23+17 = 326).

## Perbaikan alur tes yang dilakukan (test-only, run 4)

File yang diubah — HANYA `scripts/test-fake-all-detect.cjs`
(kode produk `lib/`/`app/` TIDAK diubah; sha256 `lib/bridge-shim.ts`,
`lib/proxy.ts`, `app/page.tsx`, `middleware.ts`, `next.config.ts`,
`app/web/[...parts]/route.ts`, `app/globals.css` identik dengan staging
copy sebelum dan sesudah run):

1. Helper baru `freshPageI(oldPage)` di §I: tutup tab §I lama, buka tab
   browser BARU di `ctxI` (listener console/pageerror yang sama, `goto
   BASE`, tunggu iframe). `pageI`/`frameI` diubah `const` → `let`.
2. **G2** berjalan di tab segar (tutup tab ujian G1 dulu), bukan navigasi
   ulang URL yang sama di tab berujian.
3. Recovery G2 juga di tab segar yang lain.
4. **G8** memakai `pageI.reload()` sungguhan (bukan `goAddress` URL yang
   sama); bila iframe tidak kembali ke situs ketat, satu `goAddress`
   susulan (tab sudah tidak menjalankan ujian pasca-reload).
5. Restart **I-2** (G4–G7) di tab segar.
6. Semua jalur "designed-but-skipped" di `testGateFallback` dihapus:
   situs tidak termuat / `#input-nama` tidak muncul / stub
   `requestFullscreen` tidak terpasang kini FAIL keras, bukan PASS-skip.
   G2 harus benar-benar teruji.
7. Salinan skrip yang diperbaiki juga diletakkan di staging copy
   (`~/workspace/.scratch-pijar-verify-from-zero/scripts/`) agar run
   memakai kondisi yang sama dengan run 3; tree utama menyimpan
   perbaikan yang sama.

**Perbaikan alur tes BEKERJA** — dibuktikan oleh run ini sendiri:
tab-tab segar memuat situs ketat dengan normal (recovery tab → G3
PASS; I-2 tab → G4–G7 PASS). Cacat alur tes run 3 SUDAH tertutup;
G3–G8 kini mencapai kode isolasi/PIN/laporan dan 5 dari 6 lolos.

## Akar FAIL run 4 — cacat PRODUK di relay (bukan alur tes, bukan lingkungan)

G2 dan G8 gagal dengan tanda yang sama: dokumen situs ketat tidak
pernah ter-render di iframe (`#input-nama` tidak muncul dalam 60 dtk;
di G8 seluruh `examState` null = elemen situs tidak ada sama sekali),
padahal `waitIframeUrl` menganggap situs termuat. Di saat yang sama,
console mencatat **2× `[v3] Failed to load resource: the server
responded with a status of 500 (Internal Server Error)`** — persis
2 kegagalan load di `ctxI` (tab G2 dan reload G8), sementara semua load
situs ketat lain di run ini (G1, recovery, I-2) sukses.

Bukti di log server staging (`/tmp/verify-from-zero-server.log`,
stdout PID 16235) — 4× error identik di route relay generik:

```
TypeError: Response constructor: Invalid response status code 304
    at L (.next/server/chunks/409.js:1:10496)
    at async k (.next/server/app/web/[...parts]/route.js:1:4723)
    at async g (.next/server/app/web/[...parts]/route.js:1:5726)
```

(baris log 225, 229, 320, 325; 2 di antaranya beralamat `...:10963` —
varian yang sama.)

Penjelasan: saat upstream menjawab **304 Not Modified** (revalidasi
bersyarat — reload browser dan sebagian load ulang mengirim validator
cache), handler `/web/[...parts]/route.ts` mencoba membangun
`new Response(body, { status: 304 })`. Konstruktor `Response` melarang
status null-body (101/204/205/304) → throw → Next.js mengembalikan
**500** ke browser → iframe menampilkan halaman error → tidak ada
`#input-nama`, tidak ada elemen situs (G8 null semua). Inilah yang
menjatuhkan G2 (load tab segar yang kebetulan terevalidasi) dan G8
(reload = revalidasi nyaris pasti). Sifatnya intermittent karena
bergantung pada apakah request itu kondisional — cocok dengan fakta
bahwa load-load lain di run yang sama lolos dengan 200.

Status bukti:

- Yang TERBUKTI rusak: penanganan upstream 304 di relay `/web/`
  (throw → 500). Ini cacat produk, bukan noise lingkungan dan bukan
  cacat alur tes.
- Yang TERBUKTI benar (baru di run ini): jalur isolasi v3 — 3 strike →
  `#screen-locked`, PIN salah ditolak, PIN 1234 membuka + trail
  mencatat, salin + unduh Supervisor Report — semua PASS (G3–G7).
- Yang BELUM teruji (bukan terbukti rusak): jalur fallback gate G2
  itu sendiri (`#err-fs` + `#btn-mulai-tanpa-fs` + trail "TANPA layar
  penuh") — tidak pernah mencapai stub karena load situsnya 500 duluan.
  Dan G8 sebagai klaim "isolasi tidak bertahan saat reload" — reload-nya
  sendiri 500, jadi klaimnya belum teruji; bukan terbukti bahwa isolasi
  bertahan.

## Yang tidak dijalankan (STOP)

- test-option-c.cjs (23), test-perf-bug.cjs (17), §4 HTTP, §5 E2E E1–E8.
- Skrip E2E §5 sudah disiapkan di `/tmp/verify-from-zero-e2e.cjs`
  (node --check OK) tapi TIDAK dijalankan, sesuai aturan STOP.

## Tindak lanjut yang diusulkan (untuk parent, bukan dieksekusi)

1. Perbaiki relay `/web/[...parts]/route.ts`: tangani upstream 304
   dengan benar (mis. teruskan 304 sebagai respons kosong yang valid,
   atau fetch ulang tanpa header kondisional) — JANGAN ubah tes untuk
   menutupi ini. Perlu otorisasi sebagai perubahan kode produk.
2. Setelah perbaikan, ulangi HANYA suite 6 di staging yang sama
   (port 3210, tanpa build ulang bila hanya route yang berubah —
   sesuaikan dengan prosedur; server staging masih hidup).
   G2 dan G8 adalah satu-satunya penahan; bila keduanya hijau,
   lanjutkan suite 7–8 + §4/§5.
3. Catatan: `VERIFY-FROM-ZERO-REPORT-3.md` tetap berlaku untuk run 3;
   laporan ini (REPORT-4) adalah hasil ulangan run 4. Keduanya belum
   masuk manifest — tambahkan ke Batch 6 saat finalisasi.
