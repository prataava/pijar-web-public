/**
 * PREFETCH SAFETY RULES — pijar-web-public ("SUPER DUPER INSTAN")
 * =================================================================
 * DISETUJUI fase gabungan (rekonsiliasi 2 Des 2026, keputusan
 * koordinator opsi (c)): file ini DIIMPOR app/page.tsx sebagai gerbang
 * prefetch (isSafeToPrefetch di stageForDraft/warmTab/idle-warm).
 * Fungsi di sini MURNI (pure): tidak fetch,
 * tidak menyentuh DOM/cache/cookie, tidak ada efek samping — hanya
 * memutuskan BOLEH / TIDAK dari URL + method.
 *
 * Bukti dari kode (dibaca read-only, HEAD 3227b7a3):
 * - lib/proxy.ts:
 *   - HOST_RELAYS: exam.pijarsekolah.id -> /pijar-api/exam; semua API host
 *     lain -> /pijar/* atau /pijar-api/<service>.
 *   - proxyToUpstream() meneruskan METHOD APA PUN (GET/POST/PUT/PATCH/
 *     DELETE) + body + cookie browser ke upstream. Jadi satu GET relay
 *     yang "kelihatan aman" tetap sampai ke server Pijar sebagai request
 *     live berautentikasi — prefetch == request sungguhan.
 *   - isImmutableAsset(): cache 1 tahun HANYA untuk aset statis
 *     ber-fingerprint, GET 200, tanpa Set-Cookie, bukan HTML/JSON.
 *     HTML / JSON / API / apa pun yang ber-cookie TIDAK PERNAH boleh
 *     di-cache lama. Aturan prefetch di bawah meniru garis ini.
 *   - SHORT_CACHE_NAMES (main.css, 1916.css, firebase.js) + font: cache
 *     1 jam, bukan immutable — konten bisa berubah tanpa ganti nama.
 *   - pijarBootPreloads(): SATU-SATUNYA preload yang sudah ada dan aman —
 *     chunk JS ber-fingerprint milik portal (4293/1916/9620/9460/9380/
 *     4692/4861.<ver>.js + 1916.css), version-pinned ke main.1.23.3.js,
 *     di dalam HTML shell yang memang akan memintanya juga.
 * - app/pijar-api/[service]/[[...path]]/route.ts: mengekspor handler
 *   GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS — semuanya diteruskan
 *   ke https://<service>.pijarsekolah.id. Tidak ada method yang "aman
 *   karena tidak diteruskan".
 * - lib/bridge-shim.ts:
 *   - isExamPage(): halaman ujian == relayBase "/pijar-api/exam" ATAU
 *     /web/<host> dengan host di EXAM_HOSTS (["asesmen-super-ketat.
 *     vercel.app"]). Shim HANYA melindungi saat JS-nya berjalan di dalam
 *     iframe (spoof visibility/fullscreen, tahan requestFullscreen
 *     opsi (c), blokir listener proctoring). Prefetch (fetch/<link
 *     rel=prefetch>) TIDAK mengeksekusi shim — jadi prefetch ke halaman
 *     ujian berjalan TANPA perlindungan apa pun.
 *   - Exam SPA memakai path root-relative "/cbt/..." yang di-prefix ke
 *     /pijar-api/exam (relayBase + prefixRootRelative).
 *   - Situs uji ketat v2: watchdog 1 detik mem-poll innerWidth/
 *     innerHeight (strike bila berubah >25% DAN >80px 2 tick
 *     berturut-turut), strike idle 150 detik, strike fullscreen/
 *     visibility/blur/offline. Request tambahan apa pun ke host itu di
 *     luar iframe = sinyal yang bisa dihitung sebagai pelanggaran.
 * - app/page.tsx: resolveAddress() memetakan *.pijarsekolah.id ke tab
 *   Pijar (relay /pijar-api/<service>), sisanya ke tab web /web/<host>;
 *   iframeSrc() membangun URL relay relatif — prefetch HANYA boleh
 *   menerima URL bentuk relay relatif ini, bukan URL upstream absolut.
 *
 * PRINSIP (urutan penilaian di isSafeToPrefetch):
 *   1. Hanya GET / HEAD. Method lain = state change = TIDAK PERNAH.
 *   2. Blocklist dulu — satu pola cocok saja sudah cukup untuk menolak,
 *      seaman apa pun kelihatannya (blocklist mengalahkan allowlist).
 *   3. Allowlist sempit — hanya yang TERBUKTI idempotent + tanpa data
 *      per-pengguna + tanpa Set-Cookie.
 *   4. Default DENY — URL yang tidak dikenal = TIDAK BOLEH. Prefetch
 *      yang ragu-ragu lebih baik tidak jalan daripada memicu isolir.
 */

// ---------------------------------------------------------------------------
// Host ujian yang dikenal (cerminan EXAM_HOSTS di lib/bridge-shim.ts).
// R4 shim: host ketat baru ditambahkan DI SINI dan di shim — jangan edit
// logika isSafeToPrefetch untuk menambah host.
// ---------------------------------------------------------------------------
export const EXAM_HOSTS: readonly string[] = [
  "asesmen-super-ketat.vercel.app",
];

/** Aturan runtime yang TIDAK bisa diputuskan dari URL saja — penegaknya
 *  adalah kode pemanggil (caller), bukan fungsi ini. Dicantumkan di sini
 *  supaya fase gabungan tidak "lupa" menerapkannya:
 *  - SUSPEND_WHEN_EXAM_TAB_OPEN: selama ada SATU SAJA tab ujian terbuka
 *    (tab Pijar dengan path /pijar-api/exam... atau tab web dengan host
 *    di EXAM_HOSTS), MATIKAN SEMUA prefetch — bahkan yang allowlisted.
 *    Alasannya: (a) satu bug pola saja bisa menyentuh host ujian;
 *    (b) request latar apa pun adalah noise yang bisa dicatat proctoring.
 *  - INTENT_ONLY: prefetch hanya atas sinyal intent pengguna (hover /
 *    focus / touch-start pada link), MAKSIMAL 2 URL bersamaan, dan
 *    TIDAK PERNAH atas dasar tebak-tebakan (mis. "mungkin user akan
 *    klik Mulai ujian"). Hover pada tombol "Mulai ujian" TIDAK BOLEH
 *    memicu prefetch targetnya — tombol itu adalah perubahan state.
 *  - NO_HIDDEN_IFRAME: prefetch TIDAK BOLEH dilakukan dengan me-mount
 *    iframe tersembunyi. Iframe menjalankan JS + shim + layout, mengubah
 *    innerHeight dan memicu resize-poll / fullscreen (lubang 360px yang
 *    masih terbuka: innerHeight 2670 -> 800 saat transisi fullscreen).
 *    Hanya <link rel="prefetch"> atau fetch() tanpa eksekusi JS.
 *  - CREDENTIALS: prefetch aset statis memakai credentials "omit".
 *    Prefetch TIDAK PERNAH memakai credentials "include" ke host ujian /
 *    API — cookie sesi (ps_rf/ps_exprf) tidak boleh ikut dalam request
 *    spekulatif.
 *  - NO_SHARED_CACHE_FOR_USER_DATA: respons prefetch TIDAK BOLEH masuk
 *    cache bersama (shared / Cache API / service worker) bila berisi
 *    data per-pengguna. Hanya aset statis ber-fingerprint yang boleh
 *    di-cache lama — sesuai isImmutableAsset() di lib/proxy.ts.
 */
export const PREFETCH_RUNTIME_RULES = {
  SUSPEND_WHEN_EXAM_TAB_OPEN: true,
  INTENT_ONLY: true,
  MAX_CONCURRENT_PREFETCHES: 2,
  NO_HIDDEN_IFRAME: true,
  STATIC_CREDENTIALS: "omit",
  NO_SHARED_CACHE_FOR_USER_DATA: true,
} as const;

export type PrefetchCategory =
  | "static-fingerprinted" // aset statis ber-fingerprint (JS/CSS/font/gambar)
  | "static-short-cache" // main.css / 1916.css / firebase.js / font portal
  | "own-next-asset" // /_next/static/*, /shim.js (origin sendiri)
  | "pijar-public-shell" // shell login portal (GET, tanpa data per-pengguna)
  | "generic-public-page" // halaman publik generik via /web/<host>/...
  | "blocked-exam" // relay ujian /pijar-api/exam + /cbt/
  | "blocked-strict-site" // host asesmen ketat (EXAM_HOSTS)
  | "blocked-auth" // login / auth / activation / logout
  | "blocked-api" // relay API Pijar non-statis (data per-pengguna)
  | "blocked-action" // kata kerja aksi / lifecycle ujian di path
  | "blocked-stateful-query" // token / session / attempt / action di query
  | "blocked-method" // method bukan GET/HEAD
  | "blocked-absolute-url" // URL absolut / upstream langsung / skema lain
  | "blocked-unknown"; // default-deny: tidak dikenal = tidak boleh

export interface PrefetchVerdict {
  allowed: boolean;
  category: PrefetchCategory;
  /** Alasan singkat — dipakai di log dan di laporan fase gabungan. */
  reason: string;
}

// ---------------------------------------------------------------------------
// BLOCKLIST — diperiksa DULU, satu cocok = tolak. Komentar per pola.
// ---------------------------------------------------------------------------

/** Pola blocklist: [regex, kategori, alasan]. Diuji terhadap
 *  `pathname + search` (path relatif relay), kecuali yang ditandai. */
const BLOCKED_PATTERNS: ReadonlyArray<{
  re: RegExp;
  category: PrefetchCategory;
  reason: string;
}> = [
  {
    // Seluruh relay ujian. GET ke sini sampai ke exam.pijarsekolah.id
    // sebagai request live berautentikasi (proxyToUpstream meneruskan
    // cookie + method). Bisa memulai/mencatat attempt, menggerakkan
    // timer ujian, dan berjalan TANPA shim (prefetch tidak mengeksekusi
    // JS) sehingga tidak ada spoof visibility/fullscreen.
    re: /^\/pijar-api\/exam(?:\/|$|\?|#)/,
    category: "blocked-exam",
    reason:
      "Relay ujian /pijar-api/exam: request live ke exam.pijarsekolah.id, bisa memulai/mencatat attempt & timer; prefetch berjalan tanpa perlindungan shim.",
  },
  {
    // Host asesmen ketat, dalam bentuk relay generik /web/<host>/...
    // Situs v2 mem-poll ukuran + fullscreen + idle tiap 1 detik; request
    // apa pun di luar iframe adalah sinyal yang bisa dihitung pelanggaran.
    re: /^\/web\/asesmen-super-ketat\.vercel\.app(?:\/|$|\?|#)/,
    category: "blocked-strict-site",
    reason:
      "Host asesmen-super-ketat: situs uji ketat v2 (watchdog 1 detik, strike fullscreen/resize/idle); request di luar iframe tanpa shim = risiko strike.",
  },
  {
    // Rute CBT SPA — dipakai di bawah /pijar-api/exam DAN sebagai path
    // root-relative "/cbt/..." (shim me-prefix-nya ke relay ujian).
    // Memuat shell ujian = memulai sesi ujian.
    re: /(?:^|\/)cbt(?:\/|$|\?|#)/,
    category: "blocked-exam",
    reason:
      "Rute /cbt/: shell CBT/ujian — memuatnya berarti memasuki sesi ujian.",
  },
  {
    // Kata kunci lifecycle ujian di path mana pun. Prefetch tidak boleh
    // menebak-nebak: bila path menyebut ujian/asesmen/proctor/isolir,
    // anggap itu halaman yang diawasi proctoring.
    re: /(?:^|\/)(?:exam|ujian|asesmen|assessment|proctor|proctoring|isolir|isolasi|block|blocked|violation|pelanggaran)(?:\/|$|\?|#|-)/i,
    category: "blocked-exam",
    reason:
      "Path mengandung kata kunci lifecycle ujian/proctoring — diawasi dan bisa memicu strike/isolir.",
  },
  {
    // Login / auth / aktivasi / logout. GET ke sini bisa membuat /
    // memutar sesi (Set-Cookie, tenant lookup ?url=, Basic auth) dan
    // merusak sesi login yang sedang berjalan. Login HANYA atas klik.
    re: /(?:^|\/)(?:login|signin|sign-in|signout|logout|register|activation|auth)(?:\/|$|\?|#)/i,
    category: "blocked-auth",
    reason:
      "Login/auth/aktivasi/logout: bisa membuat/memutar sesi (Set-Cookie, tenant lookup); hanya atas klik eksplisit, tidak boleh spekulatif.",
  },
  {
    // Kata kerja aksi di path — submit/finish/kumpul/start/mulai dan
    // kawan-kawan. Prefetch GET ke URL aksi tetap bisa dieksekusi
    // upstream sebagai aksi (banyak endpoint aksi menerima GET).
    re: /(?:^|\/)(?:submit|finish|selesai|kumpul|kumpulkan|start|mulai|attempt|jawab|save|simpan|delete|hapus|update|bayar|payment|checkout|confirm|verifikasi)(?:\/|$|\?|#|-)/i,
    category: "blocked-action",
    reason:
      "Path mengandung kata kerja aksi/lifecycle (submit/finish/mulai/...): endpoint aksi bisa tereksekusi walau method-nya GET.",
  },
  {
    // Query stateful: token sesi, id attempt/ujian, atau parameter aksi.
    // Token di URL prefetch bisa bocor ke log/cache; attempt_id berarti
    // request terikat pada satu attempt ujian yang sedang berjalan.
    re: /[?&#](?:token|session|attempt(?:_id)?|exam(?:_id)?|ujian_id|action|do|op)=(?:[^&]*)/i,
    category: "blocked-stateful-query",
    reason:
      "Query mengandung token/session/attempt/action: request terikat sesi/attempt, token bisa bocor ke cache/log.",
  },
  {
    // Parameter internal aplikasi — bukan untuk upstream. Bila masih
    // menempel saat prefetch, artinya URL belum dinormalisasi.
    re: /[?&#]__pijar_desktop=/,
    category: "blocked-stateful-query",
    reason:
      "Mengandung __pijar_desktop (param internal, harus di-strip proxy/shim sebelum request upstream); prefetch memakai URL yang belum dinormalisasi.",
  },
];

// Pola blocklist yang TIDAK masuk tabel regex di atas (butuh logika):
// - blocked-api: SETIAP /pijar/* dan /pijar-api/* yang lolos dari
//   allowlist statis ditolak oleh default-deny di akhir classifyPrefetch
//   (kategori "blocked-api" bila prefix-nya /pijar atau /pijar-api,
//   "blocked-unknown" bila bukan). Alasannya: API Pijar = data
//   per-pengguna + GET bisa stateful (menandai dibaca, mencatat akses,
//   memulai attempt) — tidak boleh masuk cache prefetch. Aset statis
//   ber-fingerprint di bawah relay Pijar TETAP BOLEH karena allowlist
//   statis (langkah 5) diperiksa sebelum default-deny — kecuali di
//   bawah /pijar-api/exam, yang sudah ditolak blocklist langkah 3.
// - blocked-absolute-url: URL absolut apa pun ditolak (lihat fungsi).

// ---------------------------------------------------------------------------
// ALLOWLIST — hanya ini yang boleh. Semuanya GET/HEAD, idempotent, tanpa
// data per-pengguna, tanpa Set-Cookie (terbukti dari perilaku proxy).
// ---------------------------------------------------------------------------

/** Aset Next.js sendiri + shim: ber-hash/immutable, origin sendiri,
 *  tidak pernah menyentuh upstream Pijar. */
const OWN_ASSET_RE = /^\/(?:_next\/static\/|shim\.js(?:\?v=[0-9a-f]+)?$)/;

/** Aset portal stabil-per-rilis TANPA fingerprint (proxy.ts
 *  SHORT_CACHE_NAMES + font): hanya 1 jam + stale-while-revalidate,
 *  tidak pernah immutable — konten bisa berubah tanpa ganti nama.
 *  Dibatasi di bawah prefix portal (/pijar/portal/... atau path
 *  virtual portal) supaya aset generik situs asing tidak ikut lolos. */
const SHORT_CACHE_NAMES_RE = /^(?:main\.css|1916\.css|firebase\.js)$/i;

/** Ekstensi aset statis (cerminan STATIC_EXT di lib/proxy.ts). */
const STATIC_EXT_RE =
  /\.(?:js|mjs|css|png|jpe?g|gif|webp|svg|avif|woff2?|ttf|eot|otf|ico)(?:\?|#|$)/i;

/**
 * Fingerprint di nama file (cerminan hasFingerprint() di lib/proxy.ts,
 * termasuk perbaikan P2-12): versi semver (main.1.23.3.js) ATAU hash
 * heksadesimal >= 8 karakter yang mengandung huruf a-f. Deret 8 digit
 * murni (mis. foto-20240101.jpg = tanggal) BUKAN hash dan TIDAK lolos.
 */
export function hasFingerprint(fileName: string): boolean {
  const VERSIONED_NAME = /[.-]\d+\.\d+\.\d+(?:[.-]|$)/;
  if (VERSIONED_NAME.test(fileName)) return true;
  const HASHED_NAME = /[.-]([0-9a-f]{8,})(?:[.-]|$)/;
  const m = HASHED_NAME.exec(fileName);
  return !!m && /[a-f]/.test(m[1] ?? "");
}

/** Shell login portal — SATU-SATUNYA halaman HTML Pijar yang boleh
 *  di-prefetch: belum login, tanpa data per-pengguna, GET idempotent.
 *  Bila suatu hari upstream mengirim Set-Cookie pada shell ini, keluarkan
 *  dari allowlist. Bentuk virtual dan bentuk relay portal sama-sama
 *  diterima (middleware me-rewrite virtual -> /pijar/portal/...). */
const LOGIN_SHELL_RE =
  /^\/(?:pijar\/portal\/)?smaspergcikinijakarta\/login(?:[?#]|$)/;

/**
 * Menilai satu URL prefetch. `input` HARUS path relay relatif
 * ("/pijar/portal/...", "/web/<host>/...", "/_next/static/...") —
 * persis bentuk yang dibangun iframeSrc() di app/page.tsx. URL absolut
 * ditolak: URL upstream absolut (https://*.pijarsekolah.id/...)
 * melewati relay + shim dan akan gagal CORS, dan URL absolut asing
 * harus ditulis ulang dulu ke /web/<host>/... lalu dinilai ulang.
 */
export function classifyPrefetch(
  input: string,
  method = "GET",
): PrefetchVerdict {
  const m = (method || "GET").toUpperCase();

  // 1. Hanya GET / HEAD. Prefetch POST/PUT/PATCH/DELETE = mengubah state.
  //    (Route /pijar-api/* meneruskan SEMUA method ke upstream.)
  if (m !== "GET" && m !== "HEAD") {
    return {
      allowed: false,
      category: "blocked-method",
      reason: `Method ${m} bukan GET/HEAD: prefetch tidak boleh mengubah state; route relay meneruskan semua method ke upstream.`,
    };
  }

  const raw = (input || "").trim();
  if (!raw) {
    return {
      allowed: false,
      category: "blocked-unknown",
      reason: "URL kosong.",
    };
  }

  // 2. Hanya path relatif. Tolak absolut, protocol-relative, skema lain,
  //    dan kredensial di URL (user:pass@host).
  if (
    /^[a-z][a-z0-9+.-]*:/i.test(raw) ||
    raw.startsWith("//") ||
    raw.includes("@")
  ) {
    return {
      allowed: false,
      category: "blocked-absolute-url",
      reason:
        "URL absolut / protocol-relative / ber-skema lain: prefetch hanya menerima path relay relatif; URL upstream absolut melewati relay + shim dan URL asing harus ditulis ulang ke /web/<host>/... dulu.",
    };
  }
  if (!raw.startsWith("/")) {
    return {
      allowed: false,
      category: "blocked-unknown",
      reason:
        "Bukan path absolut-relatif (harus diawali '/'): bentuk URL tidak dikenali sebagai path relay.",
    };
  }

  // Pisah path dari query/hash untuk penilaian pola path vs query.
  const hashIdx = raw.indexOf("#");
  const noHash = hashIdx === -1 ? raw : raw.slice(0, hashIdx);
  const qIdx = noHash.indexOf("?");
  const pathname = qIdx === -1 ? noHash : noHash.slice(0, qIdx);
  const pathAndQuery = noHash; // pola query butuh query string-nya.

  // 3. BLOCKLIST dulu — satu cocok = tolak, tanpa melihat allowlist.
  //    SATU pengecualian: shell login portal (/smaspergcikinijakarta/
  //    login) memang mengandung kata "login", tapi ia adalah
  //    SATU-SATUNYA halaman HTML Pijar yang di-allowlist (langkah 7:
  //    belum login, tanpa data per-pengguna, GET idempotent). Jadi pola
  //    blocked-auth dilewati bila path-nya persis shell login itu;
  //    halaman login lain (mis. /pijar/auth/.../login, /web/.../login)
  //    tetap ditolak.
  for (const { re, category, reason } of BLOCKED_PATTERNS) {
    if (category === "blocked-auth" && LOGIN_SHELL_RE.test(pathname)) {
      continue;
    }
    const target = category === "blocked-stateful-query" ? pathAndQuery : raw;
    if (re.test(target)) {
      return { allowed: false, category, reason };
    }
  }

  // Host ketat dalam bentuk absolut-relay lain: /web/<host> sudah
  // ditangkap pola di atas; tapi host ujian juga bisa muncul sebagai
  // path virtual — tolak bila segmen host-nya ada di EXAM_HOSTS.
  const webHostMatch = /^\/web\/([^/?#]+)/.exec(pathname);
  if (webHostMatch && (EXAM_HOSTS as readonly string[]).includes(webHostMatch[1] ?? "")) {
    return {
      allowed: false,
      category: "blocked-strict-site",
      reason:
        "Host ada di EXAM_HOSTS (cerminan lib/bridge-shim.ts): situs asesmen ketat; request di luar iframe tanpa shim = risiko strike.",
    };
  }

  // 4. ALLOWLIST — aset milik sendiri (tidak menyentuh upstream).
  if (OWN_ASSET_RE.test(pathname)) {
    return {
      allowed: true,
      category: "own-next-asset",
      reason:
        "Aset origin sendiri (/_next/static/* atau /shim.js): ber-hash/immutable, tidak pernah menyentuh upstream Pijar.",
    };
  }

  // 5. ALLOWLIST — aset statis ber-fingerprint di relay mana pun yang
  //    bukan ujian (ujian sudah ditolak di langkah 3). Ini mencakup
  //    boot preload portal (chunk 4293/1916/...1.23.3.js + 1916.css)
  //    dan aset statis generik. Syarat proxy.ts terpenuhi: GET,
  //    fingerprint di nama file, bukan HTML/JSON, tanpa Set-Cookie.
  const lastSeg = pathname.split("/").filter(Boolean).pop() ?? "";
  if (STATIC_EXT_RE.test(pathname) && hasFingerprint(lastSeg)) {
    return {
      allowed: true,
      category: "static-fingerprinted",
      reason:
        "Aset statis ber-fingerprint (versi/hash di nama file): konten tidak berubah tanpa ganti nama; proxy memberi cache immutable hanya untuk kelas ini.",
    };
  }

  // 6. ALLOWLIST — aset portal stabil-per-rilis tanpa fingerprint
  //    (main.css / 1916.css / firebase.js / font), HANYA di bawah
  //    prefix portal. Cache 1 jam (bukan immutable) — sesuai
  //    SHORT_CACHE_NAMES di lib/proxy.ts.
  const isPortalPath =
    pathname.startsWith("/pijar/portal/") ||
    pathname.startsWith("/smaspergcikinijakarta/") ||
    pathname === "/main.css" ||
    pathname === "/1916.css" ||
    pathname === "/firebase.js";
  if (
    isPortalPath &&
    (SHORT_CACHE_NAMES_RE.test(lastSeg) || /\.(?:woff2?|ttf|otf)$/i.test(lastSeg))
  ) {
    return {
      allowed: true,
      category: "static-short-cache",
      reason:
        "Aset portal stabil-per-rilis (main.css/1916.css/firebase.js/font): aman di-prefetch, tapi cache maksimal 1 jam — bukan immutable, karena nama file tidak berubah saat konten berubah.",
    };
  }

  // 7. ALLOWLIST — shell login portal (satu-satunya HTML Pijar).
  if (LOGIN_SHELL_RE.test(pathname)) {
    return {
      allowed: true,
      category: "pijar-public-shell",
      reason:
        "Shell login portal: belum login, tanpa data per-pengguna, GET idempotent. Satu-satunya halaman HTML Pijar yang boleh di-prefetch.",
    };
  }

  // 8. ALLOWLIST — halaman publik generik via /web/<host>/... (bukan
  //    host ujian — sudah ditolak langkah 3). GET halaman publik adalah
  //    perilaku browsing biasa; halaman itu tidak membawa sesi Pijar
  //    (proxy generik men-strip Cookie/Authorization) dan tidak
  //    mengeksekusi JS saat di-prefetch. Tetap tunduk pada aturan
  //    runtime: hanya atas intent, maks. 2 bersamaan, mati total saat
  //    ada tab ujian terbuka.
  if (pathname.startsWith("/web/")) {
    return {
      allowed: true,
      category: "generic-public-page",
      reason:
        "Halaman publik generik via relay /web/: GET biasa tanpa sesi Pijar (proxy generik men-strip Cookie/Authorization); hanya atas intent pengguna dan mati saat ada tab ujian terbuka.",
    };
  }

  // 9. DEFAULT-DENY. Sisa /pijar/* dan /pijar-api/* adalah API Pijar
  //    (data per-pengguna, GET bisa stateful) — tolak sebagai blocked-api.
  //    Selain itu, tolak sebagai tidak dikenal.
  if (pathname.startsWith("/pijar/") || pathname.startsWith("/pijar-api/")) {
    return {
      allowed: false,
      category: "blocked-api",
      reason:
        "Relay API Pijar non-statis: mengembalikan data per-pengguna (nilai/tugas/pembayaran) dan GET-nya bisa stateful (menandai dibaca, mencatat akses, memulai attempt); tidak boleh masuk cache prefetch.",
    };
  }
  return {
    allowed: false,
    category: "blocked-unknown",
    reason:
      "URL tidak ada di allowlist (default-deny): yang tidak dikenal tidak boleh di-prefetch — ragu-ragu berarti jangan jalan.",
  };
}

/**
 * Penjaga tunggal yang dipakai pemanggil. Mengembalikan boolean saja
 * supaya mudah dipakai di guard (`if (!isSafeToPrefetch(url)) return;`).
 * Untuk alasan penolakan (log/laporan), pakai classifyPrefetch().
 */
export function isSafeToPrefetch(input: string, method = "GET"): boolean {
  return classifyPrefetch(input, method).allowed;
}
