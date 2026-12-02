# VERIFY-FROM-ZERO — Laporan hasil RUN 9 (§5 E2E diulang sesudah perbaikan bug skrip — 16/16 HIJAU, GATE LENGKAP)

- Agen: subagent perbaikan skrip E2E §5 + ulangi §5 (depth 2)
- Tree yang diuji: `~/workspace/pijar-web-public` (kode produk TIDAK diubah);
  staging port **3210**, server `next-server` PID **19445** (sama seperti
  run 5–8 — TIDAK di-restart, tanpa build ulang) — MASIH HIDUP,
  `GET / -> 200`. Server lama port 3230 (PID 15474) tidak disentuh.
- Deadline tugas 07:00 WIB — selesai ~06:33 WIB (run §5: 88 dtk).

## Keputusan: SIAP PUSH — gate verifikasi-dari-nol LENGKAP dan HIJAU

**§5 E2E 16/16 ALL GREEN (E1–E8), exit 0.** Tidak ada push dilakukan
(perintah tugas: jangan push — keputusan push di tangan parent).
Tidak ada pkill, `research/` tidak disentuh.

## Perbaikan skrip (HANYA `/tmp/verify-from-zero-e2e.cjs`, kode produk TIDAK diubah)

Akar FATAL run 8 (terbukti log `/tmp/verify-from-zero-e2e-run8.log`):
`FrameLocator` tidak punya `.evaluate()`; TypeError terlempar sinkron
sebelum `.catch()` menempel.

Perbaikan: `frameLocator(...).evaluate(...)` → 
`frameLocator(...).locator("body").evaluate(...)` (evaluate berjalan
dalam konteks frame yang sama — `window` tetap window iframe).
**Tidak ada asersi atau ambang yang diubah** — diff hanya menyisipkan
`.locator("body")` di 7 baris.

| sha256 skrip E2E | |
|---|---|
| Sebelum perbaikan (backup `/tmp/verify-from-zero-e2e.cjs.bak-run8`) | `a00e247e24ae70e6614f877d9eb1067887e43ab5668b2c7e88e0868082a6920e` |
| Sesudah perbaikan | `e826f7127fe9274feb7acb23738b3fd82d2bdbfc922d2c14cd27ce8939e537d8` |

`node --check` OK. `grep` sesudah perbaikan: 0 sisa
`FrameLocator.evaluate`.

### Catatan perluasan cakupan (transparansi penuh)

Tugas menyebut baris 213 & 238. Saat memverifikasi pola bug saya
menemukan **5 call-site lain dengan bug kelas yang persis sama** di
E7/E8 — baris 400, 416, 434 (`pageD.frameLocator(...).evaluate(...)`,
marker `__e7marker`) dan 450, 460 (`pageE8...`, marker `__e8marker`).
Semuanya diperbaiki dengan cara mekanis yang sama (tanpa mengubah
asersi). Tanpa perbaikan ini run akan FATAL lagi di E7 dengan
TypeError identik — jadi §5 tidak mungkin lengkap hanya dengan 2
baris. Perluasan ini tetap dalam keputusan koordinator ("koreksi bug
skrip, bukan pelemahan asersi").

Yang TIDAK ikut diubah (sudah benar): `strictFrame(page)` mengembalikan
`Frame` asli (`page.frames().find(...)`), jadi `.evaluate()` di baris
66 (`examState`), 364, 376, 378, 381 (E6) adalah API yang valid.

## Hasil §5 E2E (run 9): 16/16 ALL GREEN

Log: `/tmp/verify-from-zero-e2e-run9.log`
(`[e2e] 16/16 checks passed, 0 failed.`, `[e2e] ALL GREEN`, `EXIT=0`).

- **E1 PASS** — form login Pijar tampil (username + password)
- **E1 PASS** — copy/paste round-trip username pulih `'ujianti'`
  (`value="ujianti"`)
- **E2 PASS** — artikel Wikipedia termuat di dalam web (`#firstHeading`);
  switcher 2 baris (`Login Pijar`, `en.wikipedia.org`)
- **E2 PASS** — kembali ke tab Pijar: login tetap tampil, username
  tetap `'ujianti'` (no reload)
- **E2 PASS** — kembali ke tab Wikipedia: artikel tetap tampil, scroll
  terjaga (`headingVisible=true scrollY before=0 after=0`) — lihat
  catatan kejujuran #1 di bawah
- **E3 PASS** — desktop mode ON default di 360 px
  (`aria-pressed=true badge=true docScrollWidth=360
  transform=matrix(0.28125, 0, 0, 0.28125, 0, 0) stageW=360
  iframeW=360 innerW=1280`)
- **E4 PASS** — strict exam mulai di 360 px desktop (pill `0 / 3`)
- **E4 PASS** — sesudah ~8 dtk tinggalkan tab + soak ≥25 dtk: exam jalan,
  pill `0 / 3`, chip `Ukuran layar: stabil`, drift W=0 H=0,
  timer `14:56 -> 14:30`, `blocked=false`, `fullscreenElement=true`
- **E5 PASS** — shortcuts (Ctrl+C/V/F, F12, Ctrl+Shift+I, PrintScreen,
  Ctrl+P/U, Ctrl+T): pill tetap `0 / 3`, exam jalan, URL tetap staging
- **E6 PASS** — drag-select + Ctrl+C mengisi clipboard dengan teks soal
  asli (`selected=33 chars`, clip `"asil dari 15% × 240 + 3²
  adalah …"`), pill `0 / 3`, exam jalan
- **E7 PASS** — hide-chrome: toolbar hilang, FAB muncul, iframe isi
  viewport (`iframeH=720 viewportH=720`), marker `e7-alive` (iframe
  tidak di-unmount), `loginUser="ujianti"`
- **E7 PASS** — restore via FAB: toolbar kembali, FAB hilang, marker
  `e7-alive`
- **E8 PASS** — fresh strict exam mulai (pill `0 / 3`)
- **E8 PASS** — sesudah ~6 dtk tinggalkan tab + kembali: exam jalan,
  pill `0 / 3`, timer `14:56 -> 14:49`, marker `e8-alive` (no reload)
- **Final PASS** — 0 page error dalam sesi E2E
- **Final PASS** — 0 console error yang disebabkan perubahan kita

### Catatan kejujuran (bukan FAIL — asersi lolos persis seperti ditulis skrip)

1. **E2 scroll marker lemah: `scrollY before=0 after=0`.**
   `window.scrollTo(0, 300)` di dalam frame Wikipedia tidak menggerakkan
   halaman (kemungkinan `scroll-behavior: smooth` di Wikipedia — baca
   `scrollY` langsung sesudah `scrollTo` masih 0). Asersi skrip
   (`scrollY2 === scrollY1` + heading terlihat) LOLOS, tetapi bukti
   "scroll 300 px terjaga" menjadi trivial (0 = 0). Bukti no-refresh
   yang kuat tetap ada: tab Pijar kembali dengan username `'ujianti'`
   utuh + heading Wikipedia tetap terlihat sesudah bolak-balik tab.
   Bila parent ingin marker scroll yang benar-benar membuktikan,
   perbaikan skrip lanjutan (mis. tunggu sesudah scroll / baca
   `document.scrollingElement.scrollTop`) diperlukan — itu di luar
   mandat run ini.
2. **28 console error, 0 page error.** Semuanya
   `net::ERR_TUNNEL_CONNECTION_FAILED` (27×, resource eksternal gagal
   lewat tunnel/proxy sandbox) + 1× `405 (Method Not Allowed)`.
   Tidak satu pun cocok dengan filter "our changes" skrip
   (visibility/userAgent/shim/relay/dll), jadi cek final skrip PASS
   dan noise ini diklasifikasikan skrip sebagai pre-existing/upstream.
   Sama polanya dengan noise run 8 (suite 7).
3. **E7 `iframeH=720` vs `viewportH=720`.** Cek skrip mengizinkan
   `|iframeH − (viewportH−1)| ≤ 1` (label cek menyebut 719 vs 720);
   720 berada dalam toleransi — PASS.

## Total gate akhir

| Bagian | Hasil |
|---|---|
| Suite 1 anti-detect (51) | **51/51 PASS** |
| Suite 2 proxy-audit (47) | **47/47 PASS** |
| Suite 3 any-link (24) | **24/24 PASS** |
| Suite 4 stay-smooth-hide (62) | **62/62 PASS** |
| Suite 5 desktop-scale (50) | **50/50 PASS** |
| Suite 6 fake-all-detect v3 (51) | **51/51 PASS** (run 6) |
| Suite 7 option-c (23) | **23/23 PASS** (run 9) |
| Suite 8 perf-bug (17) | **17/17 PASS** (run 8) |
| **Subtotal suite 1–8** | **325/325 PASS** |
| §4 HTTP | **LOLOS** (`GET / -> 200`, `GET /shim.js -> 200`, HTML login 1.065 B) |
| §5 E2E E1–E8 | **16/16 PASS — ALL GREEN** (run 9, exit 0) |
| **TOTAL GATE** | **325/325 + §4 LOLOS + §5 16/16 — LENGKAP** |

Catatan hitung: 325 = 51+47+24+62+50+51+23+17 (total runtime aktual;
selisih 324 di REPORT-3 sudah tertutup sejak suite 6 run 6 = 51/51).

## Status akhir

- **SIAP PUSH: YA.** Seluruh gate verifikasi-dari-nol kini hijau:
  325/325 suite + §4 + §5 16/16. Satu-satunya hal yang belum
  dilakukan adalah push itu sendiri (sengaja tidak dilakukan —
  tugas ini melarang push; menunggu keputusan/eksekusi parent).
- Staging port 3210 (PID 19445) masih hidup dengan kode yang sama.
- Laporan REPORT-4/REPORT-5/REPORT-6/REPORT-7/REPORT-8/REPORT-9
  belum masuk manifest — tambahkan ke Batch 6 saat finalisasi.
