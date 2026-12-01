# VERIFIKASI — Fitur "Link Apa Pun" (Generic Proxy /web/)

- **Tanggal:** 1 Des 2026, ~17:27–17:45 WIB
- **Verifier:** agen verifikasi independen (subagent). Tidak mengubah satu pun file source, tidak push.
- **Yang diverifikasi:** working copy `~/workspace/pijar-web-public` (belum ter-push; live masih versi lama tanpa fitur ini).
- **Staging:** `~/workspace/pijar-web-public-staging-anylink` — salinan bersih via rsync (kecuali `node_modules`, `.next`; diff terhadap repo utama bersih sebelum sync file perbaikan).
- **File yang disinkronkan ke staging setelah dua pembaruan parent (sesuai instruksi):**
  - `scripts/test-any-link.cjs` — versi perbaikan (target iframe terlihat, teks `<p>` example.com, wikipedia terima `www`, Google terima `/sorry/`, `routeStatus` body penuh).
  - `lib/proxy.ts` — versi perbaikan SRI (`stripIntegrityAttrs`, dipakai di kedua fungsi proxy).
  - `app/globals.css` — JUGA berubah di repo utama 10:35 WIB (tidak disebut di instruksi, tapi bagian dari change set yang sama): `.addr-input { font-size: 16px; }` (cegah auto-zoom iOS Safari saat address bar diketuk). Ikut disinkronkan agar staging = working copy saat ini; diff ketiga file terhadap repo utama = identik.
- **Catatan insiden:** saat mematikan server staging (`:3000`), perintah `pkill -f "next-server"` ikut mematikan server parent di `:3100`. Server parent sudah saya hidupkan lagi dengan perintah yang sama (`next start -p 3100` dari repo utama, build `.next` yang sama) dan terverifikasi merespons HTTP 200. Staging `:3000` dibiarkan mati setelah semua pengujian selesai.

## 1. Build (staging, setelah sync file perbaikan)

| Langkah | Hasil |
|---|---|
| `npm ci` | OK — `added 33 packages in 32s`, exit 0 |
| `npx tsc --noEmit` | OK — 0 error, exit 0 |
| `npm run build` | OK — exit 0, `✓ Compiled successfully`, `✓ Generating static pages (4/4)` |

Route `/web/[...parts]` hadir di output build (`ƒ /web/[...parts]`, 140 B). Semua route Pijar (`/pijar/*`, `/pijar-api/*`) tetap ada.

## 2. Suite baru — `scripts/test-any-link.cjs` (versi perbaikan): 22/24 LOLOS, 2 GAGAL

Semua check fitur inti LOLOS:

| Check | Hasil |
|---|---|
| Pijar login still renders via proxy | PASS |
| address bar has a clear placeholder (`Cari atau ketik alamat web`) | PASS |
| new tab focuses the address bar | PASS |
| new tab created a second iframe (tabs stay mounted) | PASS |
| new tab: https://example.com opens INSIDE the web | PASS |
| example.com served through /web/ relay (`/web/example.com/?__pijar_desktop=1`) | PASS |
| address bar shows example.com after navigation | PASS |
| web tab: desktop UA still spoofed inside generic page (Windows NT 10.0, Chrome/131) | PASS |
| bare domain wikipedia.org opens INSIDE the web | PASS |
| wikipedia.org served through /web/ relay (`/web/www.wikipedia.org/` — redirect upstream ke `www`, diterima test) | PASS |
| plain words open Google search INSIDE the web (halaman `/sorry/` Google diterima test) | PASS |
| back to Pijar login from a web tab (same tab) | PASS |
| address bar shows Pijar host again | PASS |
| menu opens before desktop toggle | PASS |
| menu closes after desktop toggle (was left open) | PASS |
| login form survives desktop toggle | PASS |
| hide: iframe height exactly equals viewport (1px fix) — 1280x720 | PASS |
| blocked host localhost returns 400 | PASS |
| blocked host 127.0.0.1 returns 400 | PASS |
| blocked host 10.0.0.1 returns 400 | PASS |
| route /web/example.com/ returns 200 | PASS |
| route /web/example.com/ body is example.com (no XFO leak) | PASS |

**2 check GAGAL — keduanya gerbang error, satu akar masalah (lihat §2.1):**

- `zero page errors in any run` — FAIL:
  `ReferenceError: solveSimpleChallenge is not defined` (3x, `[1280]`)
- `zero console errors caused by our changes` — FAIL:
  `Failed to find a valid digest in the 'integrity' attribute for resource 'http://localhost:3000/web/www.gstatic.com/recaptcha/releases/DqDoLJqJmjhqr0vRwNZ2MCHA/recaptcha__en.js' with computed SHA-384 integrity 'CHBvvlJmqjA6KchSHj10ShcxkaC4Agg+ZQP4rGR3c7BkBOdehItBJBR57OYFDJtW'. The resource has been blocked.` (3x)

Suite exit code 1. Untuk konteks: run yang sama pada kode + test LAMA (sebelum perbaikan) adalah **18/24** — perbaikan test + `stripIntegrityAttrs` memperbaiki 4 check, tapi kedua gerbang error ini tetap gagal dengan pesan yang persis sama.

### 2.1 Akar masalah: SRI yang di-set lewat JS, bukan lewat atribut HTML

Perbaikan `stripIntegrityAttrs` hanya menghapus atribut `integrity="..."` dari **teks HTML** (`lib/proxy.ts:152`, dipakai di `proxyToGenericHost:450` dan `proxyToUpstream:576`). Pada kasus yang gagal, hash integrity TIDAK ada di HTML — ia di-set lewat JavaScript saat runtime. Rantai bukti (semua diverifikasi langsung oleh verifier):

1. Proxy me-rewrite isi file JS, jadi byte-nya berubah: `recaptcha__en.js` langsung dari Google = 860.839 byte, lewat relay `/web/` = 860.750 byte (beda mulai karakter 366, baris 13). Contoh rewrite: `https://www.apache.org/licenses/LICENSE-2.0` → `/web/www.apache.org/licenses/LICENSE-2.0`, `https://support.google.com/recaptcha` → `/web/support.google.com/recaptcha`.
2. Hash SHA-384 byte relay = `CHBvvlJmqjA6KchSHj10ShcxkaC4Agg+ZQP4rGR3c7BkBOdehItBJBR57OYFDJtW` — persis sama dengan "computed SHA-384 integrity" di console error browser. Hash byte asli Google = `Zx8ijUQvi289DhK2tX/VDWxlUZSZu+HvV2ONyCK8kej9PeTMflozlh2lTMpxeTav`.
3. Halaman `/sorry/` Google memuat `enterprise.js` lewat relay. Isi file itu (relayed, 1.060 byte) memuat:
   `po.src='/web/www.gstatic.com/recaptcha/releases/DqDoLJqJmjhqr0vRwNZ2MCHA/recaptcha__en.js'; po.crossOrigin='anonymous'; po.integrity='sha384-Zx8ijUQvi289DhK2tX/VDWxlUZSZu+HvV2ONyCK8kej9PeTMflozlh2lTMpxeTav';`
   Jadi `enterprise.js` membuat elemen script recaptcha dan mengisi `.integrity` dengan hash byte ASLI Google — yang tidak cocok dengan byte hasil rewrite → browser memblokir script.
4. Probe Playwright atas halaman sorry yang dirender: elemen `SCRIPT src=/web/www.gstatic.com/recaptcha/releases/.../recaptcha__en.js integrity=sha384-Zx8ijUQvi289DhK2tX/VDWx…` ADA di live DOM, sementara raw HTML yang disajikan relay (diambil via `page.request`, tanpa eksekusi JS) TIDAK mengandung `integrity=` sama sekali dan TIDAK mengandung `recaptcha__en.js` (hanya `enterprise.js`). Artinya atribut itu murni ditambahkan JS saat runtime — `stripIntegrityAttrs` (HTML-only) tidak mungkin menghilangkannya.
5. Akibatnya `solveSimpleChallenge` (didefinisikan script recaptcha yang terblokir) tidak pernah terdefinisi, dan handler `onload` halaman sorry Google (`if(solveSimpleChallenge) {solveSimpleChallenge(0,0);}`) melempar `ReferenceError` — 3x, selaras dengan 3x error integrity (script dicoba 3x).

**Dampak:** cacat ini hanya teramati pada halaman bot-check Google (`/sorry/`, yang hanya muncul karena Google mem-flag IP egress datacenter VM ini). Di IP normal, pencarian Google mengembalikan hasil langsung tanpa recaptcha. Tapi cacatnya generik: halaman apa pun yang JS-nya mengeset `.integrity` pada subresource yang ikut di-rewrite proxy akan mengalami pemblokiran yang sama. Perbaikan yang mungkin (keputusan di tangan worker/parent): jangan rewrite body JS (sajikan byte-identik sehingga hash SRI tetap valid), atau netralkan assignment `.integrity=`/`setAttribute('integrity',…)` pada JS yang di-proxy, atau buat shim memblokir penyetelan integrity. Opsi lain: persempit gerbang error suite untuk mengecualikan error halaman sorry Google dengan alasan yang didokumentasikan — tapi itu menyembunyikan cacat generik di atas, jadi tidak saya rekomendasikan tanpa perbaikan.

## 3. Regresi — `scripts/test-stay-smooth-hide.cjs`

| Run | Kode | Hasil |
|---|---|---|
| Run 1 | Lama (sebelum sync perbaikan) | **62/62 ALL GREEN** (0 page error; 72 console error semuanya `ERR_TUNNEL_CONNECTION_FAILED`, noise egress sandbox yang sudah ada di gate sebelumnya) |
| Run 2 | Baru (setelah sync perbaikan) | **60/62** — 2 gagal: `desktop ON again: UA desktop Chrome restored` (UA terbaca HeadlessChrome asli) dan `hide/show: iframe NOT unmounted (marker survives)` (`marker=undefined`) |
| Run 3 (ulang, kode sama dengan Run 2) | Baru | **62/62 ALL GREEN** |

Diagnosis Run 2: kedua gagal itu dijelaskan satu reload iframe yang lambat setelah toggle desktop ON — cabang test "ON again" membaca UA segera setelah `waitFor` form (tanpa `sleep(1500)` seperti pada cabang OFF; `waitFor` langsung lolos karena form sudah ada di dokumen LAMA), lalu marker yang dipasang di window lama hilang saat reload selesai. Bukan regresi kode baru (perubahan baru — strip atribut integrity di HTML + `font-size: 16px` pada address bar — tidak punya mekanisme yang bisa menyebabkan reload lambat/penggantian window), dan tidak ter-reproduksi pada pengulangan dengan kode yang identik. Regresi dinyatakan **lolos**, dengan catatan test tersebut racy di titik itu.

## 4. Cek route-level dengan curl (server staging, build baru)

| Request | Hasil |
|---|---|
| `GET /web/example.com/` | 308 (normalisasi trailing slash Next.js) → **200**, `content-type: text/html; charset=utf-8`, **tanpa header `X-Frame-Options`**, body memuat `This domain is for use in documentation examples` |
| `GET /web/localhost/` | 308 → **400** `{"success":false,"message":"Host tidak diizinkan untuk dibuka lewat web ini."}` |
| `GET /web/127.0.0.1/` | 308 → **400**, pesan sama |
| `GET /web/10.0.0.1/` (tambahan) | 308 → **400**, pesan sama |
| `GET /pijar/portal/smaspergcikinijakarta/login` | **200**, 15.518 byte, shell login (`<title>Core Tribe Edu</title>` + shim; form dirender bundle JS saat runtime — kehadiran form terverifikasi oleh kedua suite Playwright) |

## 5. Catatan tambahan (minor, bukan penghalang)

- **Noise lingkungan (pre-existing, sama seperti gate sebelumnya):** 59–72 console error `net::ERR_TUNNEL_CONNECTION_FAILED` per run + beberapa `502`/`429` dari upstream — egress sandbox VM, bukan kode aplikasi. Google me-rate-limit IP ini (`429`, halaman `/sorry/`).
- **Efek samping rewrite URL yang agresif:** `rewriteGenericUrls` ikut me-rewrite URL di dalam `<!DOCTYPE …>` (mis. `http://www.w3.org/…` → `/web/W3C/…`) — tidak berbahaya untuk DOCTYPE, tapi menunjukkan rewrite tidak mengenal konteks.
- **Aset root-relative di halaman generik:** `<script src=/s.js>` di example.com di-resolve browser ke `/s.js` di origin aplikasi → middleware me-rewrite ke `/pijar/portal/s.js` → 404 dari Pijar (terlihat di log server staging). Bawaan desain relay (browser tidak tahu "root" situs yang di-relay adalah `/web/<host>/`); hanya berdampak pada aset root-relative halaman pihak ketiga, bukan pada konten utama.

## 6. Keputusan

**Staging BELUM siap di-push.** Alasan: suite `test-any-link.cjs` exit 1 (22/24) karena cacat nyata yang tersisa — SRI yang di-set lewat JS (`enterprise.js` Google) tidak tertangani `stripIntegrityAttrs` yang hanya bekerja pada HTML, sehingga recaptcha terblokir dan `solveSimpleChallenge is not defined` 3x pada halaman bot-check Google. Fitur inti link-apa-pun sendiri bekerja (example.com, wikipedia, pencarian Google, host terblokir, login Pijar, toggle desktop, hide-chrome — semua lolos), dan regresi stay/smooth/hide lolos 62/62. Yang dibutuhkan sebelum push: perbaiki lubang SRI-JS itu (opsi di §2.1), lalu jalankan ulang `test-any-link.cjs` sampai 24/24.

**Kebersihan verifikasi:** tidak ada file source di repo utama yang saya ubah (satu-satunya penulisan di repo utama adalah laporan ini); `research/` tidak disentuh; tidak ada push; tidak ada kredensial yang dipakai/diisi; tidak ada pembelian/biaya.
