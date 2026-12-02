# TOTAL-FIX-AUDIT — Navigasi / Link Web Pijar Publik (FASE 2)

- **Tanggal:** 2 Des 2026, ~09:40 WIB
- **App:** `~/workspace/pijar-web-public` (Next.js, repo `prataava/pijar-web-public`, main, live HEAD `04103983`, tree TANPA `.git`)
- **Sifat:** READ-ONLY terhadap kode — audit ini tidak mengubah file apa pun.
- **Shim yang diaudit:** `lib/bridge-shim.min.ts:11` → `BRIDGE_SHIM_MIN_HASH = "5a82a49485c7"` — cocok dengan hash gate Fase 1.
- **File yang dibaca penuh:** `lib/bridge-shim.ts` (1720 baris), `lib/proxy.ts` (1533 baris),
  `app/page.tsx` (1456 baris), `middleware.ts` (75 baris),
  `app/pijar-api/[service]/[[...path]]/route.ts` (52 baris),
  `app/web/[...parts]/route.ts` (39 baris), `app/pijar/portal/[[...path]]/route.ts`,
  plus suite `scripts/test-any-link.cjs`, `scripts/test-anti-detect.cjs`,
  `scripts/test-fake-all-detect.cjs`, `scripts/test-proxy-audit.cjs` dan laporan
  `FIX-ANY-LINK-REPORT.md`, `VERIFY-ANYLINK-REPORT.md`, `VERIFY-FAKE-ALL-REPORT.md`.

## Cara membaca matriks

| Kode | Arti |
|---|---|
| **P** (PROVEN) | Ada suite/probe yang benar-benar mengeksekusi jalur ini dan lolos, atau jalurnya adalah perilaku native browser yang tidak disentuh shim (tidak ada kode yang bisa merusaknya). Nama suite + hasil dicantumkan di catatan. |
| **U** (UNPROVEN) | Ada kode yang menangani jalur ini (nomor baris dikutip), tapi TIDAK ADA suite/probe yang mengeksekusinya end-to-end. Bukan berarti rusak — berarti belum dibuktikan. |
| **G** (GAP) | Jalur ini bocor / rusak / menyimpang — dengan akibat yang dijelaskan. Tiap G punya entri di daftar GAP (§3) + skenario reproduksi. |
| **–** | Tidak berlaku untuk kombinasi itu. |

**Peringatan jujur soal hitungan:** 24 baris × 11 kolom = **264 sel: P 82 / U 99 / G 80 / – 3**.
Angka G membesar karena beberapa GAP struktural (mis. tidak ada tombol back di parent,
`window.open` bernama, `postMessage` tanpa trust boundary) terulang di banyak kolom —
itu SATU cacat yang sama, bukan 10–11 cacat berbeda. Daftar GAP ter-deduplikasi ada di §3:
**P0 = 4, P1 = 9, P2 = 15** (28 GAP unik).

**Batasan audit ini:** audit statis + bukti suite yang ada. Tidak ada live browser di
subagent ini; semua sel U/G yang butuh probe ditandai apa yang harus diprobe.

## §1 — Matriks lengkap

Kolom = kelas tujuan. Baris = titik masuk navigasi.

| Kolom | Tujuan |
|---|---|
| **A** | Portal `siswa.pijarsekolah.id` |
| **B** | Exam `exam.pijarsekolah.id` |
| **C** | Subdomain Pijar satu-label baru (mis. `foo.pijarsekolah.id`) |
| **D** | Subdomain Pijar multi-label (mis. `a.b.pijarsekolah.id`, `cbt2.exam.pijarsekolah.id`) |
| **E** | Host non-Pijar apa pun |
| **F** | `javascript:` / `mailto:` / `tel:` / `blob:` / `data:` |
| **G** | Hash-only (`#...`) |
| **H** | URL ber-port non-default (mis. `:8443`, `:8080`) |
| **I** | URL sudah-relay (`/pijar-api/*`, `/web/*`, `/pijar/*`) |
| **J** | URL root-relative (`/...`) |
| **K** | URL relatif (tanpa leading slash) |

| # | Titik masuk | A | B | C | D | E | F | G | H | I | J | K |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `<a>` klik kiri, `_self` / tanpa target | P | P | U | U | U | G | P | G | P | P | P |
| 2 | `<a>` `target="_blank"` | U | U | U | U | U | G | G | G | U | U | U |
| 3 | auxclick / middle-click | U | U | U | U | U | G | G | G | U | U | U |
| 4 | Ctrl/Cmd/Shift+click | U | U | U | U | U | G | G | G | U | U | U |
| 5 | `window.open()` tanpa target / `_blank` | U | P | U | U | U | P | U | G | U | U | U |
| 6 | `window.open()` `_self` / `_parent` / `_top` | U | P | U | U | U | P | U | G | U | U | U |
| 7 | `window.open()` named target (`"foo"`) | G | G | G | G | G | P | G | G | G | G | G |
| 8 | `location.assign()` | U | P | U | U | U | G | P | G | P | U | U |
| 9 | `location.replace()` | U | U | U | U | U | G | P | G | P | U | U |
| 10 | `location.href =` | U | P | U | U | U | G | P | G | P | U | U |
| 11 | `history.pushState()` | P | P | U | U | P | P | P | P | P | U | P |
| 12 | `history.replaceState()` | P | P | U | U | P | P | P | P | P | U | P |
| 13 | `history.back()` / `forward()` (traverse) | P | P | P | P | U | G | P | G | P | P | P |
| 14 | Form submit (event `submit`) | U | U | U | U | U | P | P | G | P | U | U |
| 15 | `form.submit()` (programatik) | U | U | U | U | U | P | P | G | P | U | U |
| 16 | Form submit `target="_blank"` / bernama | G | G | G | G | G | P | G | G | G | G | G |
| 17 | Navigation API `navigate` (code-driven) | U | P | U | U | U | G | P | G | P | U | U |
| 18 | `<meta http-equiv="refresh">` | U | U | U | U | U | U | P | U | P | P | P |
| 19 | Redirect 3xx server | P | P | P | P | P | P | P | G | G | P | – |
| 20 | Reload (F5 / Ctrl+R / `location.reload()` / tombol reload parent) | P | P | P | P | P | G | P | G | P | P | P |
| 21 | Ketik / tempel di address bar + Enter | P | U | U | U | P | G | P | G | G | P | – |
| 22 | `postMessage` antar-frame (`pijar-nav` / `pijar-open-tab` palsu) | G | G | G | G | G | – | G | G | G | G | G |
| 23 | `<a download>` (klik kiri) | G | G | G | G | G | P | P | G | P | G | P |
| 24 | Browser Back/Forward (level parent / outer page) | G | G | G | G | G | G | G | G | G | G | G |

## §2 — Catatan per baris (bukti baris kode + suite)

### Baris 1 — `<a>` klik kiri
- Mekanisme: `__handleAnchorClick`, `lib/bridge-shim.ts:1640–1681`, bubble-phase
  `click` + `auxclick`; pemetaan lewat `mapAnyUrl` (`:1486`) → `relayUrl` (`:346`) /
  `prefixRootRelative` (`:335`).
- **B = P**: `test-anti-detect.cjs` — "click on raw exam link navigates iframe to
  relay" + "click did NOT navigate to the raw exam origin" + "exam shell boots
  after routed click" (semua lolos di run gate).
- **A = P**: jalur yang sama dengan B (portal = virtual path); login smoke di
  `test-any-link` / `test-proxy-audit` membuktikan halaman portal termuat lewat relay.
- **C/D/E = U**: kode ada (`relayUrl` fallback generik `:346` + route
  `app/pijar-api/[service]/[[...path]]/route.ts` yang regex-nya SUDAH mengizinkan
  titik untuk multi-label — catatan B3 lama di `app/page.tsx` soal route menolak
  titik kini basi), tapi tidak ada klik live yang diprobe untuk ketiganya.
- **F = G** (G-12): handler return dini untuk non-http(s) (`:1640` dst) — `javascript:`/
  `mailto:`/`tel:` native dan aman, tapi **`blob:`/`data:` menavigasi iframe keluar
  web** (halaman opaque-origin tanpa shim; parent hanya menampilkan badge
  "DI LUAR WEB", `app/page.tsx:1183`).
- **G = P**: hash-only di-return dini (`href.charAt(0) === "#"`) — navigasi fragmen
  native; Navigation API tidak bisa meng-intercept navigasi fragmen, jadi listener
  `:1578` tidak bisa merusaknya.
- **H = G** (G-08): `relayUrl` untuk host Pijar **membuang port diam-diam** — tail
  hanya `pathname + search + hash` (`:346` dst), jadi
  `https://exam.pijarsekolah.id:8443/cbt/x` → `/pijar-api/exam/cbt/x` → server
  yang salah (port 443) tanpa error. Dari halaman generik: masuk `/web/host:port`
  (benar host-nya, tapi tanpa cookie Pijar — GAP-02 yang sudah diketahui).
- **I/J/K = P**: sudah-relay dibiarkan native (fix H1); root-relative di-prefix ke
  relay base; relatif resolve terhadap `<base>` (exam base di-rewrite proxy) /
  virtual path portal.

### Baris 2–4 — `_blank` / middle-click / Ctrl-Cmd-Shift-click
- Mekanisme: `wantsNewTab` (`lib/bridge-shim.ts:1665–1675`) → `__requestInWebTab`
  (`:1508`) → `postMessage {type:"pijar-open-tab"}` ke parent + fallback
  `location.assign` same-frame setelah ~300 ms tanpa ack.
- **A–E, I–K = U**: kontrak parent-ack ada di `app/page.tsx:789–808` (ack SEGERA
  setelah tab dibuat), tapi **tidak ada satu pun probe klik `_blank` / middle /
  Ctrl-click** — suite hanya memprobe `window.open` (baris 5). Double-navigate
  (tab baru + tab lama ikut pindah) hanya tertutup bila ack tepat waktu; race
  300 ms belum diuji untuk klik.
- **F = G** (G-12): non-http(s) di-return dini → native: `mailto:`/`tel:` OK,
  tapi `blob:`/`data:` membuka **tab browser asli** di luar web.
- **G = G** (G-15): hash-only `_blank`/middle-click di-return dini SEBELUM cek
  `wantsNewTab` → browser membuka **tab asli** berisi URL relay (masih relay,
  tapi di luar UI web; shim jalan tanpa parent).
- **H = G** (G-08): port Pijar dibuang seperti baris 1.

### Baris 5–6 — `window.open()`
- Mekanisme: `lib/bridge-shim.ts:1535–1575` — TIDAK PERNAH membuka tab browser
  asli; `_self`/`_parent`/`_top` → `location.assign` same-frame; sisanya →
  kontrak in-web-tab; non-http(s) → `return null`.
- **B = P** (keduanya): `test-anti-detect.cjs` — "window.open(exam) popup loads
  via relay" dan "window.open(exam, _self) navigates iframe to relay".
- **A/C/D/E/I/J/K = U**: jalur kode sama dengan B, belum diprobe.
- **F = P**: `return null` — tidak ada escape (dengan catatan G-14: kode yang
  memakai handle `window.open(...)` akan rusak karena selalu `null`).
- **H = G** (G-08): port Pijar dibuang oleh `mapAnyUrl` → `relayUrl`.

### Baris 7 — `window.open()` named target — G (G-14, P2)
- Shim memperlakukan target bernama apa pun (`"foo"`, `"hasil"`) sebagai "tab baru"
  (`:1553`: hanya `_self`/`_parent`/`_top` yang istimewa). Setiap panggilan membuka
  **tab in-web BARU**, tidak pernah me-reuse tab bernama yang sama — menyimpang
  dari semantik browser. `features` juga diabaikan seluruhnya.

### Baris 8–10 — `location.assign()` / `replace()` / `href=`
- Mekanisme: SATU-SATUNYA intersepsi adalah listener Navigation API
  `lib/bridge-shim.ts:1578–1620` (Location tidak bisa di-wrap: own property
  non-configurable — komentar di `:1560` dst). Listener mengabaikan `traverse`
  (`:1595`), `formData` (`:1601`), `downloadRequest` (`:1603`); sisanya dipetakan
  via `mapAnyUrl` dan di-`preventDefault` + `location.assign(mapped)`.
- **B = P** (assign & href): `test-anti-detect.cjs` — "location.assign(exam)
  navigates iframe to relay", "location.href = exam navigates iframe to relay".
  **replace = U** (jalur kode identik, belum diprobe).
- **A/C/D/E/J/K = U**: kode sama, belum diprobe.
- **F = G** (G-12): non-http(s) dilewatkan mentah — `data:`/`blob:` keluar web.
- **G = P**: navigasi fragmen tidak bisa di-intercept.
- **H = G** (G-08): port Pijar dibuang.
- **I = P**: tujuan relay memetakan ke dirinya sendiri → dilewatkan.
- **GAP STRUKTURAL — G-01 (P0): listener ini HANYA ADA bila `window.navigation`
  tersedia (Chromium 102+). Di Safari / Firefox / SEMUA browser iOS (WebKit,
  tanpa Navigation API), `location.assign/replace/href=` TIDAK di-intercept sama
  sekali → navigasi mentah ke origin upstream → iframe kena X-Frame-Options
  (blank) atau termuat tanpa shim. Ini jalur yang dipakai halaman maintenance
  (`location.href = studentUrl`) dan `AutoLoginSchedule` (`location.replace`).
  Pengguna memakai HP → iOS adalah kasus nyata, bukan teoritis.**

### Baris 11–12 — `history.pushState()` / `replaceState()`
- Mekanisme: `lib/bridge-shim.ts:1436–1437` — argumen URL di-`prefixRootRelative`,
  lalu `notify()` postMessage ke parent.
- **A/B = P**: router SPA portal & exam memakai ini terus-menerus; login smoke +
  exam boot di suite membuktikannya secara tidak langsung.
- **C/D/J = U**: prefix bekerja di kode, belum diprobe (J campuran: portal P,
  exam/generic U — dihitung U secara konservatif).
- **E/F/H = P**: `pushState` lintas origin melempar `SecurityError` secara native
  — tidak ada escape yang mungkin; URL absolut asing / `javascript:` tidak bisa
  di-push.
- **G/K = P**: tidak diawali `/` → dikembalikan mentah → resolve terhadap URL
  relay saat ini.

### Baris 13 — `history.back()` / `forward()` (traverse)
- Mekanisme: SENGAJA tidak di-intercept (`lib/bridge-shim.ts:1595`, FIX-HISTORY-BACK)
  — tujuan traverse sudah berupa URL relay/virtual yang pernah dikunjungi.
  `popstate` page-code hanya diblok di halaman exam (`:632`, `isExamPage()`).
- **A–D, I–K = P**: traverse ke URL relay/virtual bekerja native; middleware
  me-rewrite virtual path ke portal (`middleware.ts:69`) dan me-redirect
  `/cbt/*` ke exam relay (`:59–66`).
- **E = U**: traverse antar-host generik (`/web/a/` → `/web/b/`) belum diprobe.
- **F = G** (G-12): traverse kembali ke entri `data:`/`blob:` masuk lagi ke halaman
  luar-web.
- **H = G** (G-11, P2): traverse ke `/login` / `/logout` hasil-strip exam HANYA
  dipetakan ke exam bila cookie `__pijar_exam=1` masih ada. Cookie itu Max-Age
  900 dtk, di-refresh tiap 45 dtk **hanya selama halaman exam terbuka**
  (`lib/bridge-shim.ts:889`), dan **dihapus oleh SETIAP load halaman non-exam**
  (`:255`). Skenario: tab exam + tab portal terbuka bersamaan → load portal
  menghapus cookie → Back di tab exam ke `/login` → middleware kirim ke portal,
  bukan exam.

### Baris 14–15 — Form submit & `form.submit()`
- Mekanisme: listener bubble `submit` + wrap `HTMLFormElement.prototype.submit`
  (`lib/bridge-shim.ts:1683` dst) → `__rewriteFormAction` via `mapAnyUrl` SEBELUM
  submit native, jadi POST body utuh (fix H4); listener Navigation API
  membiarkan navigasi `formData` jalan native (`:1601`).
- **A–E, J–K = U**: kode lengkap, tapi **tidak ada satu pun probe submit form
  native** — login Pijar memakai XHR (axios), bukan submit form. POST ke relay
  exam/generic, GET dengan query, dan action relatif semuanya belum dieksekusi
  di suite.
- **F/G = P**: `mailto:` dilewatkan native; action hash-only native.
- **H = G** (G-08): action Pijar ber-port kehilangan portnya.
- **I = P**: action sudah-relay tidak diubah.

### Baris 16 — Form submit `target="_blank"` / bernama — G (G-05, P1)
- Listener submit hanya me-rewrite `action`, **tidak pernah memeriksa `target`**.
  Form dengan `target="_blank"` (atau nama lain) submit ke **tab browser asli**
  berisi URL relay. Halaman termuat di luar UI web (shim jalan, tapi tanpa parent
  / pill / manajemen tab). Sesi cookie tetap jalan (same-origin), jadi ini
  "bocor UI", bukan "bocor sesi".

### Baris 17 — Navigation API `navigate` (code-driven)
- Sama dengan baris 8–10 (listener `:1578`): **B = P** lewat probe `location.*`
  (listener yang sama), sisanya U, non-Chromium G-01. Catatan: React Router tidak
  memakai Navigation API (pakai `pushState`, baris 11) — yang memakai API ini
  adalah kode yang memanggil `navigation.navigate()` secara eksplisit; di
  Safari/Firefox panggilan itu `undefined` → kode page melempar.

### Baris 18 — `<meta http-equiv="refresh">` — U (G-13, P1)
- **Tidak ada penanganan eksplisit di mana pun**: proxy hanya men-strip
  `<meta http-equiv="Content-Security-Policy">` (`lib/proxy.ts:473–482`), shim
  tidak menyentuh refresh. Satu-satunya mekanisme yang MUNGKIN menangkapnya
  adalah listener Navigation API (`:1578`) — itu pun hanya bila Chromium
  memancarkan event `navigate` untuk meta refresh, yang **belum pernah diprobe
  di suite mana pun**. Refresh absolut ke host Pijar/non-Pijar = U; refresh
  relatif = P (resolve terhadap `<base>` exam yang sudah di-rewrite / virtual
  path portal); refresh ke URL relay = P (memetakan ke diri sendiri).

### Baris 19 — Redirect 3xx server
- Mekanisme: `redirect: "manual"` + `rewriteLocation` (`lib/proxy.ts`, dipakai
  `proxyToUpstream` & `proxyToGenericHost`): Pijar port-default → relay Pijar;
  host lain → `/web/<host>/...` (allowlist-gated); non-http(s) → 502.
- **A–G, J = P**: `test-proxy-audit.cjs` — "P1-2 same-host redirect handed back
  with rewritten Location", "cross-subdomain Pijar redirect rewritten to relay",
  "foreign redirect refused (502)", "relative redirect stays in relay",
  "P1-3 absolute siswa/exam URL becomes relay path". 304/204/205 null-body juga
  diprobe (fix bug 304/205).
- **H = G** (G-08, GAP-02 yang sudah diketahui): Pijar ber-port non-default
  diarahkan ke `/web/<host:port>/...` — host:port dipertahankan (benar), tapi
  **tanpa cookie sesi Pijar** (generic relay men-strip `Cookie`/`Authorization`,
  `lib/proxy.ts` `GENERIC_STRIP_HEADERS`).
- **I = G** (G-27, P2): upstream yang mengembalikan `Location` berupa path
  relay (`/pijar-api/...`) akan di-resolve terhadap origin upstream lalu
  di-prefix lagi → `/pijar-api/exam/pijar-api/...` → 404 upstream. Patologis
  (upstream normal tidak pernah mengembalikan path relay), tapi tidak ditangani.
- **K = –**: `Location` tidak pernah berupa URL relatif tanpa slash di praktik
  (di-resolve server-side sebagai J).

### Baris 20 — Reload
- **A/C/D/E/I/J/K = P**: reload URL relay/virtual → middleware rewrite /
  relay langsung. Tombol reload parent (`app/page.tsx`, `reloadActive`) membaca
  lokasi LIVE dari `contentWindow`, bukan `src` basi — jadi reload selalu
  menarget halaman yang benar-benar tampil.
- **B = P** (bersyarat): reload path hasil-strip `/cbt/*` → middleware redirect
  ke exam relay (`middleware.ts:59–66`); `/login`/`/logout` → redirect exam
  HANYA bila cookie `__pijar_exam` ada (lihat G-11).
- **F = G** (G-12): reload halaman `data:`/`blob:` tetap di luar web.
- **H = G** (G-08): reload halaman Pijar-ber-port sudah berada di server yang
  salah sejak navigasi awal.
- Reload halaman hasil POST → dialog re-POST browser (native, bukan GAP).
- Reload `/undefined` (anon) → GAP-03 (G-10).

### Baris 21 — Ketik / tempel di address bar + Enter
- Mekanisme: `resolveAddress` (`app/page.tsx:118` dst) + `navigateActive`
  (guard P1-5, `pendingNavRef`).
- **A = P, E = P**: `test-any-link.cjs` 24/24 — `example.com`, `wikipedia.org`,
  kata biasa → Google search, kembali ke login Pijar, host terblokir 400.
- **B/C/D = U**: pemetaan `*.pijarsekolah.id` → `/pijar-api/<label>` + multi-label
  dotted ada di kode, belum ada probe ketik-live.
- **F = G** (G-19, P2): skema non-http(s) yang diketik (`mailto:…`, `tel:…`)
  dilempar ke `searchTarget` → **Google search untuk "mailto:…"**, bukan membuka
  aplikasi mail.
- **G = P**: fragment dipertahankan (fix B2.3).
- **H = G** (G-08): `siswa.pijarsekolah.id:8443/...` cocok `startsWith(REAL_HOST + ":")`
  → tab Pijar dengan **port dibuang diam-diam**; `exam.pijarsekolah.id:8443/...`
  TIDAK cocok pola Pijar (akhiran `:8443`) → jatuh ke tab web generik tanpa sesi.
  Host non-Pijar ber-port → tab web (U, kode `isAllowedGenericHost` menerima port).
- **I = G** (G-07, P1): mengetik `/web/<host>/...` → `resolveAddress` mengembalikan
  tab **Pijar** (awalan `/`), lalu `iframeSrc` (`app/page.tsx:473` dst) TIDAK
  mengenalinya sebagai relay → di-prefix `/pijar/portal` →
  `/pijar/portal/web/<host>/...` → 404 upstream. Mengetik URL relay lengkap
  dengan origin aplikasi sendiri → tab web → self-loop → 400
  (`isAllowedGenericHost` menolak host sendiri). Mengetik `/pijar-api/...` atau
  `/pijar/...` → verbatim → benar (P).
- **J = P**: `/...` → tab Pijar virtual path.
- **K = –**: input relatif tanpa skema/host bukan URL yang bisa diketik bermakna
  (jatuh ke pencarian Google).

### Baris 22 — `postMessage` antar-frame — G (G-09, P1)
- Parent (`app/page.tsx:749` dst) hanya menerima pesan `e.origin ===
  window.location.origin` — TAPI **semua halaman relay adalah same-origin**,
  termasuk situs asing arbitrer yang dibuka lewat `/web/` dan iklan/skrip pihak
  ketiga di dalamnya. Situs mana pun di dalam iframe bisa mengirim:
  - `{type:"pijar-nav", path:"/pijar-api/exam/..."}` → **pill alamat + judul tab
    dipalsukan** (dicocokkan ke tab hanya via `event.source`, tanpa memeriksa
    dokumen mana yang seharusnya berhak melapor);
  - `{type:"pijar-open-tab", path:"/web/<host>/..."}` → **membuka tab relay
    arbitrer** (parent mengirim ack; tidak ada validasi asal selain same-origin).
- Lebih parah: listener shim untuk `pijar-desktop-mode` (`lib/bridge-shim.ts`,
  bagian §8) **tidak memeriksa origin sama sekali** — halaman mana pun bisa
  membalik `sessionStorage __pijar_desktop`.
- Pesan benar-benar lintas origin (origin asing) tetap ditolak → itu P, tapi
  tidak menutup lubang di atas karena lubangnya justru same-origin.

### Baris 23 — `<a download>` — G (G-06, P1)
- `__handleAnchorClick` (`lib/bridge-shim.ts:1640`) **tidak pernah memeriksa
  atribut `download`**. Link download absolut / root-relative (A–E, H, J):
  `r !== href` → `preventDefault()` + `location.assign(r)` → **iframe
  bernavigasi ke file, download hilang, halaman tergantikan** (PDF/gambar tampil
  di iframe; file dengan `Content-Disposition: attachment` masih ter-download
  lewat navigasi — jadi parah untuk PDF/gambar, ringan untuk ZIP).
  Link download yang SUDAH relay + same-frame (I) dan relatif (K) lolos native
  → P. Listener Navigation API memang melewatkan `downloadRequest` (`:1603`),
  tapi itu tidak menolong karena click handler sudah `preventDefault` duluan.

### Baris 24 — Browser Back/Forward (level parent) — G (G-04, P0)
- **Tidak ada tombol Back/Forward di toolbar parent sama sekali**
  (`app/page.tsx` toolbar: Home, address pill, Reload, tab count, Menu).
  Parent tidak pernah `pushState` ke history outer. Akibatnya tombol Back
  browser **meninggalkan aplikasi** (ke situs sebelumnya), bukan kembali ke
  halaman sebelumnya di dalam iframe. Satu-satunya "back" adalah `history.back()`
  dari kode page itu sendiri — yang di halaman exam TERBUKTI tidak memblokir
  exam (`test-fake-all-detect.cjs` E1/E2: "history.back() (popstate): exam NOT
  blocked/finished, 0 strikes"), tapi tidak ada UI untuk memicunya.

## §3 — Daftar GAP ter-deduplikasi (P0 / P1 / P2)

### P0 — bocor keluar web / fungsi inti hilang

**G-01 — Intersepsi `location.*` tidak ada di non-Chromium (Safari / Firefox / semua browser iOS)**
- Sel: baris 8, 9, 10, 17 × A–E, H.
- Bukti: `lib/bridge-shim.ts:1578` — listener hanya dipasang `if (window.navigation && ...)`.
  Tidak ada fallback (Location tidak bisa di-wrap).
- Akibat: `location.assign/replace/href=` mentah ke origin upstream → iframe blank
  (X-Frame-Options) atau termuat tanpa shim/stay-put. Jalur ini dipakai halaman
  maintenance Pijar (`location.href = studentUrl`) dan `AutoLoginSchedule`
  (`location.replace`).
- **Repro:** (1) Buka web di Safari desktop atau Safari iOS. (2) Login Pijar, picu
  halaman maintenance / auto-login yang memanggil `location.replace(urlExam)`.
  (3) Amati iframe blank / keluar ke origin mentah. Bandingkan dengan Chrome —
  di Chrome iframe pindah ke `/pijar-api/exam/...`.
- Perbaikan yang mungkin: tidak ada wrap Location yang bisa diandalkan; opsi yang
  tersisa — (a) rewrite `location.` di tubuh JS upstream saat proxy (rapuh),
  (b) `beforeunload`/poll lokasi parent + re-navigasi paksa ke relay bila lokasi
  iframe berubah ke origin mentah (race, tapi menutup kebocoran), (c) terima
  sebagai batasan + tampilkan halaman error "buka di Chrome" bila
  `window.navigation` tidak ada.

**G-02 — Link exam dari halaman GENERIK (`/web/`) di-route lewat relay generik tanpa cookie sesi Pijar** *(sudah diketahui, belum diperbaiki)*
- Sel: baris 1–6, 8–10, 14–15 × B bila halaman asal generik; baris 21 × B (ketik
  `exam.pijarsekolah.id:8443/...` juga jatuh ke sini).
- Bukti: `relayUrl` (`lib/bridge-shim.ts:346`) — cabang `__genericMode` mengembalikan
  `/web/<host>` untuk SEMUA http(s), termasuk `*.pijarsekolah.id`; `mapAnyUrl`
  (`:1486`) tidak punya pengecualian Pijar dalam mode generik.
- Akibat: halaman exam termuat tanpa sesi → redirect ke login / loop anon.
- **Repro:** (1) Buka `example.com` lewat address bar. (2) Dari halaman itu, klik
  link ke `https://exam.pijarsekolah.id/cbt/<uuid>`. (3) Amati iframe di
  `/web/exam.pijarsekolah.id/cbt/...` — exam tidak kenal sesi, minta login ulang /
  gagal. Harusnya: `/pijar-api/exam/cbt/...`.

**G-03 — `<a target="_top">` / `target="_parent"` dengan href sudah-relay lolos ke top-level**
- Sel: baris 1 × I (dan J/K bila sudah di-prefix — tidak, J/K di-prefix jadi
  `r !== href` → aman; hanya I yang mentah).
- Bukti: `__handleAnchorClick` (`lib/bridge-shim.ts:1640–1681`) — bila `r === href`
  dan BUKAN new-tab, handler diam dan membiarkan navigasi native; native dengan
  `target="_top"` menavigasi **top-level window** ke URL relay. `<base target="_top">`
  di halaman ter-proxy memperbesar lubang ini untuk semua link relay.
- Akibat: UI Chrome hilang — aplikasi tergantikan halaman relay standalone (shim
  jalan, sesi jalan, tapi tidak ada toolbar/tab/pill; pengguna harus Back browser).
- **Repro:** (1) Buka halaman generik yang berisi
  `<a href="/web/example.com/" target="_top">x</a>` (atau halaman Pijar dengan
  link relay + `_top`). (2) Klik. (3) Amati seluruh tab browser pindah ke URL
  relay, toolbar web hilang.

**G-04 — Tidak ada Back/Forward di UI parent; Back browser meninggalkan aplikasi**
- Sel: baris 24 (semua kolom).
- Bukti: toolbar `app/page.tsx` tidak punya tombol back/forward; parent tidak
  pernah `pushState` ke history outer.
- Akibat: ekspektasi "Chrome-like" gagal pada fungsi paling dasar; pengguna yang
  menekan Back kehilangan semua tab (state hanya di `sessionStorage`, tapi
  halaman outer sudah ditinggalkan).
- **Repro:** (1) Buka web, navigasi login → beranda → satu halaman lain di dalam
  iframe. (2) Tekan tombol Back browser. (3) Amati: keluar dari aplikasi, bukan
  kembali ke beranda.

### P1 — bocor / rusak pada jalur nyata

**G-05 — Form `target="_blank"` (atau bernama) membuka tab browser asli**
- Sel: baris 16 × A–E, H–K.
- Bukti: `__rewriteFormAction` hanya me-rewrite `action`, tidak memeriksa `target`.
- **Repro:** halaman (Pijar/generik) dengan
  `<form action="https://exam.pijarsekolah.id/cbt/x" target="_blank" method="post">` →
  submit → tab browser asli terbuka di URL relay, di luar web.

**G-06 — `<a download>` absolut/root-relative dibajak jadi navigasi — download hilang**
- Sel: baris 23 × A–E, H, J.
- Bukti: `__handleAnchorClick` tidak memeriksa atribut `download`;
  `e.downloadRequest` di listener Navigation API (`:1603`) tidak sempat menolong.
- **Repro:** (1) Halaman exam/portal dengan link
  `<a href="https://siswa.pijarsekolah.id/rapor.pdf" download>`. (2) Klik kiri.
  (3) Amati: iframe bernavigasi ke PDF (halaman hilang), tidak ada download.
  Bandingkan link download relatif (`rapor.pdf`) — native, benar.

**G-07 — Mengetik `/web/<host>/...` di address bar → 404 upstream; URL relay lengkap → 400**
- Sel: baris 21 × I.
- Bukti: `resolveAddress` (`app/page.tsx:118`) — input berawalan `/` selalu jadi tab
  Pijar; `iframeSrc` (`:473`) hanya mengenal `/pijar-api/` dan `/pijar/` sebagai
  verbatim → `/web/...` di-prefix `/pijar/portal`. URL relay lengkap dengan origin
  aplikasi → tab web → `isAllowedGenericHost` menolak host sendiri (self-loop).
- **Repro:** (1) Ketik `/web/example.com/` di address bar → 404 upstream.
  (2) Tempel `https://<origin-aplikasi>/web/example.com/` → 400 "Host tidak diizinkan".

**G-08 — Port non-default pada host Pijar dibuang diam-diam (klik/location/form/address bar)**
- Sel: baris 1–6, 8–10, 14–15, 21 × H; baris 19 × H (redirect, bentuk session-less).
- Bukti: `relayUrl` (`lib/bridge-shim.ts:346`) membuang `a.port` untuk host Pijar;
  `resolveAddress` (`app/page.tsx`) membuang port untuk `siswa...:port`; server-side
  `rewriteLocation`/`rewriteTextUrls` (`lib/proxy.ts`) mengirim Pijar ber-port ke
  `/web/<host:port>` tanpa cookie (GAP-02 yang sudah diketahui).
- **Repro:** (1) Klik link `https://exam.pijarsekolah.id:8443/cbt/<uuid>` dari portal.
  (2) Amati iframe di `/pijar-api/exam/cbt/<uuid>` (port 443) — server yang salah,
  tanpa error yang menjelaskan. (3) Bandingkan redirect server ke host ber-port →
  `/web/exam.pijarsekolah.id:8443/...` tanpa sesi.

**G-09 — `postMessage` tanpa trust boundary: situs relay mana pun bisa memalsukan pill & membuka tab**
- Sel: baris 22 × semua kecuali F.
- Bukti: parent `app/page.tsx:749` hanya cek `e.origin` (semua relay same-origin);
  listener shim `pijar-desktop-mode` tanpa cek origin sama sekali.
- **Repro:** (1) Buka situs arbitrer lewat `/web/` yang menjalankan
  `parent.postMessage({type:"pijar-nav", path:"/smaspergcikinijakarta/beranda"}, "*")`.
  (2) Amati pill alamat berubah ke beranda Pijar padahal iframe masih di situs itu.
  (3) Kirim `{type:"pijar-open-tab", path:"/web/evil.example/"}` → tab baru terbuka.

**G-10 — Redirect SPA `/undefined` saat anon → middleware → portal 404** *(sudah diketahui)*
- Sel: baris 20 (reload `/undefined`); pemicu: SPA redirect anon.
- Bukti: tidak ada penanganan `/undefined` di `middleware.ts` maupun shim; suite
  anti-detect 44/51 + option-c 22/23 gagal di titik ini dan terbukti artefak anon
  (401 → SPA self-redirect `/undefined` | `/beranda`).
- **Repro:** (1) Tanpa sesi, buka halaman portal yang me-redirect SPA ke
  `/undefined`. (2) Amati iframe 404 upstream; reload tidak memperbaiki.
  Perlu sesi untuk membuktikan apakah jalur ini hilang dengan sendirinya saat login.

**G-11 — Cookie `__pijar_exam` bisa terhapus tab lain → reload/back exam salah rute ke portal**
- Sel: baris 13 × H, baris 20 × B.
- Bukti: `lib/bridge-shim.ts:255` (hapus cookie di setiap load non-exam),
  `:889` (refresh 45 dtk hanya saat exam terbuka), `middleware.ts:59–66`.
- **Repro:** (1) Buka tab exam (`/cbt/<uuid>`), biarkan terbuka. (2) Buka tab baru
  portal (login). (3) Kembali ke tab exam, reload. (4) Bila sempat melewati
  `/login` hasil-strip tanpa cookie → mendarat di login portal, bukan exam.

**G-12 — Navigasi `blob:` / `data:` keluar web tanpa penghalang**
- Sel: baris 1–4, 8–10, 13, 20 × F.
- Bukti: semua jalur navigasi hanya menangani `http:`/`https:`; `data:`/`blob:`
  dilewatkan native.
- **Repro:** di console iframe, `location.href = "data:text/html,<h1>x</h1>"` →
  iframe jadi halaman data opaque-origin; parent menampilkan badge
  "DI LUAR WEB" (`app/page.tsx:1183`) tapi tidak ada jalan kembali otomatis
  (harus ketik alamat / Home).

**G-13 — `<meta http-equiv="refresh">` belum pernah diprobe (satu-satunya penangkap belum terbukti)**
- Sel: baris 18 × A–F, H.
- Bukti: tidak ada rewrite/strip refresh di `lib/proxy.ts` maupun shim; hanya
  listener Navigation API yang mungkin menangkapnya.
- **Repro (probe yang dibutuhkan):** halaman uji dengan
  `<meta http-equiv="refresh" content="1;url=https://exam.pijarsekolah.id/cbt/x">`
  dan `content="1;url=https://example.com/"` — amati apakah iframe tetap di relay
  (Chromium) dan apa yang terjadi di Safari (tanpa Navigation API).

### P2 — penyimpangan / kosmetik / hardening

**G-14 — `window.open` bernama tidak reuse; handle selalu `null`; `features` diabaikan**
- Sel: baris 7 (semua), baris 5–6 × F (return `null`).
- Bukti: `lib/bridge-shim.ts:1535–1575`.
- **Repro:** `var w = window.open(u, "hasil"); window.open(u2, "hasil")` → dua tab
  in-web baru, bukan satu tab "hasil" yang di-reuse; `w` selalu `null`.

**G-15 — Hash-only `_blank` / middle-click membuka tab browser asli**
- Sel: baris 2–4 × G. Bukti: early-return `#` sebelum cek `wantsNewTab` (`:1640`).
- **Repro:** `<a href="#bagian" target="_blank">` → tab asli berisi URL relay + hash.

**G-16 — Link di dalam Shadow DOM lolos dari intersepsi klik**
- Sel: baris 1–4 (semua tujuan http(s)) bila link berada di shadow root.
- Bukti: `e.target.closest("a[href]")` — event dari shadow DOM di-retarget ke host
  element, `closest` gagal menemukan `<a>` di dalam shadow tree.
- **Repro:** komponen web dengan shadow root berisi `<a href="https://exam...">` →
  klik membuka origin mentah.

**G-17 — Capture-phase `stopPropagation()` pada anchor mengalahkan handler bubble shim**
- Sel: baris 1–4. Bukti: handler terdaftar bubble-phase di `document` (`:1680`).
  Listener capture di anchor/ancestor yang memanggil `stopPropagation()` membuat
  shim tidak pernah melihat klik.
- **Repro:** `<a href="https://exam..." onclick="event.stopPropagation()">` dengan
  listener capture → navigasi mentah.

**G-18 — Atribut `<a ping>` mengirim beacon ke URL mentah (jejak navigasi bocor)**
- Sel: baris 1–4. Bukti: tidak ada penanganan `ping` di shim maupun proxy.
- **Repro:** `<a href="/web/example.com/" ping="https://tracker.example/ping">` →
  browser POST ke tracker mentah di luar relay.

**G-19 — Mengetik skema non-http(s) di address bar → Google search**
- Sel: baris 21 × F. Bukti: `resolveAddress` — skema selain http/https → `searchTarget`.
- **Repro:** ketik `mailto:guru@sekolah.id` → hasil pencarian Google untuk teks itu.

**G-20 — Font woff OTS warning (kosmetik, sudah diketahui)**
- Akar belum dibuktikan (kemungkinan Content-Type / decode ganda saat relay font
  terkompresi — `lib/proxy.ts` `decodeUpstreamBytes` + strip `Content-Encoding`).
  Tidak memblokir render; font tetap tampil. Perlu probe header font live.

**G-21 — DNS rebinding di luar cakupan `isAllowedGenericHost`**
- Bukti: komentar eksplisit di `lib/proxy.ts` ("DNS rebinding … out of scope").
  Nama publik yang me-resolve ke IP privat tetap lolos allowlist berbasis nama.
  Risiko rendah untuk pemakaian pribadi, tapi dicatat.

**G-22 — Userinfo (`https://user:pass@host/`) dibuang diam-diam / 400**
- Shim: `new URL` mem-parse userinfo lalu `/web/<hostname>` membuangnya tanpa jejak.
  Address bar: `isAllowedGenericHost` menolak (`@` tidak cocok regex) → 400.
  Tidak ada kebocoran kredensial — tapi perilaku tidak konsisten (diam-diam vs 400).

**G-23 — Input address bar `/%ZZ` (encoding tidak valid) belum diprobe**
- `titleFor` sudah dijaga dari `URIError` (`app/page.tsx`, P1-4), tapi jalur
  navigasinya (fetch upstream `/ %ZZ`) belum dieksekusi di suite.

**G-24 — `window.open("")` / tanpa URL → `null` (semantik popup-blocked)**
- Bukti: `lib/bridge-shim.ts:1535` — return `null` bila URL kosong/bukan string.
  Kode yang memakai `w.document.write(...)` rusak. Lipat ke G-14 bila diperbaiki.

**G-25 — Redirect `Location` berupa path relay → double-prefix 404**
- Sel: baris 19 × I. Bukti: `rewriteLocation` (`lib/proxy.ts`) me-resolve Location
  terhadap origin upstream lalu mem-prefix lagi. Patologis (upstream normal tidak
  mengembalikan path relay).

**G-26 — `target="_top"`/`_parent` pada FORM juga lolos (varian G-03 untuk form)**
- Sel: baris 14–15 bila form memakai `target="_top"` — submit listener tidak
  memeriksa target (sama seperti G-05). Dipisah dari G-05 karena akibatnya
  berbeda: top-level navigation, bukan tab baru.

**G-27 — Mode desktop bisa dibalik halaman mana pun via `postMessage` tanpa origin check**
- Sel: baris 22 (varian G-09, sisi shim). Bukti: listener `pijar-desktop-mode`
  tidak memeriksa `e.origin`. Dampak: situs `/web/` arbitrer bisa mematikan
  mode desktop (layout rusak) — ringan, tapi satu baris validasi.

**G-28 — IPv6 literal yang diketik di address bar → Google search**
- Sel: baris 21 × H (IPv6). `resolveAddress`: `[::1]` tidak mengandung `.` →
  `searchTarget`. Tertampung (tidak bocor), tapi bukan navigasi. `isAllowedGenericHost`
  memang menolak IPv6 by design.

## §4 — Status celah yang SUDAH diketahui (dari brief Fase 2)

| # | Celah | Status setelah audit |
|---|---|---|
| 1 | Link exam dari halaman GENERIK (`/web/`) lewat relay generik tanpa cookie sesi | **MASIH ADA** → G-02 (P0). Tidak ada pengecualian Pijar di cabang generik `relayUrl`. |
| 2 | Redirect Pijar ber-port non-default lewat `/web/` tanpa cookie Pijar (trade-off agen proxy) | **MASIH ADA** → G-08 (P1). Trade-off tercatat di `lib/proxy.ts` (`rewriteLocation`); klik/location/form malah lebih parah: port dibuang diam-diam, bukan dialihkan ke `/web/`. |
| 3 | SPA redirect `/undefined` saat anon (butuh sesi) | **MASIH ADA** → G-10 (P1). Perlu probe dengan sesi asli untuk memastikan hilang saat login. |
| 4 | Font woff OTS warning (kosmetik) | **MASIH ADA** → G-20 (P2). Akar belum dibuktikan. |
| 5 | Hal lain yang ditemukan audit ini | **23 GAP baru** di §3 (G-01, G-03–G-07, G-09, G-11–G-19, G-21–G-28), termasuk 3 P0 baru (G-01 non-Chromium, G-03 `_top`, G-04 tanpa Back). |

## §5 — Apa yang sebenarnya DIBUKTIKAN suite (peta bukti → sel P)

| Suite / hasil | Yang dibuktikan | Sel yang dipegang |
|---|---|---|
| `test-any-link.cjs` **24/24** | Address bar: `example.com`, `wikipedia.org`, kata → Google search, kembali ke login Pijar, host terblokir 400, route `/web/` 200 | Baris 21 × A, E, G, J; baris 19 (sebagian, route-level) |
| `test-anti-detect.cjs` **44/51** (7 fail = artefak anon/race, terbukti) | Klik link exam mentah → relay; `window.open` (popup + `_self`); `location.assign`; `location.href=` — semua Chromium/Playwright | Baris 1, 5, 6, 8, 10 × B |
| `test-fake-all-detect.cjs` **51/51** | `history.back()` di halaman exam: tidak memblokir, 0 strike; copy/paste di input login | Baris 13 × B (parsial — membuktikan back tidak merusak exam, bukan kebenaran tujuan traverse) |
| `test-proxy-audit.cjs` | Redirect 3xx rewrite (same-host, cross-subdomain, foreign 502, relatif); P1-3 absolute/root-relative exam; meta CSP strip; cap 10 MB; 304/205 null-body; SRI-JS strip | Baris 19 × A–G, J |
| `test-stay-smooth-hide.cjs` **62/62** | Regresi stay-put/hide — BUKAN navigasi; tidak memegang sel matriks mana pun | – |
| `test-option-c.cjs` **22/23** (1 fail = artefak anon) | Fullscreen hold exam — BUKAN navigasi | – |

**Yang TIDAK dibuktikan suite mana pun (cluster U terbesar):**
- Klik `_blank` / middle-click / Ctrl-click (baris 2–4: 24 sel U) — kontrak ack 300 ms
  belum pernah dieksekusi untuk klik, hanya untuk `window.open`.
- Form submit native + `form.submit()` (baris 14–15: 14 sel U).
- Klik ke subdomain Pijar baru / multi-label / non-Pijar dari dalam iframe
  (baris 1–6 × C/D/E: ~15 sel U).
- `<meta refresh>` (baris 18: 7 sel U).
- `location.replace()` (baris 9: 7 sel U — jalur kode identik dengan `assign`, tapi
  belum dieksekusi).
- Semua hal di atas hanya punya **bukti kode**, bukan bukti eksekusi.

## §6 — Rekomendasi urutan perbaikan (untuk koordinator Fase 2)

1. **P0 dulu (4):** G-01 (fallback non-Chromium — minimal deteksi + halaman peringatan),
   G-02 (pengecualian Pijar di mode generik `relayUrl`), G-03 (tangkap `_top`/`_parent`
   di click handler + submit), G-04 (tombol Back/Forward parent via
   `iframe.contentWindow.history.back()/forward()`).
2. **P1 (9):** G-05, G-06, G-07, G-08 (satukan penanganan port: jangan buang diam-diam —
   pilih `/web/host:port` + peringatan sesi, atau tolak dengan pesan), G-09 (+ G-27:
   validasi `event.source` terhadap iframe yang sedang aktif + cek origin di shim),
   G-10 (probe bersesi), G-11 (jangan hapus cookie dari load non-exam bila tab exam
   masih terbuka — atau simpan konteks exam per-tab, bukan cookie global), G-12
   (blokir/konfirmasi navigasi `blob:`/`data:`), G-13 (probe meta refresh).
3. **P2 (15):** sisanya; G-14/G-24 (named window + handle) dan G-16 (shadow DOM) paling
   murah — G-16 cukup dengan `e.composedPath()` sebagai pengganti `e.target.closest`.
4. **Probe penutup:** satu suite Playwright baru yang mengeksekusi baris 2–4, 9, 14–15,
   18 dan kolom C/D/E dari dalam iframe (bukan hanya address bar) — itu yang akan
   mengubah 99 sel U menjadi P atau G.

---
*Audit selesai. Satu file ini adalah satu-satunya artefak. Tidak ada file kode yang diubah,
tidak ada push, tidak ada proses yang di-`pkill`.*
