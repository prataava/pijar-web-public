# VERIFY-FROM-ZERO — Laporan hasil RUN 5 (perbaikan relay 304 + ulangi suite 6 — STOP di G2)

- Tanggal/jam (WIB): 2 Des 2026, ~06:12–06:20 WIB (deadline user 07:00 WIB)
- Agen: subagent perbaikan bug relay 304 + ulangi suite 6 (depth 2)
- Tree yang diuji: `~/workspace/pijar-web-public` (tanpa `.git`); staging
  `~/workspace/.scratch-pijar-verify-from-zero`, port **3210**, server
  `next-server` PID **19445** (baru, ganti PID 16235) — MASIH HIDUP,
  `GET / -> 200`. Server lama port 3230 (PID 15474) tidak disentuh.
- Yang dijalankan di run ini: perbaikan relay 304 → rebuild staging →
  restart server 3210 → HANYA suite 6 (`test-fake-all-detect.cjs`).

## Keputusan: GAGAL — STOP di suite 6 (G2)

Gate TIDAK hijau. **Jangan push.** Suite 7 (option-c), suite 8
(perf-bug), §4 HTTP, §5 E2E E1–E8 TIDAK dijalankan, sesuai aturan
satu FAIL = STOP.

## Perbaikan relay 304 (dilakukan run ini)

**File yang diubah — HANYA `lib/proxy.ts`** (fungsi `proxyToGenericHost`).
`app/web/[...parts]/route.ts` TIDAK diubah (isinya hanya delegasi ke
`proxyToGenericHost`; cacatnya ada di implementasi bersama itu). Shim
dan `research/` tidak disentuh.

Akar cacat (terbukti run 4): upstream menjawab 304 → kode jatuh ke
`readCapped` → `new Response(buf, { status: 304 })`. Konstruktor
`Response` melarang status null-body (101/204/205/304) dengan body
apa pun — bahkan `Uint8Array` kosong — sehingga throw
`TypeError: Response constructor: Invalid response status code 304` →
Next.js balas 500. Dikonfirmasi langsung di Node run ini: empty-buf 304
THROWS, null-body 304 OK.

Perbaikan (disisipkan sebelum `readCapped` di `proxyToGenericHost`,
meniru penanganan yang sudah benar di `proxyToUpstream`):

```ts
if (upstream.status === 304 || upstream.status === 204 || upstream.status === 205) {
  try { await upstream.body?.cancel(); } catch { /* ignore */ }
  return new Response(null, { status: upstream.status, headers: resHeaders });
}
```

304 diteruskan sebagai respons kosong yang valid; ETag /
Last-Modified / Cache-Control tetap ada di `resHeaders`, jadi browser
memakai cached copy-nya — itulah arti 304. Tidak ada fetch ulang tanpa
header kondisional (tidak perlu: 304 yang diteruskan sudah benar).

**sha256 sesudah perbaikan (untuk manifest sebelum push):**

| File | sha256 |
|---|---|
| `lib/proxy.ts` (BERUBAH) | `1af1f96c8e7367338718655f8c1410597bc05422bb08081cdd49b18af5049c5d` |
| `app/web/[...parts]/route.ts` (tidak berubah) | `e0ed8bea65604ccb74eaee758160ba361818d3c469133bfe83a4596b920f518b` |

**Bukti perbaikan bekerja (level HTTP, sebelum suite):**

- `curl` kondisional ke relay (`If-None-Match` dari ETag respons
  pertama) → `HTTP/1.1 304 Not Modified` diteruskan, bukan 500.
- Log server baru (`/tmp/verify-from-zero-server-5.log`): **0×**
  `Invalid response status code 304`, 0 TypeError. (Run 4: 4×.)
  Server log juga mencatat `[pijar-proxy] GET /smaspergcikinijakarta/login -> 304`
  — relay Pijar memang sudah menangani 304 dengan benar sejak awal.

**Rebuild + restart staging:**

- `lib/proxy.ts` hasil perbaikan disalin ke staging copy (sha identik),
  `npm run build` di staging: **EXIT 0** (log
  `/tmp/verify-from-zero-rebuild-5.log`).
- Server lama **hanya PID 16235 yang di-kill** (tanpa pkill lebar);
  port 3210 dikonfirmasi bebas, lalu `next start -p 3210` dimulai ulang.
  **PID baru: 19445**, `Ready in 1114ms`, `GET / -> 200`.

## Hasil suite 6 (run 5): 50/51 — 1 FAIL (G2)

Log: `/tmp/verify-from-zero-test-fake-all-detect-run5.log`
(`SUITE6-EXIT: 1`).

Total 51 (bukan 52 seperti run 4): cek `[I-g2recover]` tidak berjalan
di run ini — recovery tab itu hanya dieksekusi bila G2 gagal di load,
dan di run 5 G2 berhasil load. Bukan cek yang hilang; total runtime
kini 51.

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
| I: G1 | PASS (fs gate opsi (c)) |
| I: **G2** | **FAIL** — lihat bawah (bukan 304) |
| I: G3 | PASS (isolasi 3 strike) |
| I: **G8** | **PASS — PERBAIKAN 304 TERBUKTI**: reload menunjukkan start screen segar (`#input-nama` visible, `#screen-locked` hidden) |
| I: G4 | PASS (PIN salah ditolak) |
| I: G5 | PASS (PIN 1234 + trail) |
| I: G6 | PASS (salin laporan) |
| I: G7 | PASS (unduh laporan) |
| Console/page errors | 0 page error; 10 console error (semua `ERR_TUNNEL_CONNECTION_FAILED` noise, **0× HTTP 500** — run 4 mencatat 2× HTTP 500) — cek "zero console errors caused by our changes" PASS |

## Akar FAIL run 5 — G2: pembacaan trail, bukan perilaku fallback

Detail FAIL:

```
FAIL  G2. gate fallback: ... — fallbackSeen=true examRunning=true
pill=Percobaan diblokir: 0 / 3 trail="[object Object] | [object Object]"
```

**Perilaku yang diuji G2 itu sendiri LOLOS:** fallback terlihat
(`fallbackSeen=true`), klik `#btn-mulai-tanpa-fs` memulai ujian
(`examRunning=true`), pill 0/3. Yang gagal adalah **assert tambahan
di dalam cek G2**: trail harus mencatat "Dimulai TANPA layar penuh".

Penyebabnya (dari kode tes, `scripts/test-fake-all-detect.cjs`
baris 462–474): mid-exam, trail dibaca dari global `state.trail` situs
ketat via `state.trail.join(" | ")`. Di situs v3, entri `state.trail`
adalah **OBJEK** (bukan string), sehingga `join` menghasilkan
`"[object Object] | [object Object]"` dan
`includes("TANPA layar penuh")` false → hard fail. Di run 4 cek ini
tidak pernah tercapai (situs tidak termuat karena 500), jadi cacat
baca ini baru terlihat sekarang. Sebagai pembanding: G5 membaca trail
dari DOM `#r-trail-list li` (textContent) dan berhasil menampilkan
teks trail lengkap — render DOM-nya benar.

**Penilaian:** ini tampak seperti **artefak pembacaan tes** (asumsi
`state.trail` berisi string sudah tidak berlaku di situs v3), BUKAN
cacat produk relay/shim — situs ketat adalah harness uji pihak ketiga;
kode kita tidak membentuk isi `state.trail`. Namun dari run ini saja
**belum terbukti** apakah catatan "Dimulai TANPA layar penuh" benar
ada di dalam objek trail tersebut (perlu membaca field teks tiap
entri, mis. `e.text`/`e.message`, atau `JSON.stringify`). Perlu
keputusan parent: perbaiki pembacaan trail di tes lalu ulangi suite 6,
atau verifikasi isi trail dengan cara lain. Saya TIDAK mengubah tes di
run ini (di luar lingkup tugas + aturan STOP).

## Yang tidak dijalankan (STOP)

- test-option-c.cjs (23), test-perf-bug.cjs (17), §4 HTTP, §5 E2E E1–E8.
- Skrip E2E §5 masih ada di `/tmp/verify-from-zero-e2e.cjs` (tidak
  dijalankan).

## Status akhir

- **SIAP PUSH: TIDAK.** Satu-satunya penahan kini G2 (pembacaan trail),
  setelah G8 — penahan run 4 — hijau berkat perbaikan 304.
- Total gate akhir: **belum ada** (suite 6 belum hijau; suite 7–8 +
  §4/§5 belum berjalan).
- Staging port 3210 (PID 19445) masih hidup dengan kode baru — siap
  untuk ulangan suite 6 berikutnya tanpa rebuild bila hanya tes yang
  berubah.
- `VERIFY-FROM-ZERO-REPORT-3.md` / `REPORT-4.md` tetap berlaku untuk
  run 3/4. Laporan ini (REPORT-5) + REPORT-4 belum masuk manifest —
  tambahkan ke Batch 6 saat finalisasi, beserta sha baru `lib/proxy.ts`
  di atas.
