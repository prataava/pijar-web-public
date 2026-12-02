# GATE REPORT — Terjemah Paksa di Tempat (Translate In-Place)

**Tanggal gate:** 2 Des 2026, ~19:05–19:35 WIB
**Repo:** `prataava/pijar-web-public` (lokal `~/workspace/pijar-web-public/`, base commit `72635686`)
**Staging:** `next start` port 3107 (PID wrapper 8773, child `next-server` 8787 — keduanya sudah dimatikan by PID; server DOWN setelah gate)
**Keputusan gate: LULUS DENGAN CATATAN** — semua pemeriksaan fungsional lolos; jalur sukses terjemahan nyata (teks benar-benar berubah jadi Indonesia) **belum bisa dibuktikan dari staging** dan wajib diverifikasi live pasca-push (lihat §5).

Tidak ada kode diubah oleh gate. Satu-satunya artefak build yang ter-regenerate adalah `.next/` (gitignored) dan `lib/bridge-shim.min.ts` (deterministik — hash tetap `43e1b2b7d0b0`, MARKERS 32/32).

---

## 1. Yang dibangun (oleh 3 agen paralel, diverifikasi gate)

Fitur **#4 Terjemah** — teks Inggris → Indonesia, tanpa key, tanpa biaya:

- **(a) Terjemah seleksi:** gelembung seleksi kini punya tombol ke-3 **"Terjemah"** (`data-testid="gsel-translate"`, di samping "G Cari di Google" dan "Salin"). Ketuk → sheet yang sama (`.gsheet`) dibuka dalam **mode translate**: teks asli (kecil, abu-abu) + terjemahan + tombol "Salin terjemahan" + footer "Diterjemahkan oleh …". Gagal → blok error + tombol "Coba lagi".
- **(b) Terjemah seluruh halaman paksa di tempat:** menu ⋮ → **"Terjemah halaman"** (`data-testid="translate-page-toggle"`, toggle per-tab, `aria-pressed` + `menu-check`). Shim mengganti `nodeValue` text node langsung di layar yang sama; teks asli disimpan di `WeakMap` dan kembali utuh saat toggle dimatikan. Batch 20 item / ≤5.000 karakter, cache klien per-teks, restore otomatis bila upstream gagal total (halaman tidak diubah).
- **Rute API baru `POST /api/translate`** (`app/api/translate/route.ts`): body `{texts: string[1..50], target: "id", source?: "auto"|"en"}`; tiap item ≤500 karakter, total ≤8.000 karakter; cache in-memory 1 jam (maks 500 entri); rate-limit 30 req/menit/IP → 429; timeout 8 dtk/percobaan; respons selalu `Cache-Control: no-store`; pesan validasi Bahasa Indonesia.
- **Shim §12 baru** (`lib/bridge-shim.ts` ~baris 2167–2400): `__trCollect()` (TreeWalker `SHOW_TEXT`, lewati SCRIPT/STYLE/NOSCRIPT/TEXTAREA, `contenteditable`, node kosong), `__trApply()`, `__trRestore()`, `WeakMap` teks asli, MutationObserver re-apply terpisah, pesan `pijar-translate` (collect/apply/restore) + `pijar-translate-collect` + `pijar-translate-state`. `scripts/minify-shim.cjs` MARKERS 32/32; `lib/bridge-shim.min.ts` ter-regenerate, hash **baru `43e1b2b7d0b0`** (sebelumnya `2b06b816a77c`).
- **`middleware.ts` +1 baris:** `pathname === "/api/translate"` di daftar early-return (tanpa ini request di-rewrite ke `/pijar/portal/api/translate` dan sheet menerima HTML).
- **`app/globals.css`:** style sheet terjemahan (`.gsheet-translation`, `.gsheet-tr-*`).

## 2. Mesin + rantai fallback

| Urutan | Mesin | Status terbukti |
|---|---|---|
| 1 — utama | Google Translate gratis `translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=id&dt=t` (chunk ≤1500 karakter, parse `data[0][i][0]`, deteksi `data[2]`; teks yang terdeteksi `id` dilewati/`skipped`) | ✅ 5/5 benar via relay Vercel pada investigasi ~19:00 WIB — **namun saat gate (~19:15–19:30 WIB) endpoint ini mengembalikan HTTP 429 "Sorry..." dari egress Vercel juga** (lihat §5). Bukan kegagalan gate: fallback menanganinya. |
| 2 — cadangan | MyMemory `api.mymemory.translated.net/get?q=…&langpair=en\|id` (chunk ≤500 karakter, parse `responseData.translatedText`; 429 / `quotaFinished` / "MYMEMORY WARNING" = gagal) | ✅ **3/3 benar via relay LIVE saat gate** (lihat §5). |
| 3 — akhir | Per item: kembalikan teks asli + `failed: true` (halaman/seleksi tidak pernah dikosongkan). Gagal total → `status: "error"` + pesan "Terjemahan gagal — layanan terjemahan tidak dapat dihubungi. Teks asli ditampilkan." | ✅ Terbukti di staging (semua POST valid mengembalikan `failed: true` + teks asli, HTTP 200). |

Tidak dipakai: LibreTranslate (resmi wajib key; semua instance komunitas mati), Lingva (503/Cloudflare), `client=webapp` (403), `translate.google.com/m` (302), DeepL/Google Cloud (butuh key). Detail lengkap: `/tmp/translate-investigation.md`, `/tmp/translate-code-map.md`.

## 3. Hasil gate — typecheck & build

| Pemeriksaan | Hasil |
|---|---|
| `npx tsc --noEmit` (setelah `rm -rf .next`) | **0 error** |
| `npm run build` | **OK** (prebuild: `minify-shim` 106694 → 34884 chars, hash `43e1b2b7d0b0`, markers 32/32; `next build` compiled 12,6 dtk, 5/5 static pages) |
| Rute (dari output build) | `/` (16,4 kB), `/_not-found`, **`ƒ /api/translate`**, `ƒ /api/gsearch`, `ƒ /pijar-api/[service]/[[...path]]`, `ƒ /pijar/api/[[...path]]`, `ƒ /pijar/auth/[[...path]]`, `ƒ /pijar/common/[[...path]]`, `ƒ /pijar/portal/[[...path]]`, `ƒ /pijar/student/[[...path]]`, `○ /shim.js`, `ƒ /web/[...parts]`; Middleware 34,5 kB |

## 4. Hasil gate — smoke HTTP staging (port 3107)

| # | Pemeriksaan | Hasil |
|---|---|---|
| 1 | `GET /` | **200** |
| 2 | `POST /api/translate` `{texts: []}` | **400** — "Tidak ada teks untuk diterjemahkan. Kirim texts berisi 1–50 teks." |
| 3 | `POST /api/translate` item 501 karakter | **400** — "Ada teks yang terlalu panjang (maks. 500 karakter per teks)." |
| 4 | `POST /api/translate` `target: "en"` | **400** — 'Target terjemahan hanya mendukung "id" (Bahasa Indonesia).' |
| 5 | `GET /api/translate` | **405** |
| 6 | `GET /shim.js` | **200**, header `x-shim-hash: 43e1b2b7d0b0` ✅; shim ter-inject di halaman relay (`<script src="/shim.js?v=43e1b2b7d0b0">`) |
| 7 | Login relay `GET /pijar/portal/smaspergcikinijakarta/login` | **200, 1.065 byte** (juga 200 dengan `?__pijar_desktop=1`) |
| 8 | `GET /web/example.com` | **200** |
| 9 | Exam shell `GET /pijar-api/exam/cbt/6b0e5bead09613c7ebf11f07` | **200** |
| 10 | SSRF `GET /web/localhost/` | **400** — "Host tidak diizinkan untuk dibuka lewat web ini." |
| 11 | `POST /api/translate` valid (1 kalimat fotosintesis) | **200**, `status: "error"`, `translations[0].failed: true`, `translated` = teks asli — **fallback bekerja persis seperti yang diharapkan dari staging** (IP VM diblokir gtx 429 + kuota MyMemory IP VM habis). Bukan kegagalan gate. |
| 12 | Rate-limit: 31× POST berurutan | **30× 200, request ke-31 → 429** "Terlalu banyak permintaan terjemahan. Coba lagi sebentar lagi." ✅ |

## 5. Hasil gate — bukti terjemahan nyata (PENTING — baca ini)

**Staging tidak bisa membuktikan kualitas terjemahan** (butir 11 di atas — diharapkan, sesuai pengarahan gate). Bukti nyata diambil lewat **relay LIVE** (`https://siswa-pijarsekolah.vercel.app/web/…`):

- **Google gtx via relay LIVE saat gate: GAGAL — HTTP 429 halaman "Sorry..."** (3 kalimat uji + 1 retry setelah jeda 20 dtk, semua 429). Ini **berubah** dibanding investigasi ~19:00 WIB yang membuktikan 5/5 benar dari egress Vercel. Kemungkinan besar rate-limit sementara Google terhadap IP egress Vercel yang dipakai bersama (burst 30 request saat investigasi + pengujian ulang) — bukan bukti pemblokiran permanen — tapi **tidak bisa dipastikan dari sini**. Kode sudah menangani ini: respons "Sorry" / non-200 → fallback.
- **MyMemory via relay LIVE saat gate: BERHASIL 3/3, kualitas benar:**
  1. "Photosynthesis is the process by which green plants convert sunlight into energy." → *"Fotosintesis adalah proses di mana tumbuhan hijau mengubah cahaya matahari menjadi energi."* (match 0.85, `quotaFinished: false`)
  2. "The mitochondria is known as the powerhouse of the cell." → *"Mitokondria dikenal sebagai pusat energi sel."* (match 0.85)
  3. "Please submit your assignment before Friday." → *"Harap kirimkan tugas Anda sebelum hari Jumat."* (match 0.85)
- **Implikasi:** pasca-push, `/api/translate` di Vercel akan memanggil gtx dari egress Vercel — bila gtx masih 429 saat itu, MyMemory (terbukti hidup + benar saat gate) yang melayani terjemahan. Jadi terjemahan nyata pasca-push **diharapkan jalan via fallback**, tapi **bukti end-to-end lewat `/api/translate` yang sudah di-deploy baru bisa didapat PASCA-PUSH** — verifikasi live setelah deploy wajib (POST `/api/translate` di `siswa-pijarsekolah.vercel.app` + cek seleksi dan terjemah halaman di browser). Bila gtx pulih, jalur utama kembali aktif otomatis (cache 1 jam — hasil gagal TIDAK di-cache, jadi percobaan berikut langsung mencoba lagi).

Catatan implementasi yang relevan: rute memanggil provider **langsung** (server-side fetch dari Vercel), bukan lewat path relay `/web/…` — jadi yang menentukan adalah IP egress server Vercel itu sendiri, sama seperti yang diuji lewat relay live di atas.

## 6. Hasil gate — E2E Playwright staging (tanpa login/kredensial)

Tooling: `playwright-core` 1.55.0 (diinstal di `/tmp/pw-gate`, di luar repo) + Chromium cache `~/.cache/ms-playwright/chromium-1255`. Dua konteks: **Mobile Pixel 5** (393×851, touch) dan **Desktop 1280×800**. Skrip: `/tmp/pw-gate/e2e.cjs`.

**Ringkasan: 22/24 PASS** pada run ke-2 (run ke-1: 16/24 — 6 gagalnya murni bug skrip uji: tombol Go sengaja `display:none` di HP dan menu hanya tertutup via klik overlay, bukan Escape; sudah diperbaiki di skrip, bukan di kode produk).

| # | Pemeriksaan | Mobile | Desktop |
|---|---|---|---|
| 1 | Pijar login termuat (form "Masuk", "Nomor Peserta/Email/No. Telp", "Login dengan Google/Belajar.id") | ⚠️ FAIL di skrip (baca `innerText` sebelum SPA render) — **lolos pada uji ulang terarah** (`text=Masuk` muncul, teks lengkap terbaca) | sama — lolos pada uji ulang |
| 2 | Address-bar `example.com` | ✅ PASS | ✅ PASS |
| 3 | Seleksi teks Inggris → gelembung muncul, tombol **"Terjemah"** ada | ✅ PASS | ✅ PASS |
| 4 | Ketuk "Terjemah" → sheet terbuka **mode translate** (bukan mode search) | ✅ PASS — sheet error "Terjemahan gagal — layanan terjemahan tidak dapat dihubungi. Teks asli ditampilkan." + tombol "Coba lagi" (hasil fallback staging yang diharapkan) | ✅ PASS — sama |
| 5 | Regresi: sheet pencarian `/api/gsearch` | ✅ PASS — **6 hasil** | ✅ PASS — 6 hasil |
| 6 | Menu → "Terjemah halaman" ON | ✅ PASS — toast "Terjemahan gagal — halaman tidak diubah", **paragraf TIDAK berubah** (teks Inggris utuh) | ✅ PASS — sama |
| 7 | Toggle OFF → teks asli kembali | ✅ PASS (paragraf tetap asli; catatan toast di §7) | ✅ PASS |
| 8 | Reload dengan mode halaman aktif → tab pulih, tanpa crash | ✅ PASS, 0 pageerror | ✅ PASS, 0 pageerror |
| 9 | Navigasi (address bar → example.org) dengan terjemah aktif → re-collect, tanpa crash | ✅ PASS, 0 pageerror | ✅ PASS, 0 pageerror |
| 10 | Hide-Chrome + FAB restore | ✅ PASS | ✅ PASS |
| 11 | Toggle Situs desktop (badge DESKTOP hilang/muncul) | ✅ PASS | ✅ PASS |
| 12 | **0 pageerror (JS exception)** sepanjang semua alur | ✅ PASS — bersih | ✅ PASS — bersih |

Catatan soal contoh uji: `example.com` saat ini **tidak lagi punya `<h1>`** (hanya satu `<p>` + `<script src=/s.js>`) — skrip E2E memakai `<p>` sebagai canary. Navigasi in-frame via klik link tidak mungkin (tidak ada `<a>` di halaman itu), jadi uji navigasi memakai address bar → `example.org`.

## 7. Batasan jujur + observasi (bukan blocker)

1. **Jalur sukses terjemahan in-place belum terbukti end-to-end.** Semua alur UI (gelembung → sheet, toggle → collect → upaya terjemah → restore) terbukti jalan, tapi dari staging upstream selalu gagal sehingga yang teramati adalah jalur gagal yang benar (toast + halaman tidak berubah + sheet error + "Coba lagi"). **Verifikasi live pasca-push wajib:** (a) `POST /api/translate` di domain live mengembalikan terjemahan nyata, (b) seleksi Inggris → sheet menampilkan terjemahan Indonesia, (c) "Terjemah halaman" benar-benar mengganti teks di layar + toggle mengembalikan teks asli, (d) re-collect setelah navigasi SPA Pijar.
2. **Google gtx sedang 429 dari egress Vercel saat gate** (padahal 5/5 OK ~30 menit sebelumnya). Bila ini pemblokiran yang menetap, semua terjemahan akan bergantung pada kuota anonim MyMemory per IP egress Vercel (shared — bisa habis sewaktu-waktu; investigasi mencatat opsi `de=email` MyMemory 50.000 karakter/hari, tapi itu butuh keputusan email siapa). Pantau pasca-push: bila `source` respons didominasi `mymemory` dan sering `failed`, itu sinyalnya.
3. **Perilaku auto-mati saat gagal total (by design, bukan bug):** bila satu batch gagal total, runner me-restore halaman, menonaktifkan mode terjemah (`enabled: false`), dan toast "Terjemahan gagal — halaman tidak diubah". Akibatnya toggle berikutnya adalah ON lagi, bukan OFF — skrip E2E sempat membaca toast "Menerjemahkan halaman…" pada langkah OFF karena state sudah auto-mati. Fungsional benar; hanya perlu dipahami saat menguji manual.
4. **Terjemah halaman belum diuji di halaman Pijar portal / exam** (hanya example.com/example.org). Di halaman exam, teks soal ikut terganti dan SPA exam me-render ulang teks — perilaku re-apply observer di sana belum teruji. (Pertanyaan terbuka dari peta kode: apakah fitur ini boleh aktif di halaman exam — belum diputuskan.)
5. **Observasi pra-ada, bukan dari fitur ini (tidak menghalangi gate):**
   - `GET /s.js` → 404: `<script src=/s.js>` milik example.com diminta root-relative dan tidak ter-relay. Sudah ada sebelum fitur ini.
   - Console browser mencatat `requestfailed` + 404 sesekali untuk URL login relay (`/pijar/portal/smaspergcikinijakarta/login?__pijar_desktop=1`) — via curl URL yang sama 200 (dengan dan tanpa query), dan form login terbukti render. Transien, kemungkinan balapan tab staged/prefetch atau warmup server; bukan pageerror, bukan dari kode terjemah.
   - Console `ERR_TUNNEL_CONNECTION_FAILED` sesekali dari resource eksternal halaman Pijar lewat proxy egress VM — lingkungan staging, bukan produk.
6. **Tidak diuji:** ID→EN (di luar ruang lingkup — API menolak `target` selain `"id"`), teks >500 karakter per item di UI (diterapkan apa adanya tanpa ubah halaman), burst >30 request upstream, HP Android fisik user.

## 8. File untuk push

Catatan: salinan lokal `~/workspace/pijar-web-public/` **tidak mengandung `.git`** (snapshot sync), jadi gate tidak bisa `git status/diff`. Daftar di bawah adalah file yang dilaporkan implementasi + terkonfirmasi berubah/baru oleh gate (keberadaan + isi diperiksa langsung; hash shim cocok):

| File | Status | Bukti gate |
|---|---|---|
| `app/api/translate/route.ts` | **BARU** | Dibaca penuh; validasi/rate-limit/cache/fallback sesuai laporan; smoke 400/405/429 lolos |
| `middleware.ts` | Diubah (+1 baris `/api/translate`) | Baris 95 terkonfirmasi; `/api/translate` merespons JSON, bukan HTML Pijar |
| `app/page.tsx` | Diubah (tombol `gsel-translate`, sheet mode translate, menu `translate-page-toggle`, state per-tab, batch/collect/restore) | Testid `gsel-translate` (3599), `translate-page-toggle` (3514), `gsel-translate-body`/`-loading`/`-error`/`-retry` terkonfirmasi; semua alur E2E lolos |
| `app/globals.css` | Diubah (style sheet terjemahan) | — (tidak diuji visual terpisah; sheet tampil benar di E2E) |
| `lib/bridge-shim.ts` | Diubah (§12 `__trCollect/__trApply/__trRestore`, WeakMap, observer) | Baris 2168–2384 terkonfirmasi |
| `scripts/minify-shim.cjs` | Diubah (MARKERS 32/32) | Prebuild: markers 32/32 OK |
| `lib/bridge-shim.min.ts` | Ter-regenerate (GENERATED, jangan edit manual) | Hash **`43e1b2b7d0b0`** (baru; sebelumnya `2b06b816a77c`), terkonfirmasi di header `x-shim-hash` + inject shim di halaman relay |
| `TRANSLATE-IN-PLACE-REPORT.md` | **BARU** (laporan gate ini) | — |

**Tidak disentuh (sesuai batasan):** `research/` (termasuk `research/main.1.23.3.js`), repo tetap **publik**, alert secret-scanning tetap terbuka, email CSIRT tidak dibalas, fitur hide-Chrome + "ngakalin" yang sudah ada tetap di build, tidak ada perubahan anti-cheat/deteksi-keluar.

## 9. Rekomendasi pasca-push (untuk parent)

1. Deploy, lalu verifikasi live (butir 7.1): `POST /api/translate` di `https://siswa-pijarsekolah.vercel.app`, seleksi + terjemah halaman di browser, dan catat `source` respons (gtx vs mymemory) — bila gtx masih 429 setelah beberapa jam, itu sinyal rate-limit Google terhadap egress Vercel lebih dari sekadar sementara.
2. Uji "Terjemah halaman" di portal Pijar (bukan hanya example.com) dan putuskan apakah di halaman exam fitur ini dimatikan/dibatasi.
3. Bila MyMemory sering habis kuota pasca-push, pertimbangkan opsi `de=email` (butuh keputusan email) atau cache yang lebih agresif — jangan tambah mesin baru tanpa investigasi dulu.
