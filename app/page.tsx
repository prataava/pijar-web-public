"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  IDLE_WARM_DELAY_MS,
  IDLE_WARM_STAGGER_MS,
  STAGE_DEBOUNCE_MS,
  clearStagedAt,
  isExamTarget,
  isPrefetchable,
  isPristineLoginTab,
  isStagedKey,
  markStaged,
  recordPrefetchEvent,
  relayUrlForTab,
  takeStagedAt,
  targetsEqual,
} from "@/lib/prefetch";
import { classifyPrefetch, isSafeToPrefetch } from "@/lib/prefetch-safety";
/* FILE-VAULT: awal — import popup Simpanan File & Foto */
import FileVault from "../components/file-vault";
/* FILE-VAULT: akhir */

/* SHORTCUT-MAP: awal — ikon keyboard untuk item menu "Pintasan keyboard" */
function IconKeyboard() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20 5H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm-9 3h2v2h-2V8zm-4 0h2v2H7V8zm8 0h2v2h-2V8zm-4 4h2v2h-2v-2zm-4 0h2v2H7v-2zm8 0h2v2h-2v-2zm-8 4h8v2H7v-2zm10 0h2v2h-2v-2z" />
    </svg>
  );
}
/* SHORTCUT-MAP: akhir */

const REAL_HOST = "siswa.pijarsekolah.id";
const LOGIN_PATH = "/smaspergcikinijakarta/login";
const PORTAL_PREFIX = "/pijar/portal";
const WEB_PREFIX = "/web";
const SEARCH_HOST = "www.google.com";

type TabKind = "pijar" | "web";

type Tab = {
  id: string;
  kind: TabKind;
  /** Pijar: virtual path ("/smaspergcikinijakarta/login"). Web: path on the host ("/wiki/..."). */
  path: string;
  /** Web tabs only: the host (e.g. "example.com"). Empty for Pijar tabs. */
  host: string;
  reloadKey: number;
  /** Instant prefetch: a speculative background tab, hidden from the tab
   *  switcher until adopted (or dropped). Its iframe loads the target
   *  early; adopting it just activates an already-loading document. */
  staged?: boolean;
  /** Instant prefetch: a restored background tab whose iframe starts
   *  without `src` and is warmed when the app is idle (or on hover /
   *  activation). The active tab and exam tabs are never deferred. */
  deferred?: boolean;
  /** FIX-HISTORY-BACK: the iframe's `src` attribute, DECOUPLED from
   *  `path`. `path` is the tab's CURRENT page — synced from the iframe
   *  on every in-iframe navigation (link click, back/forward) for the
   *  address pill + title. `src` is the URL the parent last ASKED the
   *  iframe to load, and only changes on user-initiated navigations
   *  (address bar / Home / new tab / reload / desktop-mode toggle).
   *  Before this split, `src` was recomputed from `path` on every
   *  render, so every in-iframe navigation was followed ~1 s later by
   *  a redundant parent re-navigation to the same page +
   *  `?__pijar_desktop=1`: a duplicate history entry that made one
   *  back() land on the same page, and — after a back() traversal had
   *  committed — a fresh entry that truncated the forward entries, so
   *  history.forward() became a no-op. */
  src: string;
};

type Target = { kind: TabKind; host: string; path: string };

/** G-04: satu entri history outer (browser) mencerminkan satu langkah
 *  di dalam web — navigasi tab aktif, tab baru, atau pindah tab. */
type OuterEntry = { tabId: string; kind: TabKind; host: string; path: string };

const DESKTOP_WIDTH = 1280;
const MOBILE_WIDTH = 390;

/** FIX-NAV-GUARD: jendela guard pending-nav (P1-5).
 *  - PENDING_NAV_GUARD_MS (30 dtk, dulu 5 dtk): backstop bila `from` tidak
 *    tertangkap — laporan yang tidak cocok diabaikan selama ini. 5 dtk
 *    lebih pendek dari first-fetch relay ke origin lambat (~9–25 dtk),
 *    sehingga poll lokasi 300 ms me-revert tab ke halaman lama tepat saat
 *    guard kedaluwarsa (VERIFY-FROM-ZERO-REPORT.md §"Kegagalan").
 *  - PENDING_NAV_IN_FLIGHT_MS (45 dtk, selaras dengan waitIframeUrl 45 dtk
 *    di test-fake-all-detect): laporan dari dokumen lama (`from`) diabaikan
 *    selama ini — navigasi belum commit sama sekali, bukan navigasi basi.
 *  - B2.1: setelah cap habis, laporan LAMA (`from`) TIDAK PERNAH lagi
 *    diterima — laporan itu tetap diabaikan dan guard dipertahankan, jadi
 *    tab.path tidak bisa di-revert ke halaman lama (mis. login) oleh poll
 *    atau postMessage dari dokumen yang sudah ditinggalkan. Navigasi yang
 *    benar-benar commit membersihkan guard lewat laporan target atau
 *    lokasi ketiga; navigasi yang benar-benar gagal cukup membuat pill
 *    menampilkan target sementara iframe masih di halaman lama, dan
 *    tombol Muat ulang (yang membaca lokasi live) yang memperbaikinya.
 *    Toggle mode desktop / restore juga tidak lagi memakai path basi
 *    (lihat toggle + restore di bawah). */
const PENDING_NAV_GUARD_MS = 30_000;
const PENDING_NAV_IN_FLIGHT_MS = 45_000;

/** G-01 (mitigasi parent — deteksi + pemulihan; intersepsi location.* di
 *  non-Chromium mustahil dari shim): masa tenggang setelah tab terdeteksi
 *  di luar web sebelum parent mengembalikannya ke relay; batas pemulihan
 *  otomatis beruntun per tab (tanpa sinkronisasi sukses di antaranya);
 *  lama penanda "DIKEMBALIKAN KE WEB" tampil. */
const OUTSIDE_GRACE_MS = 2_000;
const MAX_AUTO_RECOVERIES = 3;
const RETURNED_BADGE_MS = 6_000;

let tabSeq = 0;
function newTab(
  path: string,
  kind: TabKind = "pijar",
  host = "",
  desktop = true,
): Tab {
  tabSeq += 1;
  const tab: Tab = {
    id: `tab-${Date.now()}-${tabSeq}`,
    kind,
    path,
    host,
    reloadKey: 0,
    src: "",
  };
  // FIX-HISTORY-BACK: the tab's initial src (with the desktop-mode
  // param, so the shim reads the mode before the SPA bundle runs).
  tab.src = iframeSrc(tab, desktop);
  return tab;
}

function searchTarget(query: string): Target {
  return {
    kind: "web",
    host: SEARCH_HOST,
    path: `/search?q=${encodeURIComponent(query)}`,
  };
}

/** Bersihkan teks seleksi sebelum dipakai sebagai kueri / salinan /
 *  terjemahan / soal ChatGPT (item 2, Des 2026):
 *  - rapikan spasi;
 *  - buang penanda catatan kaki yang ikut terseleksi dari halaman
 *    (mis. Wikipedia: "[note 1]", "[1]", "[catatan 1]", "[ref 1]") —
 *    penanda itu bukan bagian dari teks yang dimaksud user;
 *  - TIDAK PERNAH memotong kepala teks: teks lengkap dipertahankan,
 *    cap 500 karakter hanya memotong ujung (seperti sebelumnya).
 *  Corong tunggal: placeSelBubble (semua aksi gelembung membaca
 *  selBubble.text yang sudah bersih) + openGsheet/openTranslateSelection
 *  (kueri yang diketik langsung / dari address bar ikut dibersihkan).
 *  Root cause temuan live ("ynthesis[note 1] is a system of
 *  biological"): penanda "[note 1]" memang bagian dari text node
 *  halaman sehingga sel.toString() membawanya apa adanya; tidak ada
 *  jalur kode yang memotong kepala teks ("Photo" yang hilang di awal
 *  tidak bisa direproduksi dari kode — kemungkinan presisi drag saat
 *  tes live; dengan helper ini teks lengkap yang terseleksi selalu
 *  diteruskan utuh). */
function cleanSelectionText(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/\[\s*(?:note|catatan|ref|r)\s*\d+\s*\]/gi, "")
    .replace(/\[\d+\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

/** Resolve whatever the user typed in the address bar into a tab target:
 *  - a leading "/" -> Pijar path (existing behaviour)
 *  - the Pijar host -> Pijar tab (existing behaviour)
 *  - domain-like input, with or without scheme -> web tab via the generic relay
 *  - plain words -> search target (Google, via the relay). CATATAN: target
 *    itu TIDAK PERNAH jadi tab — navigateActive mengalihkan target
 *    pencarian ke sheet pencarian internal (/api/gsearch), karena Google
 *    lewat relay selalu kena /sorry/ + reCAPTCHA dari IP server (item 1,
 *    Des 2026). searchTarget dipertahankan sebagai bentuk target supaya
 *    resolveAddress tetap total; pengalihan terjadi di navigateActive.
 *  B2.3: fragment (#...) DIPERTAHANKAN pada path yang dihasilkan — link
 *  ujian ber-hash-routing (#/exam/..., #/token/...) kehilangan fragment
 *  bila dibuang di sini. Fragment dipisah SEBELUM host/path dipecah,
 *  supaya "example.com#/x" menghasilkan host "example.com", bukan
 *  "example.com#".
 *  B3 (multi-label): encoding SAMA dengan lib/proxy.ts saat ini
 *  (relayPrefixForHost / rewriteLocation): label digabung apa adanya
 *  dengan titik — a.b.pijarsekolah.id -> /pijar-api/a.b/... (satu segmen
 *  "a.b", tanpa encode). CATATAN: route app/pijar-api/[service] saat ini
 *  menolak titik (regex /^[a-z0-9-]+$/ -> 400) — agen proxy harus
 *  mengizinkan titik di segmen service agar bentuk ini lolos; parent
 *  tidak meng-encode lain supaya tetap konsisten dengan proxy. */
function resolveAddress(raw: string): Target {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: "pijar", host: "", path: LOGIN_PATH };
  if (trimmed.startsWith("/")) {
    return { kind: "pijar", host: "", path: trimmed };
  }
  let s = trimmed;
  const scheme = s.match(/^([a-z][a-z0-9+.-]*):\/\//i);
  if (scheme) {
    const name = (scheme[1] ?? "").toLowerCase();
    if (name !== "http" && name !== "https") return searchTarget(trimmed);
    s = s.slice(scheme[0].length);
  }
  s = s.replace(/^\/+/, "");
  const hashIdx = s.indexOf("#");
  const hash = hashIdx === -1 ? "" : s.slice(hashIdx);
  const noHash = hashIdx === -1 ? s : s.slice(0, hashIdx);
  const slash = noHash.indexOf("/");
  const first = slash === -1 ? noHash : noHash.slice(0, slash);
  const rest = slash === -1 ? "" : noHash.slice(slash);
  const lowerFirst = first.toLowerCase();
  if (lowerFirst === REAL_HOST || lowerFirst.startsWith(`${REAL_HOST}:`)) {
    return { kind: "pijar", host: "", path: (rest || "/") + hash };
  }
  // Any other *.pijarsekolah.id host (e.g. exam.pijarsekolah.id/cbt/...)
  // is a Pijar tab served through its /pijar-api/<service> relay — NOT a
  // generic web tab, so the bridge shim (stay-put / anti-detect) stays in
  // play. The shim reports the relay path back, and iframeSrc keeps it
  // verbatim (no /pijar/portal prefix).
  if (lowerFirst === "pijarsekolah.id" || lowerFirst.endsWith(".pijarsekolah.id")) {
    const label =
      lowerFirst === "pijarsekolah.id"
        ? "pijarsekolah.id"
        : lowerFirst.slice(0, -".pijarsekolah.id".length);
    return { kind: "pijar", host: "", path: `/pijar-api/${label}${rest || "/"}${hash}` };
  }
  if (first.includes(".")) {
    return { kind: "web", host: lowerFirst, path: (rest || "/") + hash };
  }
  return searchTarget(trimmed);
}

/** Parse a relay path (dari shim via postMessage `pijar-open-tab`) menjadi
 *  Target tab. Kontrak: path "/pijar-api/exam/..." atau "/web/<host>/..."
 *  (boleh membawa query + fragment); "/pijar/portal/..." dipetakan ke
 *  virtual path Pijar, "/pijar/<relay-tetap>/..." disimpan verbatim.
 *  Path di luar ketiga prefix relay -> null (diabaikan, tanpa ack). */
function targetFromRelayPath(rawPath: string): Target | null {
  if (rawPath.startsWith(`${WEB_PREFIX}/`)) {
    const rest = rawPath.slice(WEB_PREFIX.length + 1);
    const hashIdx = rest.indexOf("#");
    const hash = hashIdx === -1 ? "" : rest.slice(hashIdx);
    const noHash = hashIdx === -1 ? rest : rest.slice(0, hashIdx);
    const slash = noHash.indexOf("/");
    const host = slash === -1 ? noHash : noHash.slice(0, slash);
    const path = (slash === -1 ? "/" : noHash.slice(slash)) + hash;
    if (!host) return null;
    return { kind: "web", host, path };
  }
  if (rawPath.startsWith("/pijar-api/")) {
    return { kind: "pijar", host: "", path: rawPath };
  }
  if (rawPath === PORTAL_PREFIX || rawPath.startsWith(`${PORTAL_PREFIX}/`)) {
    const p = rawPath.slice(PORTAL_PREFIX.length) || "/";
    return { kind: "pijar", host: "", path: p };
  }
  if (rawPath.startsWith("/pijar/")) {
    // Relay Pijar tetap lain (/pijar/auth/...) — simpan verbatim;
    // iframeSrc memakai path /pijar/... apa adanya (bukan + /pijar/portal).
    return { kind: "pijar", host: "", path: rawPath };
  }
  return null;
}

/** Normalise whatever the iframe reported into a Pijar virtual path. */
function normalisePijarPath(raw: string): string {
  let s = raw.trim();
  if (!s) return LOGIN_PATH;
  s = s.replace(/^https?:\/\//i, "");
  if (s.startsWith(REAL_HOST)) s = s.slice(REAL_HOST.length);
  if (s.startsWith(PORTAL_PREFIX)) s = s.slice(PORTAL_PREFIX.length);
  // Relay paths (/pijar-api/exam/...) are already the tab's real path:
  // keep them verbatim so a reload/tab-switch re-opens the same relay
  // instead of prepending /pijar/portal (which would 404 on the portal).
  if (s.startsWith("/pijar-api/")) return s.split("#")[0] || "/";
  if (!s.startsWith("/")) s = `/${s}`;
  return s.split("#")[0] || "/";
}

/** Prefix relay exam — shim men-strip prefix ini via history.replaceState
 *  di awal boot SPA ujian, sehingga location.pathname iframe menjadi
 *  /cbt/<uuid> (atau /login, /logout saat SPA redirect tanpa token).
 *  Tanpa basename, router SPA ujian me-render 404-nya sendiri bila
 *  melihat pathname /pijar-api/exam/cbt/<uuid> — karena itu shim yang
 *  men-strip, BUKAN parent yang me-rewrite URL.
 *  Parent HARUS memetakan pathname hasil-strip itu kembali ke relay exam
 *  untuk pill alamat + judul tab — dan JANGAN PERNAH me-re-navigasi
 *  iframe karena path itu (iframe sudah benar; yang dipakai toggle /
 *  restore / reload adalah path relay exam, bukan hasil-strip). */
const EXAM_RELAY_PREFIX = "/pijar-api/exam";

/** True bila pathname adalah route SPA ujian hasil-strip shim exam. */
function isExamStrippedPath(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname === "/logout" ||
    pathname.startsWith("/cbt/")
  );
}

/** Port relay exam (":8443") yang berlaku untuk tab ini, atau "" bila
 *  relay exam tanpa port.
 *
 *  Sumber, berurutan:
 *   1. Konteks tab — segmen pertama tab.path sendiri:
 *      `/pijar-api/exam:8443/...` -> ":8443". Ini sumber utama: per-tab,
 *      dan bertahan selama tab.path disinkronkan dari lokasi live.
 *   2. Cookie exam `__pijar_exam` ("1" / "1:<port>", format yang sama
 *      dengan yang dibaca middleware) — penyelamat bila tab.path sudah
 *      kehilangan port (mis. tab dipulihkan dari sessionStorage yang
 *      tersimpan sebelum perbaikan ini, saat poll sudah menimpa path
 *      dengan hasil pemetaan tanpa port). Cookie ini dibaca dari
 *      document.cookie parent: iframe exam satu origin dengan parent,
 *      jadi cookie yang dipasang shim terlihat di sini.
 *  `__pijar_exam_srv` TIDAK bisa dibaca dari page JS (HttpOnly) — itu
 *  hanya dipakai middleware di sisi server (dan di sana sudah benar).
 *  ":443" diperlakukan sebagai tanpa suffix (443 = default https),
 *  persis seperti parseExamCookie di middleware. Nilai di luar
 *  1..65535 atau format lain diabaikan (fail closed -> tanpa port). */
function examPortSuffix(tabPath: string | undefined): string {
  if (tabPath) {
    const m = /^\/pijar-api\/exam:(\d{1,5})(?=\/|$)/.exec(tabPath);
    if (m) {
      const port = Number(m[1]);
      if (port >= 1 && port <= 65535 && port !== 443) return `:${port}`;
      return "";
    }
  }
  try {
    const raw = document.cookie
      .split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith("__pijar_exam="));
    if (raw) {
      const value = decodeURIComponent(raw.slice("__pijar_exam=".length));
      const m = /^1(?::(\d{1,5}))?$/.exec(value);
      if (m) {
        const port = m[1] ? Number(m[1]) : 0;
        if (port >= 1 && port <= 65535 && port !== 443) return `:${port}`;
      }
    }
  } catch {
    // document.cookie tidak tersedia / nilai rusak — tanpa port.
  }
  return "";
}

/** Petakan pathname hasil-strip shim exam kembali ke path relay exam,
 *  berdasarkan path tab saat ini. Hanya berlaku bila tab adalah tab relay
 *  exam (path diawali /pijar-api/exam) — tab portal/generik tidak pernah
 *  punya pathname /cbt/... atau /login bare, jadi tidak ada ambiguitas.
 *  Port relay DIPERTAHANKAN (G-08 follow-up): tab exam ber-port
 *  (/pijar-api/exam:8443) yang pathname-nya di-strip shim kembali ke
 *  /pijar-api/exam:8443/... — bukan ke relay polos — supaya toggle
 *  desktop / restore / reload yang digerakkan parent tidak mendarat di
 *  server exam yang salah. Mengembalikan null bila bukan kasus
 *  exam-strip. */
function examRelayPath(
  tabPath: string | undefined,
  pathname: string,
): string | null {
  if (!tabPath || !tabPath.startsWith(EXAM_RELAY_PREFIX)) return null;
  if (!isExamStrippedPath(pathname)) return null;
  return `${EXAM_RELAY_PREFIX}${examPortSuffix(tabPath)}${pathname}`;
}

/** Samakan dua path dengan toleransi encoding URL: `link=https://…` (mentah,
 * dari postMessage pertama) dan `link=https%3A%2F%2F…` (ternormalisasi
 * browser/proxy) adalah halaman yang sama. Tanpa ini, parent menulis
 * tab.path bolak-balik mentah→encode→… dan setiap perubahan src me-reload
 * iframe — persis race yang membuat tombol `#wopen` suite anti-detect
 * terlepas dari DOM dan flaky 48/51. */
function samePath(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return decodeURIComponent(a) === decodeURIComponent(b);
  } catch {
    return false;
  }
}

/** Buang fragment (#...) dari sebuah path untuk perbandingan lokasi. */
function stripHash(p: string): string {
  const i = p.indexOf("#");
  return i === -1 ? p : p.slice(0, i);
}

/** Samakan dua target navigasi (kind + host + path dengan toleransi encoding). */
function sameTarget(a: Target, b: Target): boolean {
  return a.kind === b.kind && a.host === b.host && samePath(a.path, b.path);
}

/** Kunci stabil sebuah target — dipakai indikator/dedupe navigasi in-flight. */
function navTargetKey(t: Target): string {
  return `${t.kind}:${t.host}:${t.path}`;
}

/** Parse an iframe's current relay location into a tab target. The iframe
 *  is same-origin, so the parent can read contentWindow.location directly.
 *  `__pijar_desktop` is stripped: it is an internal param, not part of the
 *  tab's path. Returns null when the location is not a relay URL yet
 *  (about:blank while loading).
 *  B2.3: `hash` (loc.hash, termasuk "#") ikut disimpan di path — halaman
 *  hash-routing akan kehilangan rutenya bila poll/postMessage memangkas
 *  fragment di setiap tick.
 *  `tabPath` (path tab saat ini) adalah konteks untuk pemetaan exam-strip:
 *  bila iframe adalah tab relay exam dan location.pathname-nya hasil-strip
 *  shim (/cbt/..., /login, /logout), path dikembalikan ke relay exam
 *  (/pijar-api/exam/...). Tanpa konteks ini, poll akan menulis path
 *  hasil-strip ke tab dan toggle/restore me-reload /pijar/portal/cbt/...
 *  (404). Iframe TIDAK PERNAH di-re-navigasi karena path ini — yang
 *  dipakai toggle/reload/restore adalah path relay hasil pemetaan. */
function parseRelayLocation(pathname: string, search: string, hash = "", tabPath?: string): Target | null {
  const params = new URLSearchParams(search);
  params.delete("__pijar_desktop");
  const qs = params.toString();
  const query = qs ? `?${qs}` : "";
  if (pathname.startsWith(`${WEB_PREFIX}/`)) {
    const rest = pathname.slice(WEB_PREFIX.length + 1);
    const slash = rest.indexOf("/");
    const host = slash === -1 ? rest : rest.slice(0, slash);
    const path = slash === -1 ? "/" : rest.slice(slash);
    if (!host) return null;
    return { kind: "web", host, path: path + query + hash };
  }
  if (pathname.startsWith("/pijar-api/")) {
    return { kind: "pijar", host: "", path: pathname + query + hash };
  }
  // Pathname hasil-strip shim exam — petakan kembali ke relay exam
  // (hanya bila tab ini memang tab relay exam; lihat examRelayPath).
  const exam = examRelayPath(tabPath, pathname);
  if (exam) {
    return { kind: "pijar", host: "", path: exam + query + hash };
  }
  if (pathname.startsWith(PORTAL_PREFIX)) {
    return { kind: "pijar", host: "", path: normalisePijarPath(pathname) + query + hash };
  }
  if (pathname.startsWith("/")) {
    // Virtual Pijar path (middleware rewrites it to the portal server-side,
    // but location.pathname keeps the virtual form).
    return { kind: "pijar", host: "", path: normalisePijarPath(pathname) + query + hash };
  }
  return null;
}

/** What the address pill shows for a tab (no scheme, like a browser omnibox). */
function displayAddress(tab: Tab): string {
  if (tab.kind === "web") return `${tab.host}${tab.path}`;
  if (tab.path.startsWith("/pijar-api/")) {
    const rest = tab.path.slice("/pijar-api/".length);
    const slash = rest.indexOf("/");
    const svc = slash === -1 ? rest : rest.slice(0, slash);
    const tail = slash === -1 ? "" : rest.slice(slash);
    return `${svc}.pijarsekolah.id${tail}`;
  }
  return `${REAL_HOST}${tab.path}`;
}

function titleFor(tab: Tab): string {
  if (tab.kind === "web") {
    if (tab.host === SEARCH_HOST && tab.path.startsWith("/search")) {
      return "Pencarian Google";
    }
    return tab.host;
  }
  if (tab.path === LOGIN_PATH || tab.path.endsWith("/login")) return "Login Pijar";
  // REBRAND-V2: tab ujian memakai judul tab SPA ujian Pijar sendiri
  // ("Asesmen - Pijar Sekolah") — sama seperti tab exam.pijarsekolah.id
  // asli di screenshot user. Sebelumnya label strip tab ujian adalah
  // uuid mentah dari segmen terakhir path.
  if (
    tab.path.startsWith(EXAM_RELAY_PREFIX) ||
    tab.path.includes("/cbt/")
  )
    return "Asesmen - Pijar Sekolah";
  const segs = tab.path.split("/").filter(Boolean);
  const lastRaw = segs.length > 0 ? segs[segs.length - 1] : "";
  // B2.3: judul tidak membawa fragment hash-routing (#/exam/...).
  const last = (lastRaw ?? "").split("#")[0] ?? "";
  if (!last) return "Pijar Sekolah";
  // P1-4: path bisa berisi % yang tidak valid (ketik /%ZZ, atau postMessage
  // dari halaman dalam) — decodeURIComponent melempar URIError dan akan
  // memutihkan seluruh aplikasi saat render. Fallback ke string mentah.
  let pretty: string;
  try {
    pretty = decodeURIComponent(last);
  } catch {
    pretty = last;
  }
  pretty = pretty.replace(/[-_]+/g, " ").trim();
  return pretty.charAt(0).toUpperCase() + pretty.slice(1);
}

/** Judul <title> browser untuk tab aktif (REBRAND-V2): meniru judul tab
 *  Pijar asli — tab ujian "Asesmen - Pijar Sekolah", tab portal
 *  "Pijar Sekolah", tab generik judul situsnya (atau "Pijar Sekolah"
 *  bila host kosong). */
function documentTitleFor(tab: Tab): string {
  if (
    tab.kind === "pijar" &&
    (tab.path.startsWith(EXAM_RELAY_PREFIX) || tab.path.includes("/cbt/"))
  )
    return "Asesmen - Pijar Sekolah";
  if (tab.kind === "web") return tab.host || "Pijar Sekolah";
  return "Pijar Sekolah";
}

/** Persistensi tab (P1-6): daftar tab + tab aktif + mode desktop disimpan
 * di sessionStorage parent dan dipulihkan saat mount, supaya reload halaman
 * luar tidak menghapus semua tab (termasuk tab ujian). sessionStorage, bukan
 * localStorage: state ini hanya hidup selama sesi tab browser. */
const PERSIST_KEY = "pijar-web-public:tabs-v1";
type PersistedState = { tabs: Tab[]; activeId: string; desktopMode: boolean };
function readPersistedState(): PersistedState | null {
  try {
    const raw = window.sessionStorage.getItem(PERSIST_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<PersistedState>;
    if (!Array.isArray(data.tabs) || data.tabs.length === 0) return null;
    const valid = data.tabs
      .filter(
        (t): t is Tab =>
          !!t &&
          typeof t.id === "string" &&
          (t.kind === "pijar" || t.kind === "web") &&
          typeof t.path === "string" &&
          t.path.startsWith("/") &&
          typeof t.host === "string" &&
          typeof t.reloadKey === "number",
      )
      // Instant prefetch: staged tabs were speculative — they never restore.
      .filter((t) => !t.staged)
      .slice(0, 20);
    if (valid.length === 0) return null;
    const activeId =
      typeof data.activeId === "string" &&
      valid.some((t) => t.id === data.activeId)
        ? data.activeId
        : valid[0].id;
    // Instant prefetch: restored BACKGROUND tabs start deferred (iframe
    // without src) and are warmed when idle — a reload with many tabs no
    // longer boots them all at once against the active tab. The active tab
    // and exam tabs always load eagerly, exactly as before.
    const tabs = valid.map((t) => ({
      id: t.id,
      kind: t.kind,
      path: t.path,
      host: t.host,
      reloadKey: t.reloadKey,
      // FIX-HISTORY-BACK: `src` is never trusted from storage — the
      // restore effect below recomputes it from the synced path.
      src: "",
      deferred:
        t.id !== activeId &&
        !isExamTarget({ kind: t.kind, host: t.host, path: t.path }),
    }));
    return {
      tabs,
      activeId,
      desktopMode: typeof data.desktopMode === "boolean" ? data.desktopMode : true,
    };
  } catch {
    return null;
  }
}

function IconHome() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 5.69 17 10.19V18h-2v-6H9v6H7v-7.81l5-4.5M12 3 2 12h3v8h6v-6h2v6h6v-8h3L12 3z" />
    </svg>
  );
}
function IconReload() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M17.65 6.35A8 8 0 1 0 19.73 14h-2.08a6 6 0 1 1-1.41-6.24L13 11h7V4l-2.35 2.35z" />
    </svg>
  );
}
/** G-04: tombol Back/Forward parent — traverse NATIVE iframe. */
function IconBack() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
    </svg>
  );
}
function IconForward() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z" />
    </svg>
  );
}
function IconDots() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 8a2 2 0 1 0-2-2 2 2 0 0 0 2 2zm0 2a2 2 0 1 0 2 2 2 2 0 0 0-2-2zm0 6a2 2 0 1 0 2 2 2 2 0 0 0-2-2z" />
    </svg>
  );
}
function IconTabs() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="7" y="7" width="13" height="13" rx="2" />
      <path d="M17 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h2" />
    </svg>
  );
}
function IconLock() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M18 8h-1V6a5 5 0 0 0-10 0v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zm-6 9a2 2 0 1 1 2-2 2 2 0 0 1-2 2zM9 8V6a3 3 0 0 1 6 0v2H9z" />
    </svg>
  );
}
function IconPlus() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
    </svg>
  );
}
function IconDesktop() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M21 2H3a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h7v2H8v2h8v-2h-2v-2h7a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zm0 14H3V4h18v12z" />
    </svg>
  );
}
function IconTranslate() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12.87 15.07l-2.54-2.51.03-.03A17.52 17.52 0 0 0 14.07 6H17V4h-7V2H8v2H1v2h11.17C11.5 9.92 10.44 13.32 9.3 16.1c-.55-.46-1.06-.96-1.5-1.49L6.4 16c.7.7 1.4 1.3 2.13 1.84-.4.78-.76 1.47-1.04 2.03l1.9 1.02c.3-.63.65-1.36 1.04-2.14.87.45 1.78.83 2.72 1.14l.72-1.82zM6.97 9.4l1.75 4.06c.44-1.36.86-2.8 1.2-4.06H6.97zm9.86 9.1c-.2-.2-.36-.45-.36-.74 0-.29.16-.54.36-.74l2.5-2.5 2.5 2.5c.2.2.36.45.36.74 0 .29-.16.54-.36.74l-2.5 2.5-2.5-2.5z" />
    </svg>
  );
}
/** Label sumber terjemahan untuk footer sheet (nilai `source` dari
 *  /api/translate: "google-gtx" | "google-dict" | "mixed").
 *  "google-dict" = mesin ketiga (item 5, Des 2026): kamus Google — tetap
 *  berlabel "Google Translate", bukan string mentah. MyMemory DIHAPUS
 *  dari rantai ronde 2 (ITEM 1) — "mixed" kini hanya campuran dua
 *  jalur Google, jadi labelnya "Google Translate". */
function translateSourceLabel(source: string): string {
  if (source === "google-gtx") return "Google Translate";
  if (source === "google-dict") return "Google Translate";
  if (source === "mixed") return "Google Translate";
  return source ? source : "penerjemah otomatis";
}
function IconCopy() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M16 1H4a2 2 0 0 0-2 2v14h2V3h12V1zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11v14z" />
    </svg>
  );
}
function IconOpen() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z" />
    </svg>
  );
}
function IconExpand() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z" />
    </svg>
  );
}
/* FILE-VAULT: awal — ikon folder untuk item menu "File Saya" */
function IconFolder() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2z" />
    </svg>
  );
}
/* FILE-VAULT: akhir */

/** Iframe URL for a navigation the PARENT initiates: the parent's
 *  desktop-mode choice travels as a query param the proxy strips before
 *  forwarding upstream (see lib/proxy.ts); the bridge shim reads it
 *  before the SPA bundle runs. Changing the param reloads the iframe
 *  (same path, session kept via first-party cookies).
 *  FIX-HISTORY-BACK: this is used ONLY for parent-initiated navigations
 *  (newTab / navigateActive / reloadActive / desktop-mode toggle /
 *  session restore). It is deliberately NOT called from the render path
 *  anymore: the rendered `src` is the tab's stored `src`, so syncing a
 *  tab's path from an in-iframe navigation can never re-navigate the
 *  iframe. Takes a Target (kind/host/path) so callers can build the URL
 *  for a navigation target that is not a tab yet.
 *  BATCH-2 MERGE (mobile + prefetch): the param comes from
 *  `desktopStamp` — the mode as of the tab's last navigation / reload /
 *  new tab, NOT the live toggle state (see desktopStampRef). The URL
 *  itself is built by relayUrlForTab (lib/prefetch.ts); the staged-
 *  prefetch machinery keys on this exact URL. INSTANT-REBASE:
 *  relayUrlForTab preserves the two behaviours the prefetch patch did
 *  not know about — /pijar/ paths verbatim and the B2.3 fragment rule
 *  (param before "#"). */
function iframeSrc(
  tab: { kind: TabKind; host: string; path: string },
  desktopStamp: boolean,
): string {
  // Relay URL incl. the desktop-mode param — see lib/prefetch.ts
  // (relayUrlForTab); the staged-prefetch machinery keys on this URL.
  return relayUrlForTab(tab, desktopStamp);
}

export default function Page() {
  // P1-6: initializer SELALU default — restore tab tersimpan dilakukan di
  // effect setelah mount (lihat di bawah). Membaca sessionStorage di
  // initializer membuat render klien pertama berbeda dari SSR → React
  // hydration error #418 dan seluruh pohon di-render ulang.
  const [tabs, setTabs] = useState<Tab[]>(() => [newTab(LOGIN_PATH)]);
  const [activeId, setActiveId] = useState<string>(() => tabs[0].id);
  /** Tab "hangat": tab non-aktif yang TERAKHIR aktif — satu-satunya tab
   *  non-aktif yang lapis render-nya dipertahankan hidup
   *  (.tab-inactive, visibility:hidden). Tab non-aktif lainnya "dingin"
   *  (.tab-cold, display:none seperti dulu). Tanpa batas ini, N tab
   *  berat yang semuanya tetap me-render penuh akan berebut CPU/GPU
   *  dengan tab aktif — di viewport 1280 (scale 1) itu justru
   *  memperlambat switch. Pola pakai yang umum (bolak-balik 2 tab)
   *  selalu hangat↔hangat karena tab yang ditinggal selalu jadi warm. */
  const [warmId, setWarmId] = useState<string | null>(null);
  const [desktopMode, setDesktopMode] = useState(true);
  const [chromeHidden, setChromeHidden] = useState(false);
  /** Ukuran area konten (px) — dasar faktor scale mode desktop. */
  const [viewportWidth, setViewportWidth] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  /* Mirror ref menuOpen untuk listener keydown (pola sama seperti
     vaultOpenRef / shortcutsOpenRef): listener Esc di bawah hanya
     di-re-register sekali (dep []), jadi tanpa ref ini ia membaca
     menuOpen basi dan Esc tidak pernah menutup menu (tes live 3 Des
     20:22-20:47: Esc saat menu terbuka = no-op). */
  const menuOpenRef = useRef(false);
  useEffect(() => {
    menuOpenRef.current = menuOpen;
  }, [menuOpen]);
  /* FILE-VAULT: awal — state popup Simpanan File & Foto */
  const [vaultOpen, setVaultOpen] = useState(false);
  /* Mirror ref vaultOpen untuk listener keydown (pola sama seperti
     shortcutsOpenRef di bawah): closure listener Esc Chrome-hidden
     hanya di-re-register saat chromeHidden berubah, jadi tanpa ref
     ini ia membaca vaultOpen basi. */
  const vaultOpenRef = useRef(false);
  useEffect(() => {
    vaultOpenRef.current = vaultOpen;
  }, [vaultOpen]);
  /* FILE-VAULT: akhir */

  /* SHORTCUT-MAP: awal — state panel "Pintasan keyboard" (daftar semua
     shortcut, dibuka dari menu ⋮) + mirror ref-nya untuk listener keydown
     (lihat efek SHORTCUT-MAP di bawah). */
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const shortcutsOpenRef = useRef(false);
  useEffect(() => {
    shortcutsOpenRef.current = shortcutsOpen;
  }, [shortcutsOpen]);
  /** Mirror ref untuk dispatcher shortcut (diisi tiap render oleh efek di
   *  bawah runShortcut) — supaya listener keydown + handler postMessage
   *  dari shim selalu memanggil versi terbaru tanpa re-register listener.
   *  Pola ref-mirror sama seperti activeIdRef / trPageRef di file ini. */
  const runShortcutRef = useRef<(combo: string) => boolean>(() => false);
  /* SHORTCUT-MAP: akhir */

  /* FILE-VAULT-SHORTCUT: Ctrl+Shift+F membuka/menutup popup "File Saya"
     dengan cepat. Abaikan saat sedang mengetik di input/textarea/select
     atau saat tombol diulang (repeat), supaya tidak mengganggu ketikan. */
  useEffect(() => {
    const onVaultKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || !e.shiftKey || e.key.toLowerCase() !== 'f') return;
      if (e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      setMenuOpen(false);
      setVaultOpen((v) => !v);
    };
    window.addEventListener('keydown', onVaultKey);
    return () => window.removeEventListener('keydown', onVaultKey);
  }, []);
  /* SHORTCUT-MAP: awal — satu listener untuk semua shortcut web
     (Ctrl+Alt+<huruf>, pola sama seperti FILE-VAULT-SHORTCUT di atas).
     Ctrl+Shift+F TIDAK disentuh — tetap di listener-nya sendiri dan
     lolos dari guard di sini karena altKey-nya false.
     - Abaikan tombol yang diulang (repeat), supaya tidak mengganggu
       ketikan.
     - R2-ITEM3 (3a): kombinasi TERDAFTAR jalan JUGA saat fokus di
       input/textarea/select/contentEditable (mis. address bar) —
       cermin PAKSA-DARI-INPUT di shim bridge (lib/bridge-shim.ts):
       tidak satu pun kombinasi terdaftar yang memasukkan teks, dan
       pada layout yang memakai Ctrl+Alt sebagai AltGr, e.key-nya
       karakter hasil (mis. "@") bukan huruf dasar, sehingga tidak
       cocok dengan runShortcut dan ketikan tetap jalan. Guard
       editable yang lama (return dini untuk SEMUA tombol dari input)
       membuat Ctrl+Alt+G mati total saat address bar difokuskan
       (terbukti harness S1b) — jadi guard itu DIHAPUS di listener
       ini: listener ini hanya pernah bertindak untuk kombinasi
       terdaftar (runShortcut menolak sisanya tanpa efek samping),
       dan tombol lain lolos tanpa preventDefault.
     - R2-MERGE: pengecualian untuk "m" — Ctrl+Alt+M saat fokus di
       input/address bar TETAP diabaikan seperti sebelum ronde 2
       (keputusan user pending); lihat carve-out di onWebKey.
     - preventDefault hanya untuk kombinasi yang dikenali (runShortcut
       mengembalikan true).
     - Esc dikecualikan dari guard mengetik: Esc di address bar sudah
       blur (onKeyDown input) dan Esc harus tetap menutup sheet / panel
       pintasan / menu. Bila sheet/panel/menu terbuka, hentikan propagasi supaya
       handler Esc yang sudah ada (vault, restore Chrome) tidak ikut
       jalan di tekanan yang sama — urutan prioritas §4.3 peta:
       sheet → panel pintasan → menu → (vault → tampilkan Chrome, oleh handler
       lama). Bila sheet/panel/menu tertutup, Esc dibiarkan lewat ke handler
       lama seperti biasa. */
  useEffect(() => {
    const onWebKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.key === "Escape") {
        if (
          gsheetRef.current ||
          shortcutsOpenRef.current ||
          menuOpenRef.current
        ) {
          e.preventDefault();
          e.stopImmediatePropagation();
          runShortcutRef.current("esc");
        }
        return;
      }
      if (!e.ctrlKey || !e.altKey || e.shiftKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      // R2-MERGE: Ctrl+Alt+M saat fokus di input/address bar DIKECUALIKAN
      // dari penghapusan guard (3a) — keputusan user soal M di address bar
      // masih pending, ronde 2 tidak menyentuhnya. Guard editable lama
      // dipertahankan HANYA untuk "m" (menu); kombinasi terdaftar lain
      // tetap jalan dari input.
      if (k === "m") {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable)
        ) {
          return;
        }
      }
      if (!runShortcutRef.current(k)) return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onWebKey);
    return () => window.removeEventListener("keydown", onWebKey);
  }, []);
  /* SHORTCUT-MAP: akhir */
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  /** GOOGLE SELECTION-SEARCH (Des 2026, lihat video referensi user):
   *  gelembung kecil di dekat teks yang diseleksi di dalam iframe
   *  ("G Cari di Google" + "Salin") dan bottom sheet hasil pencarian.
   *  Sheet TIDAK LAGI memakai iframe Google: Google memblokir IP server
   *  dengan /sorry/ (dan parse server-side hanya shell kosong), jadi
   *  sheet memakai daftar hasil dari /api/gsearch (Brave bila key
   *  dipasang, fallback scrape Bing + filter keamanan/relevansi ketat —
   *  lihat app/api/gsearch/route.ts). Klik hasil membuka tab biasa di
   *  dalam web via relay. Sumber seleksi: shim postMessage
   *  `pijar-selection` (jalur utama) + poll fallback 300 ms yang membaca
   *  getSelection() iframe aktif langsung (same-origin). Bubble HANYA
   *  tampil bila sheet tertutup. SETIAP aksi gelembung (Salin / Cari di
   *  Google / Terjemah / ChatGPT) menutup gelembung DAN menghapus
   *  seleksi di iframe (clearFrameSelection) — jadi menutup sheet TIDAK
   *  lagi memunculkan kembali gelembung; gelembung baru hanya muncul
   *  bila user menyeleksi teks lagi. Perilaku lama (seleksi dibiarkan,
   *  gelembung bangkit lagi sesudah sheet ditutup) terbukti jadi bug
   *  "nge-stay" di uji ulang 3 Des 2026 (item 1) — jangan dikembalikan. */
  type SelRect = {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  };
  type SelBubble = { text: string; x: number; y: number };
  type GSheet = {
    query: string;
    state: "open" | "peek";
    mode: "search" | "translate" | "ocr";
  };
  type GSearchResult = {
    title: string;
    url: string;
    snippet: string;
    displayUrl: string;
  };
  type GSearchState = {
    status: "loading" | "ok" | "empty" | "blocked" | "error";
    results: GSearchResult[];
    source: string;
    message?: string;
  };
  /** TERJEMAH SELEKSI (Des 2026): hasil POST /api/translate untuk teks
   *  di gelembung seleksi — ditampilkan dengan REUSE shell .gsheet
   *  (mode "translate"), bukan sheet kedua. */
  type TSelState = {
    status: "loading" | "ok" | "error";
    original: string;
    translated: string;
    source: string;
    message?: string;
    /** Teks sudah Bahasa Indonesia (skipped server) — tampilkan
     *  pemberitahuan, bukan terjemahan. */
    skipped?: boolean;
  };
  const [tsel, setTsel] = useState<TSelState | null>(null);
  const tselFetchedRef = useRef("");
  const tselLatestRef = useRef("");
  /** PANEL HASIL OCR (Des 2026, item 5): hasil OCR sebelumnya HANYA
   *  ditempel sebagai overlay di atas gambar (in-place) + toast —
   *  tidak ada teks yang bisa dibaca/disalin di satu tempat. Panel ini
   *  memakai shell .gsheet yang sama (mode "ocr"): daftar baris OCR
   *  (teks asli + terjemahan bila ada) + tombol "Salin teks OCR".
   *  Diisi runOcrTranslate untuk jalan OCR MANUAL (toggle "Terjemah
   *  gambar (OCR)") — jalan terjemah halaman TIDAK membuka panel
   *  (mengganggu bacaan). ocrRunRef membedakan run baru (ganti isi)
   *  dari gambar berikutnya dalam run yang sama (tambah isi). */
  type OcrPanelLine = { original: string; translated: string };
  const [ocrLines, setOcrLines] = useState<OcrPanelLine[]>([]);
  const ocrRunRef = useRef<{ tabId: string; requestId: number } | null>(
    null,
  );
  /** TERJEMAH HALAMAN (Des 2026): status per tab, IN-MEMORY saja —
   *  jangan masuk PersistedState (dokumen baru = shim baru, status
   *  harus di-re-kirim saat onLoad; reloadKey/src tidak boleh membawa
   *  status terjemah). Pola cermin ref seperti readyByTab (792–796). */
  type TrPageEntry = { enabled: boolean; done: number; total: number };
  const [trPage, setTrPage] = useState<Record<string, TrPageEntry>>({});
  const trPageRef = useRef(trPage);
  useEffect(() => {
    trPageRef.current = trPage;
  }, [trPage]);
  // Cache klien teks-asli -> terjemahan (pola cache gsearch) supaya
  // navigasi ulang / node berulang tidak mem-fetch ulang.
  const trCacheRef = useRef(new Map<string, string>());
  // PACER terjemah (DESAIN §D4a, 3 Des 2026): token bucket SATU untuk
  // SEMUA POST /api/translate dari halaman ini (teks halaman + OCR +
  // seleksi). Kapasitas 6 (burst), isi ulang 1 token per 2,5 dtk =
  // 24 req/menit — margin 20% di bawah limiter route (30/menit),
  // supaya laju kirim tidak pernah bisa menabrak limiter sendiri.
  // Batch pertama viewport boleh lewat tanpa token (1 token gratis
  // di awal run) supaya first-visible tidak tertunda pacer.
  const TR_BUCKET_CAPACITY = 6;
  const TR_REFILL_MS = 2500;
  const trBucketRef = useRef({ tokens: TR_BUCKET_CAPACITY, updatedAt: Date.now() });
  // Antrean item per tab untuk runner terjemah halaman yang sedang
  // aktif (streaming collect §D7/§13): chunk collect susulan masuk
  // belakang antrean, follow-up observer (more:true) masuk depan.
  const trQueueRef = useRef(new Map<string, { id: string; text: string }[]>());
  // FIX5 (b): jumlah teks BARU (observer more:true) yang masuk antrean
  // runner yang sedang jalan, per tab — teks-teks ini BELUM termasuk
  // dalam `total` runner itu (collect-nya sudah lewat), jadi total run
  // harus ikut tumbuh sebesar ini saat antrean dikuras. Tanpa ini
  // `done` bisa melampaui `total` (live: 12649/7881). Direset di
  // finally runner (sisa yang tidak terkuras ikut collect berikutnya
  // dengan total baru, jadi tidak boleh terbawa).
  const trQueueExtraRef = useRef(new Map<string, number>());
  // Runner terjemah halaman yang sedang aktif per tab (satu runner
  // per tab; chunk/follow-up yang datang saat runner aktif masuk
  // antrean, bukan runner baru).
  const trRunnerActiveRef = useRef(new Set<string>());
  // Collect yang masih mengalir (chunk belum lengkap) per tab:
  // requestId + total + freshSeen + flag recollect/zeroStreak untuk
  // keputusan recollect sesudah runner selesai.
  const trStreamRef = useRef(
    new Map<
      string,
      {
        requestId: number;
        total: number;
        received: number;
        open: boolean;
        recollect?: boolean;
        zeroStreak?: number;
        retriedEmpty?: boolean;
        freshSeen: number;
        // RELOADFIX-SPIN (3 Des 2026): jumlah apply nyata
        // (trDocAppliedRef) saat chunk pertama stream ini tiba —
        // patokan "siklus ini menerapkan sesuatu atau tidak" di
        // afterStream.
        applied0?: number;
      }
    >(),
  );
  // Callback yang dijalankan sesudah runner aktif tab itu selesai
  // (mis. keputusan recollect untuk stream yang itemnya dikonsumsi
  // runner lain yang sedang jalan).
  const trAfterRunRef = useRef(new Map<string, Array<() => void>>());
  // Antrean OCR per tab (DESAIN §D5): hasil OCR yang datang saat
  // run teks aktif ditahan di sini, dikuras sesudah teks selesai
  // (maks 10 gambar pertama per kurasan).
  const trOcrQueueRef = useRef(
    new Map<
      string,
      Array<{
        tabId: string;
        frame: HTMLIFrameElement | null;
        requestId: number;
        imageId: string;
        lines: {
          text: string;
          conf: number;
          bbox: { x0: number; y0: number; x1: number; y1: number };
          imgW: number;
          imgH: number;
        }[];
      }>
    >(),
  );
  const trRequestIdRef = useRef(0);
  // Collect yang sedang ditunggu balasannya dari shim tab aktif.
  // recollect: collect ulang terjadwal (teks baru pasca-apply);
  // zeroStreak: berapa collect ulang berturut-turut tanpa teks baru;
  // retriedEmpty: sudah re-scan sekali saat collect pertama 0 teks.
  // newDoc (RELOADFIX, 3 Des 2026): collect ini diminta untuk
  // DOKUMEN BARU (navigasi penuh/reload) — done0-nya harus 0 secara
  // sinkron, bukan dibaca dari trPageRef yang belum ter-flush.
  const trPendingRef = useRef<{
    tabId: string;
    requestId: number;
    recollect?: boolean;
    zeroStreak?: number;
    retriedEmpty?: boolean;
    newDoc?: boolean;
    collectRetries?: number;
  } | null>(null);
  // FIX2 (item 3): dokumen yang terakhir dikirimi collect per tab —
  // identitas dokumen untuk membedakan "load event terlambat dari
  // dokumen yang SAMA" (collect susulan harus dilewati: run sudah
  // jalan) dari "dokumen BARU" (navigasi penuh — collect ulang perlu).
  // contentDocument berganti tiap dokumen baru, tetap sama selama
  // dokumen yang sama selesai dimuat.
  const trCollectDocRef = useRef(new Map<string, Document | null>());
  // Teks asli yang sudah diterjemahkan per tab — dipakai re-collect
  // untuk membedakan teks BARU dari yang sudah dikenal.
  const trDoneTextsRef = useRef(new Map<string, Set<string>>());
  // RELOADFIX (3 Des 2026): jumlah id yang BENAR-BENAR sudah
  // diterapkan (apply) ke DOKUMEN yang sedang tampil, per tab —
  // penentu kejujuran toast akhir. Direset ke 0 tiap dokumen baru
  // (requestPageTranslateCollect); naik hanya lewat applyUniq.
  // Tanpa ini, recollect dokumen baru yang uniq=0 mengklaim sukses
  // padahal 0 teks diterapkan ke dokumen baru (bug reload live).
  const trDocAppliedRef = useRef(new Map<string, number>());
  // FIX3 (item 3): teks yang GAGAL diterjemahkan per tab (teks asli
  // -> jumlah id/node) — gagal batch maupun failed:true dari partial
  // budget-cut. Dipakai (a) toast akhir yang jujur LINTAS ronde:
  // recollect tidak boleh mengklaim "Halaman diterjemahkan" selama
  // masih ada teks gagal (gate run 3: klaim sukses padahal 12%
  // paragraf masih Inggris); dan (b) retry: teks gagal dihapus dari
  // trDoneTextsRef di akhir run supaya recollect berikutnya bisa
  // mencoba lagi. Dibersihkan saat toggle OFF / restore / dokumen
  // baru (lihat requestPageTranslateCollect).
  const trFailedTextsRef = useRef(new Map<string, Map<string, number>>());
  // PERF-SATSET: teks yang SEDANG di-fetch runner (per tab tidak
  // dibedakan — satu run aktif per tab; dibersihkan di finally
  // runner). Collect-more observer yang mengirim teks ini diabaikan
  // supaya tidak di-fetch dua kali; shim menerapkannya lewat
  // reapply begitu hasil batch utama mendarat (__trByOriginal).
  const trInflightTextsRef = useRef(new Set<string>());
  // Gambar yang teks OCR-nya sudah diterjemahkan + di-overlay per tab
  // (dedupe: recollect shim mengirim ulang hasil OCR dari cache).
  // Kunci: imageId shim ("img:<n>"); dibersihkan saat toggle OFF.
  const trOcrDoneRef = useRef(new Map<string, Set<string>>());
  /** TERJEMAH GAMBAR (OCR) SAJA (Des 2026): toggle menu per tab,
   *  IN-MEMORY seperti trPage — JANGAN masuk PersistedState.
   *  enabled = tombol OCR manual menyala; suppressed = user mematikan
   *  overlay OCR (saat terjemah halaman menyala pun overlay OCR mati).
   *  Efektif menyala = !suppressed && (enabled || trPage.enabled). */
  type TrOcrEntry = { enabled: boolean; suppressed: boolean };
  const [trOcr, setTrOcr] = useState<Record<string, TrOcrEntry>>({});
  const trOcrRef = useRef(trOcr);
  useEffect(() => {
    trOcrRef.current = trOcr;
  }, [trOcr]);
  // Collect OCR manual yang sedang ditunggu (collect-ocr -> done/error).
  const trOcrPendingRef = useRef<{
    tabId: string;
    requestId: number;
    quiet?: boolean;
  } | null>(null);
  // R2-ITEM3 (3b): requestId -> quiet untuk collect-ocr. Dibaca
  // runOcrTranslate secara sinkron di awal (sebelum await) supaya
  // re-kick diam-diam (onLoad / pijar-nav / pasca-restore) TIDAK
  // membuka panel sendiri — hanya run manual (menu / Ctrl+Alt+G)
  // yang membuka panel. Dipangkas ke 32 entri terakhir (requestId
  // monoton naik; satu run hanya memakai satu requestId, jadi entri
  // lama tidak pernah dibaca lagi).
  const trOcrQuietReqRef = useRef<Map<number, boolean>>(new Map());
  // R2-ITEM3 (3b): dokumen per tab yang terakhir dikirimi collect-ocr
  // (cermin trCollectDocRef) — dipakai onLoad untuk membedakan load
  // TERLAMBAT dari dokumen yang sama (panel dipertahankan) dari
  // dokumen BARU (panel dibersihkan).
  const trOcrDocRef = useRef(new Map<string, Document | null>());
  // R3-OCR-NAV: dokumen per tab yang terakhir terlihat poll 300 ms —
  // dipakai syncTabFromFrame untuk mendeteksi navigasi PENUH saat
  // contentDocument BERGANTI (commit, sebelum load selesai), supaya
  // panel OCR dibersihkan seketika itu juga, bukan sesudah load.
  const trNavDocRef = useRef(new Map<string, Document | null>());
  // R2-ITEM3 (3b): debounce re-kick OCR sesudah pijar-nav (navigasi
  // SPA) — cermin trNavDebounceRef untuk terjemah halaman (800 ms).
  const trOcrNavDebounceRef = useRef<number | undefined>(undefined);
  // Timer re-collect terjadwal pasca-apply + debounce re-collect
  // sesudah pijar-nav (navigasi SPA saat terjemah aktif).
  const trRecollectTimerRef = useRef<number | undefined>(undefined);
  const trNavDebounceRef = useRef<number | undefined>(undefined);
  // Generasi: naik tiap collect baru / toggle-off — runner batch lama
  // yang masih jalan membatalkan diri bila generasinya sudah lewat.
  const trGenRef = useRef(0);
  const [selBubble, setSelBubble] = useState<SelBubble | null>(null);
  const selBubbleRef = useRef<SelBubble | null>(null);
  // Ref elemen gelembung + setengah lebar TERUKUR (dipakai koreksi
  // posisi — lihat placeSelBubble + layout effect di bawah): lebar
  // asli gelembung ~360px desktop / ~306px HP, bukan ~400px seperti
  // perkiraan HALF_W lama, jadi clamp perkiraan saja bisa mendorong
  // gelembung keluar layar di HP sempit (tombol kanan terpotong).
  // Ref jendela popup ChatGPT (dipakai ulang): window.open bernama
  // saja tidak cukup — bila navigasi popup gagal (error page), nama
  // jendela hilang dan klik berikutnya membuka popup baru lagi
  // (terbukti di uji ulang sandbox 3 Des 2026: 10 klik = 10 popup).
  // Dengan ref, klik berikutnya cukup memfokuskan jendela yang sama.
  const chatgptWinRef = useRef<Window | null>(null);
  const bubbleElRef = useRef<HTMLDivElement | null>(null);
  const bubbleHalfWRef = useRef<number | null>(null);
  const [gsheet, setGsheet] = useState<GSheet | null>(null);
  const gsheetRef = useRef<GSheet | null>(null);
  const [gsheetKey, setGsheetKey] = useState(0);
  // Hasil sheet dari /api/gsearch (bukan iframe). gsearchFetchedRef
  // menandai pasangan query+key yang sudah di-fetch supaya peek ->
  // open tidak mem-fetch ulang; "Coba lagi" menaikkan gsheetKey.
  // gsearchLatestRef menjaga dari hasil basi: fetch lama yang selesai
  // belakangan (mis. sesudah ganti query) dibuang.
  const [gsearch, setGsearch] = useState<GSearchState | null>(null);
  const gsearchFetchedRef = useRef("");
  const gsearchLatestRef = useRef("");
  /** P1-5: navigasi terakhir yang dipicu user per tab (address bar / Home).
   * `from` adalah lokasi dokumen yang SEDANG tampil di iframe saat navigasi
   * diminta (ditangkap dari contentWindow, bukan dari tab tercatat — lihat
   * navigateActive). Dua laporan dibedakan (FIX-NAV-GUARD-WORKER.md):
   *  - laporan == `from`: dokumen lama masih hidup, navigasi yang diminta
   *    BELUM COMMIT sama sekali (mis. first-fetch relay ke origin lambat
   *    ~9–25 dtk). Ini bukan navigasi basi — diabaikan sampai
   *    PENDING_NAV_IN_FLIGHT_MS, supaya tab tidak di-revert di tengah jalan.
   *  - laporan == lokasi ketiga (bukan target, bukan `from`): dokumen yang
   *    hidup sudah di tempat lain — navigasi sudah commit ke sana (mis.
   *    redirect upstream yang diteruskan relay) — tab disinkronkan.
   *  - bila `from` tidak tertangkap (iframe about:blank / sedang unload),
   *    jendela PENDING_NAV_GUARD_MS menjadi backstop untuk keduanya.
   * Guard terhapus saat pesan yang cocok tiba, saat laporan ketiga tiba,
   * atau setelah jendela/cap di atas habis. */
  const pendingNavRef = useRef<
    Record<
      string,
      { kind: TabKind; host: string; path: string; at: number; from: Target | null }
    >
  >({});
  const [addrDraft, setAddrDraft] = useState(`${REAL_HOST}${LOGIN_PATH}`);
  const addrFocused = useRef(false);
  const addrInputRef = useRef<HTMLInputElement | null>(null);
  /** FIX-ADDRBAR-229 (2 Des 2026): navigasi address bar yang sedang
   *  berjalan (target + tab + waktu mulai) — dipakai pill untuk
   *  menampilkan indikator loading dan oleh navigateActive untuk
   *  mendedupe submit ulang ke target yang sama. Dibersihkan saat
   *  navigasi commit (applyReported) atau setelah
   *  PENDING_NAV_IN_FLIGHT_MS (effect di bawah). */
  const [navInFlight, setNavInFlight] = useState<{
    tabId: string;
    key: string;
    at: number;
  } | null>(null);
  useEffect(() => {
    if (!navInFlight) return;
    const t = window.setTimeout(() => {
      setNavInFlight((prev) =>
        prev && prev.at === navInFlight.at ? null : prev,
      );
    }, PENDING_NAV_IN_FLIGHT_MS);
    return () => window.clearTimeout(t);
  }, [navInFlight]);
  /** FIX-ADDRBAR-229 (temuan sekunder repro): draft yang sedang diketik
   *  user tidak boleh tertimpa sinkronisasi pill dari redirect tab
   *  background — ref ini true sejak onChange menulis nilai yang berbeda
   *  dari alamat tab aktif, dan direset saat draft di-submit (navigateActive),
   *  di-blur, atau saat pindah tab (effect sinkronisasi di bawah). */
  const addrDraftUserEditedRef = useRef(false);
  const addrSyncTabIdRef = useRef<string | null>(null);
  const iframeRefs = useRef<Record<string, HTMLIFrameElement | null>>({});
  /** Mode desktop yang dicap ke URL iframe (lihat iframeSrc): hanya
   * diperbarui saat navigasi / reload / tab baru — TIDAK saat toggle,
   * supaya toggle tidak pernah me-reload iframe. Nilai awal true = default
   * parent (desktop ON); effect restore di bawah menyelaraskannya bila
   * state tersimpan berkata lain (sekali, dengan satu reload korektif).
   * BATCH-2 MERGE: main sudah memakai stored `src` (FIX-HISTORY-BACK),
   * jadi cap ini juga yang dipakai semua situs konstruksi `src`
   * (navigateActive / reloadActive / newTab / restore / stageForDraft);
   * toggle hanya mengubah scale + broadcast ke shim, bukan `src`. */
  const desktopStampRef = useRef(true);
  /** INSTANT-PAINT: kunci load tab `${id}:${reloadKey}`.
   *  `readyByTab` = tab yang isinya sudah terkonfirmasi tampil; skeleton
   *  tampil selama kunci tab aktif belum ada di sini. `seenLoadRef` =
   *  kunci yang sudah pernah fire onLoad sekali (load berikutnya dengan
   *  kunci sama = navigasi MPA di dalam iframe). `loadedAtRef` = waktu
   *  load terakhir per kunci (batas atas pelepasan skeleton).
   *  BATCH-2 MERGE: kunci TIDAK memuat mode desktop (berbeda dari patch
   *  paint asli) — toggle tidak lagi me-reload iframe (mobile), jadi
   *  ganti mode bukan dokumen baru dan tidak boleh memunculkan skeleton. */
  const [readyByTab, setReadyByTab] = useState<Record<string, string>>({});
  const readyByTabRef = useRef(readyByTab);
  useEffect(() => {
    readyByTabRef.current = readyByTab;
  }, [readyByTab]);
  const seenLoadRef = useRef<Set<string>>(new Set());
  const loadedAtRef = useRef<Record<string, number>>({});

  /** B2.5: hitung kegagalan sinkronisasi beruntun per tab (syncTabFromFrame)
   *  — satu gagal bisa jadi transien unload; penanda "di luar web" baru
   *  muncul setelah 3 gagal beruntun (~900 ms poll) supaya tidak berkedip. */
  const crossOriginFailsRef = useRef<Record<string, number>>({});
  /** B2.5: tab yang iframenya terdeteksi cross-origin (sync gagal terus)
   *  — pill alamat menampilkan penanda "DI LUAR WEB" alih-alih diam. */
  const [outsideWebIds, setOutsideWebIds] = useState<Record<string, boolean>>({});
  /** G-01 (mitigasi parent): kapan tab pertama kali terdeteksi di luar web
   *  (tabId -> Date.now()). Dipakai masa tenggang sebelum pemulihan. */
  const outsideSinceRef = useRef<Record<string, number>>({});
  /** G-01: cermin outsideWebIds untuk interval pemulihan (state tertinggal
   *  satu render bila dibaca dari closure interval). WAJIB salinan
   *  ({ ...outsideWebIds }), BUKAN alias objek state: blok catch menulis
   *  outsideWebIdsRef.current[id] = true, dan bila ref meng-alias state,
   *  penulisan itu memutasi state di tempat — updater setOutsideWebIds
   *  lalu melihat prev[id] sudah true, mengembalikan objek yang sama,
   *  React bail out, dan badge "DI LUAR WEB" tidak pernah ter-render
   *  (T1c: state termutasi tapi DOM tak berubah; pemulihan tetap jalan
   *  karena membaca ref, bukan state). */
  const outsideWebIdsRef = useRef<Record<string, boolean>>({});
  useEffect(() => {
    outsideWebIdsRef.current = { ...outsideWebIds };
  }, [outsideWebIds]);
  /** G-01: hitung pemulihan otomatis beruntun per tab (tanpa sinkronisasi
   *  sukses di antaranya) — dibatasi supaya halaman yang lolos lagi di
   *  setiap load tidak di-remount tanpa henti. */
  const recoveryCountRef = useRef<Record<string, number>>({});
  /** G-01: tab yang baru saja dikembalikan ke dalam web (tabId -> timestamp
   *  pemulihan) — pill menampilkan penanda "DIKEMBALIKAN KE WEB". */
  const [returnedToWeb, setReturnedToWeb] = useState<Record<string, number>>({});
  const returnedTimersRef = useRef<Record<string, number>>({});
  /** G-01: cermin desktopMode untuk interval pemulihan. */
  const desktopModeRef = useRef(desktopMode);
  useEffect(() => {
    desktopModeRef.current = desktopMode;
  }, [desktopMode]);

  const activeTab = tabs.find((t) => t.id === activeId) ?? tabs[0];
  /** Tabs the user sees (staged prefetch tabs are hidden until adopted). */
  const visibleTabs = tabs.filter((t) => !t.staged);

  // REBRAND-V2: judul tab browser mengikuti tab aktif — meniru judul tab
  // Pijar asli: tab ujian "Asesmen - Pijar Sekolah", tab portal
  // "Pijar Sekolah", tab generik judul situsnya (atau "Pijar Sekolah").
  useEffect(() => {
    document.title = documentTitleFor(activeTab);
  }, [activeTab]);

  // Mirror of the tab list for the location poll: lets applyReported skip
  // the setTabs call entirely when nothing changed, so the 600 ms poll
  // does not re-render the page when the tab already matches.
  const tabsRef = useRef(tabs);
  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);

  // G-04: mirror of the active tab id for the popstate handler (registered once).
  const activeIdRef = useRef(activeId);
  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  // G-04: cermin history outer (browser) — entries + posisi saat ini.
  // entries[i] adalah langkah web ke-i; index menunjuk entri yang sedang
  // tampil. Satu entri per langkah web, supaya Back/Forward browser
  // berjalan 1:1 dengan traverse iframe.
  const outerHistRef = useRef<{ entries: OuterEntry[]; index: number }>({
    entries: [],
    index: -1,
  });
  // G-04: panjang joint history tepat saat entri basis di-push. Dipakai
  // guard tombol Back: entri basis di sesi segar selalu di-push saat
  // panjang 3 ([entri awal, /, basis]) — tidak ada halaman nyata di
  // belakangnya. Pasca-reload, basis di-push ulang di posisi yang lebih
  // jauh (panjang > 3) karena langkah pra-reload masih ada di belakang.
  const baseLenRef = useRef(0);
  /** G-04 (desain ulang, Des 2026 — bukti probe v3): SATU entri joint
   *  per langkah web, ditandai via replaceState, BUKAN pushState per
   *  navigasi.
   *
   *  Bukti yang memaksa desain ulang: joint session history browser
   *  mencampur entri outer pushState + navigasi iframe (satu nav
   *  address bar = 2 entri). Entri pushState dibuat SEBELUM iframe
   *  commit, jadi iframe-state-nya masih halaman SEBELUMNYA; Back
   *  browser ke entri itu mengembalikan iframe ke halaman lama TANPA
   *  popstate (dokumen + state object top-level sama), lalu poll
   *  menyinkronkan path dan pushOuterEntry lama me-push DUPLIKAT —
   *  memotong seluruh forward history (probe: Forward mati total
   *  setelah satu Back). Dan popstate yang sempat menyala SUDAH
   *  memindahkan iframe lewat restorasi joint, sehingga traverse
   *  delta di handler lama overshoot satu langkah.
   *
   *  Desain baru:
   *   - pushState HANYA untuk entri basis (langkah pertama yang
   *     terkonfirmasi — ditunda sampai iframe commit, supaya
   *     iframe-state-nya halaman itu sendiri, bukan about:blank).
   *   - Setiap langkah terkonfirmasi berikutnya DITANDAI pada entri
   *     joint-nya sendiri via replaceState({__pijarOuter, idx}) —
   *     replaceState tidak menambah entri dan tidak mengubah URL,
   *     jadi satu langkah web = tepat satu entri joint, dan setiap
   *     Back/Forward browser menyalakan popstate (state object
   *     selalu berubah antar langkah).
   *   - Handler popstate TIDAK PERNAH me-traverse iframe: restorasi
   *     joint SUDAH menaruh iframe di halaman yang benar; handler
   *     hanya mengadopsi index + pindah tab bila perlu.
   *  Dipanggil hanya dari jalur yang SUDAH terkonfirmasi lokasi live
   *  (applyReported — poll + pijar-nav tervalidasi G-09); JANGAN dari
   *  navigateActive (path diminta belum tentu commit — menandai entri
   *  lama dengan idx baru akan merusaknya). */
  const markOuterStep = useCallback(
    (tab: { id: string; kind: TabKind; host: string; path: string }) => {
      const hist = outerHistRef.current;
      // Entri basis: mirror masih kosong — push SATU entri (satu-satunya
      // pushState dalam desain ini).
      if (hist.entries.length === 0) {
        hist.entries = [
          { tabId: tab.id, kind: tab.kind, host: tab.host, path: tab.path },
        ];
        hist.index = 0;
        try {
          window.history.pushState({ __pijarOuter: true, idx: 0 }, "");
          baseLenRef.current = window.history.length;
        } catch {
          // pushState bisa melempar di konteks aneh — aplikasi tetap
          // jalan, hanya mirroring Back browser yang hilang.
        }
        return;
      }
      // Traverse (Back/Forward browser atau toolbar): entri joint yang
      // sedang tampil sudah bertanda idx langkah itu, dan halaman live
      // cocok dengan entri tersebut — adopsi saja, jangan append.
      const st = window.history.state as {
        __pijarOuter?: unknown;
        idx?: unknown;
      } | null;
      const stateIdx =
        st && st.__pijarOuter === true && typeof st.idx === "number"
          ? st.idx
          : -1;
      if (stateIdx >= 0 && stateIdx < hist.entries.length) {
        const e = hist.entries[stateIdx];
        if (
          e &&
          e.tabId === tab.id &&
          e.kind === tab.kind &&
          e.host === tab.host &&
          samePath(e.path, tab.path)
        ) {
          hist.index = stateIdx;
          return;
        }
      }
      // Sudah di langkah saat ini (re-render / restore / reload halaman
      // yang sama) — tidak ada langkah baru.
      const cur = hist.index >= 0 ? hist.entries[hist.index] : undefined;
      if (
        cur &&
        cur.tabId === tab.id &&
        cur.kind === tab.kind &&
        cur.host === tab.host &&
        samePath(cur.path, tab.path)
      ) {
        return;
      }
      // Navigasi segar yang terkonfirmasi: append ke mirror dan TANDAI
      // entri joint saat ini (entri navigasi iframe itu sendiri) dengan
      // idx barunya. replaceState — bukan pushState — supaya tidak ada
      // entri joint kedua untuk langkah ini.
      hist.entries = hist.entries.slice(0, hist.index + 1);
      hist.entries.push({
        tabId: tab.id,
        kind: tab.kind,
        host: tab.host,
        path: tab.path,
      });
      hist.index = hist.entries.length - 1;
      try {
        window.history.replaceState(
          { __pijarOuter: true, idx: hist.index },
          "",
        );
      } catch {
        // replaceState gagal — mirror tetap benar, hanya penanda
        // state-nya hilang (Back ke entri ini jadi tanpa popstate).
      }
    },
    [],
  );

  /** Debounce timer for address-bar staging. */
  const stageTimerRef = useRef<number | null>(null);

  /** Apply a path reported by an iframe (postMessage or location poll) to
   *  its tab, honouring the P1-5 pending-nav guard (FIX-NAV-GUARD-WORKER.md):
   *  a report from the still-living OLD document (`from`) means the
   *  user-requested navigation has not committed yet — it is in flight, not
   *  stale — and is ignored up to PENDING_NAV_IN_FLIGHT_MS, so a slow
   *  first-fetch relay can never revert the tab mid-flight. B2.1: even
   *  AFTER that cap, a report from the old document is STILL ignored
   *  (guard kept) — it must never revert the tab to the page that was
   *  left behind. A report from a third location means the navigation
   *  already committed elsewhere (upstream redirect relayed through) and
   *  is applied at once. When `from` was not captured, the
   *  PENDING_NAV_GUARD_MS window is the backstop for both cases. No-op
   *  (and no re-render) when the tab already matches the report. */
  const applyReported = useCallback((id: string, reported: Target) => {
    const pending = pendingNavRef.current[id];
    // FIX-ADDRBAR-229: navigasi commit (target / lokasi ketiga / guard
    // kedaluwarsa) = indikator loading di pill boleh padam.
    const clearFlight = () =>
      setNavInFlight((prev) => (prev && prev.tabId === id ? null : prev));
    if (pending) {
      if (sameTarget(pending, reported)) {
        delete pendingNavRef.current[id];
        clearFlight();
      } else if (pending.from && sameTarget(pending.from, reported)) {
        // Dokumen lama masih hidup: navigasi yang diminta belum commit sama
        // sekali — jangan revert tab.
        if (Date.now() - pending.at < PENDING_NAV_IN_FLIGHT_MS) {
          return false;
        }
        // B2.1: cap habis — laporan LAMA tetap diabaikan dan guard
        // DIPERTAHANKAN (bukan dihapus): menghapus guard di sini akan
        // membuat poll berikutnya menerapkan laporan basi dan me-revert
        // tab.path ke halaman lama. Navigasi yang benar-benar commit akan
        // melaporkan target (cabang pertama) atau lokasi ketiga (cabang
        // berikut) dan membersihkan guard dengan sendirinya.
        return false;
      } else if (pending.from) {
        // Dokumen yang hidup saat ini ada di lokasi ketiga: navigasi sudah
        // commit ke tempat lain (redirect upstream) — bukan dokumen basi.
        delete pendingNavRef.current[id];
        clearFlight();
      } else if (Date.now() - pending.at < PENDING_NAV_GUARD_MS) {
        return false; // `from` tidak tertangkap — jendela guard jadi backstop.
      } else {
        delete pendingNavRef.current[id];
        clearFlight();
      }
    }
    const cur = tabsRef.current.find((t) => t.id === id);
    if (
      cur &&
      cur.kind === reported.kind &&
      cur.host === reported.host &&
      samePath(cur.path, reported.path)
    ) {
      // Sudah cocok — tetap tandai langkahnya (entri joint mungkin
      // belum bertanda karena Back cepat sesudah commit).
      markOuterStep({ id, ...reported });
      return true;
    }
    setTabs((prev) =>
      prev.map((t) =>
        t.id === id &&
        (t.kind !== reported.kind ||
          t.host !== reported.host ||
          !samePath(t.path, reported.path))
          ? { ...t, ...reported }
          : t,
      ),
    );
    // G-04: lokasi live terkonfirmasi — tandai langkah ini di history
    // outer (basis / adopsi traverse / append + replaceState).
    markOuterStep({ id, ...reported });
    return true;
  }, [markOuterStep]);

  /** G-09 — baca lokasi relay LIVE iframe pengirim langsung dari
   *  contentWindow-nya (same-origin), sebagai ground truth untuk sebuah
   *  laporan postMessage. Null bila lokasi tidak bisa dibaca
   *  (about:blank / sedang unload / cross-origin) — laporan yang tidak
   *  bisa diverifikasi dibuang, tidak pernah dipercaya. */
  const readLiveTarget = useCallback(
    (id: string, frame: HTMLIFrameElement | null): Target | null => {
      try {
        const loc = frame?.contentWindow?.location ?? null;
        if (!loc || loc.href === "about:blank") return null;
        return parseRelayLocation(
          loc.pathname,
          loc.search,
          loc.hash,
          tabsRef.current.find((t) => t.id === id)?.path,
        );
      } catch {
        return null;
      }
    },
    [],
  );


  // P1-6: pulihkan tab tersimpan sekali setelah mount (di effect, bukan di
  // initializer — lihat catatan di atas soal hidrasi). Dideklarasikan SEBELUM
  // effect penyimpan supaya restore membaca state tersimpan yang utuh.
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    const saved = readPersistedState();
    if (!saved) return;
    // Selaraskan cap URL dengan mode tersimpan SEBELUM setTabs: bila mode
    // tersimpan bukan default (mobile), render berikutnya mengubah src dan
    // iframe me-reload sekali dengan param yang benar (perilaku lama).
    desktopStampRef.current = saved.desktopMode;
    // FIX-HISTORY-BACK: a restored tab's `src` is recomputed from its
    // synced path (never trusted from storage — old saves have no `src`,
    // and a stored `src` could be stale after in-iframe navigations).
    // B2.1: saat restore belum ada iframe/live location sama sekali,
    // jadi path tersimpan adalah lokasi terakhir yang diketahui — dan
    // justru itulah yang paling segar (disinkron tiap 300 ms dari
    // iframe, sementara `src` tersimpan hanya berubah saat navigasi
    // parent). Sumber basi di restore adalah guard-revert yang
    // merusak tab.path SEBELUM persist — itu sudah dimatikan di
    // applyReported — jadi recompute dari path di sini sudah benar.
    setTabs(saved.tabs.map((t) => ({ ...t, src: iframeSrc(t, saved.desktopMode) })));
    setActiveId(saved.activeId);
    setDesktopMode(saved.desktopMode);
  }, []);

  // P1-6: simpan tab + tab aktif + mode desktop di setiap perubahan.
  // Lewati run pertama (state masih default pra-restore) supaya tidak
  // menimpa state tersimpan dengan default.
  const saveSkippedRef = useRef(false);
  useEffect(() => {
    if (!saveSkippedRef.current) {
      saveSkippedRef.current = true;
      return;
    }
    try {
      // Instant prefetch: staged tabs are speculative — never persist them.
      window.sessionStorage.setItem(
        PERSIST_KEY,
        JSON.stringify({
          tabs: tabs.filter((t) => !t.staged),
          activeId,
          desktopMode,
        }),
      );
    } catch {
      // Storage penuh / mode privat — aplikasi tetap jalan tanpa persistensi.
    }
  }, [tabs, activeId, desktopMode]);

  // PREFETCH SAFETY GATE (RECONCILE 2 Des 2026 — keputusan koordinator
  // opsi (c)): setiap pemuatan SPEKULATIF (staging address-bar, warm tab
  // latar) harus lolos isSafeToPrefetch (lib/prefetch-safety.ts) —
  // default-deny: hanya shell login portal, aset statis ber-fingerprint,
  // dan halaman publik generik yang boleh dimuat lebih awal; relay ujian,
  // /cbt/, API Pijar pasca-login, dan halaman auth/aksi TIDAK PERNAH.
  // Gate dinilai pada URL relay TANPA param internal __pijar_desktop
  // (blocklist safety menolak URL yang masih mengandung param itu —
  // param harus di-strip dulu, karena proxy/shim juga me-strip-nya
  // sebelum request upstream). Navigasi EKSPLISIT user (klik, aktivasi
  // tab, restore) TIDAK digerbangi — hanya staging/warm spekulatif.
  const gateUrlForRelay = (relayUrl: string): string => {
    try {
      const u = new URL(relayUrl, "http://localhost");
      u.searchParams.delete("__pijar_desktop");
      return `${u.pathname}${u.search}${u.hash}`;
    } catch {
      return relayUrl;
    }
  };

  // SUSPEND_WHEN_EXAM_TAB_OPEN (PREFETCH_RUNTIME_RULES di
  // lib/prefetch-safety.ts): selama ada SATU SAJA tab ujian terbuka,
  // SEMUA pemuatan spekulatif mati — bahkan yang allowlisted.
  const hasExamTabOpen = (): boolean =>
    tabsRef.current.some((t) =>
      isExamTarget({ kind: t.kind, host: t.host, path: t.path }),
    );

  // Instant prefetch — idle warm-up of restored background tabs (see
  // lib/prefetch.ts): deferred iframes get their src staggered once the
  // app has been idle for a moment, so switching to them later is a
  // display toggle, not a cold load. Skipped entirely while ANY exam tab
  // is open, and each tab must ALSO pass the safety gate below — no
  // speculative traffic during an exam, and no speculative traffic to
  // Pijar API pages (beranda/nilai/tugas mem-boot SPA yang memanggil
  // API-nya sendiri). Exam tabs are never deferred in the first place
  // (see readPersistedState).
  useEffect(() => {
    let cancelled = false;
    const timers: number[] = [];
    const warm = () => {
      if (cancelled) return;
      const cur = tabsRef.current;
      // SUSPEND_WHEN_EXAM_TAB_OPEN: any exam tab open suspends all
      // speculative warming (not just when the exam tab is active).
      if (
        cur.some((t) =>
          isExamTarget({ kind: t.kind, host: t.host, path: t.path }),
        )
      ) {
        return;
      }
      const deferred = cur.filter(
        (t) =>
          t.deferred &&
          !t.staged &&
          !isExamTarget({ kind: t.kind, host: t.host, path: t.path }) &&
          // Safety gate: only allowlisted relay URLs warm in the
          // background. The desktop param is stripped before gating, so
          // the verdict does not depend on the mode value used here.
          isSafeToPrefetch(
            gateUrlForRelay(
              relayUrlForTab(
                { kind: t.kind, host: t.host, path: t.path },
                desktopMode,
              ),
            ),
          ),
      );
      deferred.forEach((t, i) => {
        timers.push(
          window.setTimeout(
            () => {
              if (cancelled) return;
              setTabs((prev) =>
                prev.map((x) => (x.id === t.id ? { ...x, deferred: false } : x)),
              );
            },
            i * IDLE_WARM_STAGGER_MS,
          ),
        );
      });
    };
    const t = window.setTimeout(warm, IDLE_WARM_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
      timers.forEach((x) => window.clearTimeout(x));
    };
  }, []);

  // Toast singkat (salin alamat, toggle mode desktop, ...).
  // sticky (DESAIN §D6.2): toast progres selama run terjemah — tanpa
  // timer 1.800 ms, hanya hilang saat showToast lain dipanggil atau
  // hideToast eksplisit. Toast final memakai mode normal.
  // FIX5 (c): durationMs — toast AKHIR terjemah halaman memakai 6.000 ms
  // (lihat showFinalTranslateToast); default tetap 1.800 ms.
  const showToast = useCallback(
    (msg: string, opts?: { sticky?: boolean; durationMs?: number }) => {
      setToast(msg);
      if (toastTimer.current !== null)
        window.clearTimeout(toastTimer.current);
      toastTimer.current = null;
      if (!opts?.sticky) {
        toastTimer.current = window.setTimeout(
          () => setToast(null),
          opts?.durationMs ?? 1800,
        );
      }
    },
    [],
  );
  // G2-FIX (4 Des 2026): sembunyikan toast yang sedang tampil, sinkron.
  // Dipakai reloadActive (mekanisme A: toast sukses 6 dtk ronde
  // pra-reload tidak boleh menyeberangi batas reload) dan onLoad
  // dokumen baru. Setara dengan timer showToast yang habis, tapi
  // terjadi saat klik — bukan 6 dtk kemudian.
  const hideToast = useCallback(() => {
    if (toastTimer.current !== null)
      window.clearTimeout(toastTimer.current);
    toastTimer.current = null;
    setToast(null);
  }, []);
  // FIX5 (c): stempel toast akhir terjemah halaman terakhir — dipakai
  // runOcrTranslate supaya toast OCR tidak menimpa toast sukses halaman
  // sesaat sesudah run selesai.
  const trFinalToastAtRef = useRef<number>(0);
  // FIX5 (c): toast AKHIR terjemah halaman (sukses/sebagian/gagal).
  // Dulu durasi 1.800 ms — pemeriksaan berkala live tidak pernah
  // menangkapnya (toast progres sticky hilang, toast sukses sudah
  // lewat). Sekarang tampil min. 6 dtk + TERCATAT di
  // window.__pijarTrFinalToast ( [{msg, at}] ) supaya kemunculannya
  // bisa dibuktikan tanpa polling DOM.
  const showFinalTranslateToast = useCallback(
    (msg: string) => {
      trFinalToastAtRef.current = Date.now();
      try {
        const w = window as unknown as {
          __pijarTrFinalToast?: { msg: string; at: number }[];
        };
        const log = w.__pijarTrFinalToast ?? [];
        log.push({ msg, at: Date.now() });
        w.__pijarTrFinalToast = log;
      } catch {
        // Pencatatan gagal tidak boleh menggagalkan toast.
      }
      showToast(msg, { durationMs: 6000 });
    },
    [showToast],
  );

  // PACER terjemah (DESAIN §D4a): tunggu sampai 1 token tersedia lalu
  // ambil. false = dibatalkan (isStale) saat menunggu. Token dihitung
  // fraksional supaya isi ulang 1/2,5 dtk akurat.
  const acquireTranslateToken = useCallback(
    async (isStale?: () => boolean): Promise<boolean> => {
      for (;;) {
        const now = Date.now();
        const b = trBucketRef.current;
        const refilled = Math.min(
          TR_BUCKET_CAPACITY,
          b.tokens + (now - b.updatedAt) / TR_REFILL_MS,
        );
        b.tokens = refilled;
        b.updatedAt = now;
        if (b.tokens >= 1) {
          b.tokens -= 1;
          return true;
        }
        const waitMs = Math.max(
          50,
          Math.ceil((1 - b.tokens) * TR_REFILL_MS),
        );
        await new Promise((r) => window.setTimeout(r, waitMs));
        if (isStale?.()) return false;
      }
    },
    [],
  );

  // GOOGLE SELECTION-SEARCH — helpers. placeSelBubble memetakan rect
  // seleksi (koordinat viewport iframe) ke koordinat viewport parent:
  // iframe.getBoundingClientRect() sudah mencakup transform scale mode
  // desktop, dan scale = lebar-terender / innerWidth iframe; di mode
  // mobile scale = 1. Gelembung diclamp supaya tidak keluar layar HP
  // (tengah-bawah seleksi; bila tidak muat di bawah, pindah ke atas).
  const hideSelBubble = useCallback(() => {
    if (selBubbleRef.current) {
      selBubbleRef.current = null;
      setSelBubble(null);
    }
  }, []);
  // Hapus seleksi di iframe aktif (dipakai SETIAP aksi gelembung —
  // lihat komentar header GOOGLE SELECTION-SEARCH di atas). Tanpa ini,
  // poll fallback 300 ms + laporan shim menghidupkan lagi gelembung
  // sesudah aksi (bug "nge-stay", item 1, Des 2026): seleksi sudah
  // dipakai (disalin / jadi kueri), jadi tidak lagi perlu dipertahankan.
  const clearFrameSelection = useCallback(() => {
    try {
      iframeRefs.current[activeIdRef.current]?.contentWindow
        ?.getSelection?.()
        ?.removeAllRanges();
    } catch {
      // Cross-origin / sedang unload — gelembung sudah disembunyikan
      // pemanggil; abaikan.
    }
  }, []);
  const placeSelBubble = useCallback(
    (text: string, rect: SelRect | null, frame: HTMLIFrameElement | null) => {
      if (!frame || gsheetRef.current) return;
      const clean = cleanSelectionText(text);
      if (!clean) return;
      const fr = frame.getBoundingClientRect();
      const iw = frame.contentWindow?.innerWidth || 0;
      const scale = iw > 0 ? fr.width / iw : 1;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const HALF_W = bubbleHalfWRef.current ?? 200; // setengah lebar
      // gelembung — pakai hasil ukur layout effect bila sudah ada
      // (~180px desktop / ~153px HP); 200 hanya perkiraan pertama
      // kali, dikoreksi terukur sesudah render (lihat bawah). Clamp di
      // bawah tetap menjaga gelembung muat di layar HP (max-width CSS
      // 100vw-16px + tombol mengecil di layar <=480px).
      const H = 46;
      let cx: number;
      let y: number;
      if (rect) {
        cx = fr.left + (rect.left + rect.width / 2) * scale;
        const below = fr.top + rect.bottom * scale + 10;
        y =
          below + H <= vh - 8
            ? below
            : fr.top + rect.top * scale - H - 8;
      } else {
        cx = fr.left + fr.width / 2;
        y = fr.top + 120;
      }
      cx = Math.max(HALF_W + 8, Math.min(vw - HALF_W - 8, cx));
      if (y < 8) y = 8;
      const next = { text: clean, x: Math.round(cx), y: Math.round(y) };
      const prev = selBubbleRef.current;
      if (prev && prev.text === next.text && prev.x === next.x && prev.y === next.y)
        return;
      selBubbleRef.current = next;
      setSelBubble(next);
    },
    [],
  );
  const openGsheet = useCallback(
    (query: string) => {
      const q = cleanSelectionText(query);
      if (!q) return;
      hideSelBubble();
      clearFrameSelection();
      setGsearch(null);
      setGsheetKey((k) => k + 1);
      setGsheet({ query: q, state: "open", mode: "search" });
    },
    [hideSelBubble, clearFrameSelection],
  );
  // TERJEMAH SELEKSI: buka sheet yang sama dalam mode "translate" —
  // fetch-nya di effect di bawah (pola gsearch: stamp gsheetKey cegah
  // fetch ulang peek -> open, "Coba lagi" menaikkan gsheetKey).
  const openTranslateSelection = useCallback(
    (text: string) => {
      const q = cleanSelectionText(text);
      if (!q) return;
      hideSelBubble();
      clearFrameSelection();
      setTsel(null);
      setGsheetKey((k) => k + 1);
      setGsheet({ query: q, state: "open", mode: "translate" });
    },
    [hideSelBubble, clearFrameSelection],
  );
  const copyText = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback lama (dipakai copyAddress juga) — jangan sentuh jalur
      // force-copy shim; ini hanya menyalin teks yang sudah terseleksi.
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } catch {
        // Gagal diam-diam: toast di bawah tetap memberi umpan balik.
      }
      document.body.removeChild(ta);
    }
  }, []);
  // R2-ITEM3 (3c): salin dengan LAPORAN sukses + batas waktu. copyText
  // di atas tidak memberi tahu pemanggil apakah clipboard benar-benar
  // terisi — writeText yang menggantung (izin clipboard "prompt" di
  // browser cloud) / fallback execCommand yang gagal sama-sama diam,
  // sehingga toast sukses bisa muncul tanpa isi, atau tidak muncul
  // sama sekali bila promise-nya tidak pernah selesai. Helper ini:
  // true = clipboard terisi (writeText resolve, atau execCommand
  // mengembalikan true); false = gagal / timeout 5 dtk. HANYA dipakai
  // copyOcrResults — pemanggil copyText lain tidak berubah.
  const copyTextChecked = useCallback(async (text: string): Promise<boolean> => {
    const viaExecCommand = (): boolean => {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        let ok = false;
        try {
          ok = document.execCommand("copy");
        } catch {
          ok = false;
        }
        document.body.removeChild(ta);
        return ok;
      } catch {
        return false;
      }
    };
    try {
      // writeText bisa menggantung — balapan dengan timeout supaya
      // toast tidak tertahan selamanya.
      const done = await Promise.race([
        navigator.clipboard
          .writeText(text)
          .then(() => true)
          .catch(() => false),
        new Promise<boolean>((r) => window.setTimeout(() => r(false), 5000)),
      ]);
      if (done) return true;
    } catch {
      // navigator.clipboard tidak tersedia — lanjut ke fallback.
    }
    return viaExecCommand();
  }, []);
  const copySelection = useCallback(async () => {
    const text = selBubbleRef.current?.text ?? "";
    if (!text) return;
    await copyText(text);
    // Tutup gelembung + hapus seleksi: tanpa ini gelembung nge-stay
    // (seleksi masih ada, poll 300 ms menampilkannya terus) — bug
    // "nge-stay" item 1, Des 2026.
    hideSelBubble();
    clearFrameSelection();
    // Konfirmasi HARUS sempat terlihat: durasi default 1.800 ms
    // terlalu singkat untuk tertangkap verifikasi live (temuan item 6)
    // — pola yang sama seperti toast akhir terjemah halaman (6 dtk);
    // untuk salinan 3 dtk cukup.
    showToast("Disalin", { durationMs: 3000 });
  }, [copyText, hideSelBubble, clearFrameSelection, showToast]);
  // Salin SINKRON (execCommand) — dipakai openChatGPT supaya salinan
  // terjadi dalam gesture klik yang sama dengan window.open (item 3).
  // Mengembalikan false bila browser menolak — pemanggil memakai
  // copyText (async) sebagai fallback. textarea disembunyikan fixed
  // supaya tidak menggeser layout / memicu scroll.
  const copyTextSync = useCallback((text: string): boolean => {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }, []);
  // TANYA CHATGPT (Des 2026): salin soal lalu buka ChatGPT sebagai
  // jendela POPUP (bukan tab baru — permintaan user 3 Des 2026).
  // window.open dengan fitur ukuran (width/height) + nama jendela
  // "chatgpt-popup": browser membuka jendela popup terpisah; ketuk
  // berikutnya memakai lagi jendela yang sama (tidak menumpuk tab).
  // Rute tab-dalam-web (/web/chatgpt.com) TERBUKTI tidak bisa dipakai:
  // beranda ChatGPT memang tampil di frame (relay menghapus
  // frame-ancestors), tapi kirim pesan tidak pernah jalan — 3x
  // percobaan staging (klik tombol kirim, DOM click, Enter) tetap di
  // beranda tanpa jawaban, dan modul octane-signal-bootstrap gagal
  // dimuat lewat relay. ChatGPT juga tidak punya parameter URL pengisi
  // prompt, dan iframe lintas-origin tidak bisa mengetik ke dalamnya —
  // jadi soal sampai lewat clipboard + satu kali tempel oleh user.
  // JANGAN embed ChatGPT di iframe/popup dalam web — display-only.
  // Bila popup diblokir browser (window.open mengembalikan null),
  // toast jujur: soal tetap tersalin, user membuka chatgpt.com manual.
  // URUTAN KRITIS (item 3, temuan live Des 2026): window.open HARUS
  // dipanggil SINKRON di dalam handler klik — SEBELUM await apa pun.
  // Versi lama `await copyText(text)` dulu: await memutus user gesture
  // sehingga browser membuka TAB BARU (bukan popup 480x700), dan
  // clipboard.writeText yang gagal diam-diam membuat toast tetap
  // mengklaim "disalin" padahal clipboard masih berisi teks LAMA
  // (tempelan di ChatGPT jadi teks tak berhubungan). Kini: (1) popup
  // dibuka sinkron; (2) teks segar (dibaca dari selBubbleRef saat klik)
  // disalin sinkron (copyTextSync, masih dalam gesture) dengan fallback
  // clipboard API bila gagal; (3) toast sukses hanya bila salinan
  // benar-benar berhasil, bila tidak toast gagal yang jujur.
  const openChatGPT = useCallback(() => {
    const text = selBubbleRef.current?.text ?? "";
    if (!text) return;
    // (1) Popup SINKRON dalam gesture klik — sebelum await / salin apa pun.
    const prev = chatgptWinRef.current;
    let blocked = false;
    if (prev && !prev.closed) {
      // Pakai lagi jendela popup yang masih hidup (jangan menumpuk satu
      // popup per ketuk) — cukup difokuskan, soal baru sudah disalin.
      try {
        prev.focus();
      } catch {
        // Fokus lintas origin gagal — abaikan, jendela sudah ada.
      }
    } else {
      const w = 480;
      const h = 700;
      const left = Math.max(0, Math.round((window.innerWidth - w) / 2));
      const top = Math.max(0, Math.round((window.innerHeight - h) / 2));
      // JANGAN pakai "noopener" di string fitur: sesuai spesifikasi,
      // window.open dengan noopener SELALU mengembalikan null — padahal
      // null itulah penanda popup diblokir di bawah, jadi toast akan
      // selalu (salah) bilang diblokir dan nama jendela tidak dipakai
      // ulang (terbukti di uji ulang 3 Des 2026: 10 klik = 10 popup).
      // Sebagai gantinya, putuskan opener secara eksplisit sesudah
      // jendela berhasil dibuka (properti opener bisa ditulis lintas
      // origin) — popup tetap tidak bisa mengakses halaman ini.
      const win = window.open(
        "https://chatgpt.com",
        "chatgpt-popup",
        `width=${w},height=${h},left=${left},top=${top}`,
      );
      if (win) {
        chatgptWinRef.current = win;
        try {
          win.opener = null;
        } catch {
          // Lintas origin — abaikan, jendela sudah terbuka.
        }
      } else {
        blocked = true;
      }
    }
    // Hapus seleksi di iframe aktif supaya poll fallback 300 ms tidak
    // memunculkan lagi gelembungnya (poll hanya mengatur, tidak pernah
    // menghapus; shim mengirim pijar-selection kosong saat seleksi
    // dibatalkan). Teks sudah disalin, jadi seleksi tidak lagi perlu.
    hideSelBubble();
    clearFrameSelection();
    // (2) Salin teks segar — sinkron dulu, fallback async bila gagal.
    const blockedMsg =
      "Popup diblokir — soal sudah disalin, buka chatgpt.com";
    if (copyTextSync(text)) {
      showToast(blocked ? blockedMsg : "Soal disalin — tempel di ChatGPT");
      return;
    }
    void copyText(text)
      .then(() => {
        showToast(
          blocked ? blockedMsg : "Soal disalin — tempel di ChatGPT",
        );
      })
      .catch(() => {
        showToast("Gagal menyalin soal — salin manual dari halaman");
      });
  }, [copyText, copyTextSync, hideSelBubble, clearFrameSelection, showToast]);
  // Salin hasil terjemahan seleksi dari sheet mode "translate"
  // (pola clipboard yang sama seperti copySelection di atas).
  const copyTranslation = useCallback(async () => {
    const text = tsel?.translated ?? "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } catch {
        // Gagal diam-diam: toast di bawah tetap memberi umpan balik.
      }
      document.body.removeChild(ta);
    }
    showToast("Terjemahan disalin");
  }, [tsel, showToast]);
  // Hasil pencarian sebagai TAB BIASA di dalam web (tombol ↗ di sheet
  // dan tombol di pesan blokir/kosong): pencarian BING via relay, BUKAN
  // Google — Google lewat relay kena /sorry/ dari IP server, jadi tab
  // Google akan gagal juga. Kata polos di address bar TIDAK lagi jadi
  // tab Google (navigateActive mengalihkannya ke sheet internal
  // /api/gsearch, item 1 Des 2026) — tombol ini satu-satunya jalur tab
  // pencarian, dan ia memakai Bing.
  const openBingSearchInNewTab = useCallback(
    (query: string) => {
      const target: Target = {
        kind: "web",
        host: "www.bing.com",
        path: `/search?q=${encodeURIComponent(query)}`,
      };
      const tab = newTab(target.path, target.kind, target.host, desktopMode);
      setTabs((prev) => [...prev, tab]);
      setActiveId(tab.id);
      setGsheet(null);
    },
    [desktopMode],
  );
  // Klik kartu hasil di sheet: buka URL hasil sebagai tab biasa di
  // dalam web via relay /web/<host>/<path> (bukan window.open).
  const openGsheetResult = useCallback(
    (rawUrl: string) => {
      let u: URL;
      try {
        u = new URL(rawUrl);
      } catch {
        return;
      }
      if (u.protocol !== "http:" && u.protocol !== "https:") return;
      const host = u.hostname.toLowerCase();
      if (!host) return;
      const path = `${u.pathname || "/"}${u.search}${u.hash}`;
      const tab = newTab(path, "web", host, desktopMode);
      setTabs((prev) => [...prev, tab]);
      setActiveId(tab.id);
      setGsheet(null);
    },
    [desktopMode],
  );

  // TERJEMAH HALAMAN — komunikasi parent <-> shim (kontrak bersama
  // agen shim; shim mengimplementasi sisi lainnya):
  //   parent -> shim  {type:"pijar-translate", action:"collect"|"apply"|
  //                    "apply-ocr"|"restore"|"collect-ocr"|"clear-ocr",
  //                    requestId, items?}
  //     "collect-ocr" = OCR gambar saja (tombol "Terjemah gambar (OCR)"),
  //     tanpa collect teks; "clear-ocr" = hapus overlay OCR saja.
  //   shim -> parent  {type:"pijar-translate-collect", requestId,
  //                    items:[{id, text}], total, done, more?}
  //   shim -> parent  {type:"pijar-translate-state", enabled, done, total}
  //   shim -> parent  {type:"pijar-translate-images"|"pijar-translate-ocr",
  //                    requestId, ...} — OCR gambar, §12b shim.
  //   shim -> parent  {type:"pijar-translate-ocr-done", requestId,
  //                    images, lines} — satu jalan OCR selesai (termasuk
  //                    0 gambar / 0 baris); {type:"pijar-translate-ocr-error",
  //                    requestId, reason} — worker OCR gagal dimuat.
  // Id berupa string "prefix:n" (prefix = jalur frame; "0" dokumen
  // ini). Shim mengirim collect per chunk 200 item — parent
  // mengakumulasi sampai done >= total baru runner jalan sekali.
  // more:true = collect susulan observer (node baru). Parent yang
  // fetch /api/translate (JANGAN dari shim: prefix fetch shim tidak
  // mengecualikan /api/, lihat code-map §6).
  // HARUS didefinisikan sebelum effect onMessage di bawah (dep array
  // effect itu memakai runPageTranslate/setTrPageEntry — dep array
  // dievaluasi saat render, jadi definisi di bawah effect = TDZ).
  const setTrPageEntry = useCallback(
    (tabId: string, patch: Partial<TrPageEntry> | null) => {
      setTrPage((prev) => {
        if (patch === null) {
          if (!prev[tabId]) return prev;
          const next = { ...prev };
          delete next[tabId];
          return next;
        }
        const cur = prev[tabId] ?? { enabled: false, done: 0, total: 0 };
        return { ...prev, [tabId]: { ...cur, ...patch } };
      });
    },
    [],
  );
  const setTrOcrEntry = useCallback(
    (tabId: string, patch: Partial<TrOcrEntry> | null) => {
      setTrOcr((prev) => {
        if (patch === null) {
          if (!prev[tabId]) return prev;
          const next = { ...prev };
          delete next[tabId];
          return next;
        }
        const cur = prev[tabId] ?? { enabled: false, suppressed: false };
        return { ...prev, [tabId]: { ...cur, ...patch } };
      });
    },
    [],
  );
  const sendTranslateCommand = useCallback(
    (
      frame: HTMLIFrameElement | null,
      msg: {
        type: "pijar-translate";
        action:
          | "collect"
          | "apply"
          | "apply-ocr"
          | "restore"
          | "collect-ocr"
          | "clear-ocr";
        requestId: number;
        items?: { id: string; translated: string }[];
        // apply-ocr (§12b): terjemahan per baris OCR untuk satu gambar.
        imageId?: string;
        lines?: {
          text: string;
          translated: string;
          bbox: { x0: number; y0: number; x1: number; y1: number };
          imgW: number;
          imgH: number;
        }[];
      },
    ) => {
      try {
        // G-09: target origin eksplisit (same-origin) — jangan "*".
        frame?.contentWindow?.postMessage(msg, window.location.origin);
      } catch {
        // Iframe sedang unload — abaikan.
      }
    },
    [],
  );
  // Minta shim tab mengumpulkan text node halaman (action "collect").
  // Timeout 10 dtk (FIX2, 3 Des 2026 — dulu 4 dtk): shim hanya membalas
  // SESUDAH __trCollect() selesai — walk sinkron seluruh DOM dengan 2
  // forced-layout read per node (visible + viewport). Di halaman besar
  // (7.214 item) yang dipicu <1 dtk sesudah load, walk itu bisa melewati
  // 4 dtk padahal shim hidup (teramati 1x di probe ronde 1); 10 dtk
  // memberi ruang untuk walk besar sambil tetap gagal-cepat bila halaman
  // memang tanpa shim. Shim disuntik sebagai <script src> sinkron tepat
  // sesudah <head> (lib/proxy.ts), jadi listener-nya sudah terpasang
  // sebelum body di-parse — "shim belum termuat" BUKAN penyebabnya.
  // Toast awal dibuat sticky di togglePageTranslate supaya masa tunggu
  // collect tidak diam (toast 1,8 dtk lama habis sebelum collect kembali).
  const COLLECT_TIMEOUT_MS = 10_000;
  const requestPageTranslateCollect = useCallback(
    (
      tabId: string,
      frame: HTMLIFrameElement | null,
      opts?: {
        recollect?: boolean;
        zeroStreak?: number;
        retriedEmpty?: boolean;
        // RELOADFIX-RETRY (3 Des 2026): hitungan percobaan collect
        // yang sudah dilakukan untuk tab ini (lihat timeout di bawah).
        collectRetries?: number;
      },
    ) => {
      if (!frame) return;
      // FIX2 (item 3): catat dokumen yang dikirimi collect — dipakai
      // handler onLoad / navigasi SPA untuk membedakan dokumen yang
      // sama (lewati collect susulan) dari dokumen baru (collect ulang).
      // FIX3 (item 3): dokumen BARU juga mereset daftar teks gagal —
      // kegagalan halaman lama tidak boleh menodai toast halaman baru
      // (store ini kunci per teks, bukan per dokumen).
      // RELOADFIX (3 Des 2026): dokumen BARU = SEMUA state per-dokumen
      // lama tidak berlaku — teks "dikenal", antrean, stream, dan
      // hitungan apply milik dokumen yang sudah mati. Tanpa reset ini
      // processRound melewati ~7.800 teks dokumen baru sebagai
      // "dikenal" lalu toast mengklaim sukses tanpa satu apply pun
      // (Jalur B bug reload live); stream lama juga menelan chunk
      // collect dokumen baru sampai timeout (Jalur A). Dokumen yang
      // SAMA (recollect / collect susulan) TIDAK di-reset: prevDoc
      // identik — dan collect pertama tab (prevDoc undefined) ikut
      // jalur baru (map masih kosong, jadi no-op).
      const prevDoc = trCollectDocRef.current.get(tabId);
      const isNewDoc = prevDoc !== frame.contentDocument;
      if (isNewDoc) {
        trFailedTextsRef.current.delete(tabId);
        trDoneTextsRef.current.delete(tabId);
        trQueueRef.current.delete(tabId);
        trStreamRef.current.delete(tabId);
        trQueueExtraRef.current.set(tabId, 0);
        trDocAppliedRef.current.set(tabId, 0);
      }
      trCollectDocRef.current.set(tabId, frame.contentDocument);
      const requestId = ++trRequestIdRef.current;
      trPendingRef.current = {
        tabId,
        requestId,
        recollect: opts?.recollect,
        zeroStreak: opts?.zeroStreak,
        retriedEmpty: opts?.retriedEmpty,
        newDoc: isNewDoc,
        collectRetries: opts?.collectRetries ?? 0,
      };
      trGenRef.current += 1;
      const gen = trGenRef.current;
      sendTranslateCommand(frame, {
        type: "pijar-translate",
        action: "collect",
        requestId,
      });
      window.setTimeout(() => {
        const pending = trPendingRef.current;
        if (!pending || pending.requestId !== requestId || pending.tabId !== tabId)
          return;
        if (trGenRef.current !== gen) return;
        trPendingRef.current = null;
        const st = trStreamRef.current.get(tabId);
        if (st && st.requestId === requestId) trStreamRef.current.delete(tabId);
        // FIX2 (item 3): timeout ini JANGAN mematikan mode bila run /
        // stream masih hidup untuk tab ini. Akar race yang teramati
        // (trigger <1 dtk sesudah page load, dibuktikan probe fix2-early):
        // load event / laporan lokasi yang terlambat mengirim collect
        // SUSULAN saat run pertama sedang jalan; collect susulan itu
        // menaikkan trGenRef (runner lama jadi stale) dan — bila
        // balasannya lambat/hilang (walk ulang DOM besar di main thread
        // yang sibuk, atau pesan jatuh di pergantian dokumen) — timeoutnya
        // mematikan mode + membunuh run yang sehat secara diam-diam
        // (watchdog ikut terhapus di finally runner; gap null 133 dtk).
        // Bila run/stream hidup, timeout ini palsu: diam saja, mode
        // tetap ON, dan pemulihan jalan lewat recollect sesudah runner
        // lama selesai (afterStream). Timeout hanya mematikan mode bila
        // memang tidak ada run/stream — kasus shim sungguh tidak menjawab.
        if (
          trRunnerActiveRef.current.has(tabId) ||
          trStreamRef.current.has(tabId)
        )
          return;
        // RELOADFIX-RETRY (3 Des 2026): jawaban collect di halaman
        // BESAR bisa melewati 10 dtk padahal shim hidup — load via
        // proxy + parse ~975 KB + walk ~8rb teks (probe: jawaban tiba
        // +6,8 dtk; clean1/clean2: timeout +11 dtk lalu mode mati,
        // 0 request pasca-reload, h1 tetap Inggris). JANGAN langsung
        // matikan mode; kirim ulang collect-nya (maks 2x = 3 percobaan,
        // 30 dtk) sebelum menyerah. Bila shim memang tidak ada, tetap
        // berakhir jujur di bawah (mode OFF + toast yang sama).
        const retries = pending.collectRetries ?? 0;
        if (retries < 2) {
          const retryFrame = iframeRefs.current[tabId] ?? null;
          if (retryFrame) {
            requestPageTranslateCollect(tabId, retryFrame, {
              recollect: pending.recollect,
              zeroStreak: pending.zeroStreak,
              retriedEmpty: pending.retriedEmpty,
              collectRetries: retries + 1,
            });
            return;
          }
        }
        setTrPageEntry(tabId, { enabled: false, done: 0, total: 0 });
        // P2: bedakan alasan — ini timeout/shim tidak menjawab, bukan
        // "halaman tanpa teks" (itu toast lain di handler collect).
        showToast("Terjemahan halaman belum tersedia — shim tidak menjawab");
      }, COLLECT_TIMEOUT_MS);
    },
    [sendTranslateCommand, setTrPageEntry, showToast],
  );
  // TERJEMAH GAMBAR (OCR) SAJA: pemicu on-demand ke shim (action
  // "collect-ocr") — TANPA collect teks halaman. Timeout 45 dtk:
  // worker lazy-load ~0,6–3 dtk, maks 25 dtk + OCR per gambar; bila
  // shim tidak menjawab (worker gagal / dokumen lama), matikan lagi
  // tombol OCR tab itu + toast supaya bisa dicoba ulang — jangan
  // gantung di "Menerjemahkan gambar…". quiet = jalan latar (mis.
  // re-kick pasca-restore / onLoad): tanpa toast gagal.
  const requestOcrCollect = useCallback(
    (
      tabId: string,
      frame: HTMLIFrameElement | null,
      opts?: { quiet?: boolean },
    ) => {
      if (!frame) return;
      const requestId = ++trRequestIdRef.current;
      // R2-ITEM3 (3b): catat quiet per requestId (lihat
      // trOcrQuietReqRef) — runOcrTranslate membacanya untuk
      // memutuskan apakah run ini boleh membuka panel.
      trOcrQuietReqRef.current.set(requestId, opts?.quiet === true);
      if (trOcrQuietReqRef.current.size > 32) {
        const oldest = trOcrQuietReqRef.current.keys().next().value;
        if (oldest !== undefined)
          trOcrQuietReqRef.current.delete(oldest);
      }
      // R2-ITEM3 (3b): catat dokumen yang dikirimi collect (cermin
      // trCollectDocRef) — onLoad membedakan dokumen baru vs sama.
      trOcrDocRef.current.set(tabId, frame.contentDocument);
      trOcrPendingRef.current = {
        tabId,
        requestId,
        quiet: opts?.quiet,
      };
      sendTranslateCommand(frame, {
        type: "pijar-translate",
        action: "collect-ocr",
        requestId,
      });
      window.setTimeout(() => {
        const pending = trOcrPendingRef.current;
        if (
          !pending ||
          pending.requestId !== requestId ||
          pending.tabId !== tabId
        )
          return;
        trOcrPendingRef.current = null;
        if (!pending.quiet) {
          setTrOcrEntry(tabId, { enabled: false });
          showToast("OCR gagal dimuat — coba lagi");
        }
      }, 45000);
    },
    [sendTranslateCommand, setTrOcrEntry, showToast],
  );
  // Re-collect terjadwal pasca-apply (P0): +2 dtk, berhenti sesudah 2
  // collect berturut-turut tanpa teks baru (zeroStreak dihitung di
  // handler collect). Dipanggil sesudah runner selesai.
  const scheduleTrRecollect = useCallback(
    (tabId: string, zeroStreak: number) => {
      if (trRecollectTimerRef.current !== undefined)
        window.clearTimeout(trRecollectTimerRef.current);
      trRecollectTimerRef.current = window.setTimeout(() => {
        trRecollectTimerRef.current = undefined;
        const frame = iframeRefs.current[tabId] ?? null;
        if (!frame) return;
        if (!trPageRef.current[tabId]?.enabled) return;
        if (trPendingRef.current?.tabId === tabId) return;
        requestPageTranslateCollect(tabId, frame, {
          recollect: true,
          zeroStreak,
        });
      }, 2000);
    },
    [requestPageTranslateCollect],
  );
  // Runner batch PARALEL + progresif (PERF-SATSET, Des 2026):
  // collect -> POST /api/translate per batch -> apply per batch.
  // Server menerjemahkan item BERURUTAN di dalam satu request
  // (+150 ms antar item + 1 fetch gtx per item — lihat route.ts),
  // jadi batch sekuensial 20 item = ~20x latensi per item sebelum
  // teks PERTAMA terlihat, dan total = jumlah batch x itu.
  // Yang diubah (hasil terjemahan sama, API sama, tanpa ubah route):
  //  - GELOMBANG PERTAMA: EMPAT batch kecil paralel 6+6+6+6 item
  //    (bukan satu batch 12) dengan content-first dari shim + urutan
  //    mesin dict-first (fastFirst) -> teks pertama terlihat sesudah
  //    ~1 batch (~1-2 dtk saat upstream sehat, ~1,5 dtk saat
  //    gtx/MyMemory 429), dan h1 + awal paragraf terlihat tetap masuk
  //    jendela cepat walau chrome header/banner mendorongnya keluar
  //    dari 12 item pertama (FIX-FV, FIRST-VISIBLE.md);
  //  - sisa teks dalam batch 50 item / 8.000 karakter (plafon API)
  //    dengan 4 fetch berjalan BERSAMAAN — total ~4x lebih cepat;
  //  - tiap batch diterapkan begitu fetch-nya kembali (progresif;
  //    urutan apply boleh tidak berurutan — apply bersifat per-id);
  //  - teks yang SAMA hanya di-fetch sekali (dedupe per teks), lalu
  //    dipetakan ke semua id yang memakainya;
  //  - teks yang sedang di-fetch didaftarkan di trInflightTextsRef
  //    supaya collect-more observer tidak me-fetch ulang teks yang
  //    sudah dalam perjalanan (duplikasi baseline: 331 item di-fetch
  //    untuk 151 node di g-many).
  // Item >500 karakter tidak bisa lewat API (400 untuk satu request)
  // -> diterapkan apa adanya (teks asli, tanpa ubah halaman).
  // Gagal: batch pertama gagal (sesudah 1 retry) -> perilaku lama:
  // restore total + matikan mode + toast gagal. Batch susulan gagal
  // -> teksnya dibiarkan asli, terjemahan yang sudah diterapkan
  // dipertahankan, toast jujur di akhir ("Sebagian teks gagal…").
  // followUp (teks baru) yang gagal -> diam seperti sebelumnya.
  // Runner batch PARALEL + progresif (DESAIN §D1–D6, 3 Des 2026 —
  // menggantikan runner lama yang menembak tanpa pacer, tanpa timeout,
  // dan mati pada 429 pertama):
  //  - batch PERTAMA = viewport, kecil (12 teks / 5.000 karakter),
  //    LEWAT TANPA TOKEN pacer -> terjemahan pertama terlihat <5 dtk;
  //  - sisa teks dalam batch 80 item / 14.000 karakter (plafon API
  //    baru 100/16.000), 4 fetch bersamaan, apply progresif per batch;
  //  - batch ADAPTIF: bila satu batch butuh >15 dtk, batch berikut
  //    40 item; bila 2 batch beruntun <8 dtk, kembali ke 80;
  //  - teks >1.500 karakter dipecah di batas kalimat (bukan dibiarkan
  //    Inggris seperti dulu), diterjemahkan per potongan, digabung lagi;
  //  - fetchBatch: AbortController 60 dtk (FIX3: naik dari 30 dtk —
  //    batch 80 item butuh ~28 dtk di server, di tepi timeout lama),
  //    pacer token bucket,
  //    backoff 429 (2/5/10 dtk, maks 3x, hormati Retry-After maks
  //    10 dtk), retry 5xx/network 2x, 429 TIDAK membunuh run;
  //  - watchdog 90 dtk REPORT-ONLY + hard stop absolut 15 menit
  //    (FIX2, 3 Des 2026 — dulu watchdog menyetop penjadwalan;
  //    FIX3: 10 -> 15 menit, run dingin butuh ~500-700 dtk pada
  //    upstream terdegradasi):
  //    laporan 90 dtk jujur tapi run LANJUT sampai antrean habis;
  //    heartbeat progres 5 dtk + toast persen sticky
  //    ("Menerjemahkan… 42% (296/700)") — run tidak pernah diam,
  //    TERMASUK ronde recollect/follow-up (quiet + showProgress);
  //    saat hard stop menyala, toast penghubung sticky
  //    ("…Melanjutkan sisa terjemahan…") menutup jeda sampai
  //    recollect menampilkan progresnya sendiri (FIX3);
  //  - antrean tunggal per tab: chunk collect susulan + follow-up
  //    observer dikonsumsi runner yang sama sampai kosong (bukan
  //    runner baru per chunk).
  // Gagal: batch pertama gagal SESUDAH semua retry -> perilaku lama:
  // restore total + matikan mode + toast (pesan bedakan limiter vs
  // mesin) — TAPI hanya ronde UTAMA. Ronde follow-up/recollect yang
  // batch pertamanya gagal TIDAK BOLEH membuang antrean (FIX3, gate
  // run 2: ~7.135 item hilang): batch pertama dihitung gagal lalu
  // LANJUT ke potongan + bulk. Batch susulan / per-item gagal ->
  // teksnya dicatat gagal lalu di-RETRY sekali di akhir run (FIX3);
  // hanya yang masih gagal sesudah retry yang dibiarkan asli, dan
  // toast "Halaman diterjemahkan" HANYA tampil bila 0 teks gagal
  // tersisa (lintas ronde, trFailedTextsRef).
  // followUp yang gagal -> diam seperti sebelumnya.
  const runPageTranslate = useCallback(
    async (
      tabId: string,
      requestId: number,
      items: { id: string; text: string }[],
      total: number,
      done0: number,
      opts?: { quiet?: boolean; followUp?: boolean; showProgress?: boolean },
    ) => {
      const gen = trGenRef.current;
      const frame = iframeRefs.current[tabId] ?? null;
      const isStale = () =>
        trGenRef.current !== gen ||
        trPageRef.current[tabId]?.enabled !== true;
      const FIRST_BATCH_CHARS = 5000;
      const BULK_BATCH_ITEMS = 80;
      const BULK_BATCH_CHARS = 14000;
      const CONCURRENCY = 4;
      const FETCH_TIMEOUT_MS = 60_000;
      const RETRY_429_DELAYS_MS = [2000, 5000, 10000];
      const RETRY_NET_DELAYS_MS = [2000, 5000];
      const WATCHDOG_MS = 90_000;
      const HEARTBEAT_MS = 5000;
      const HARD_STOP_MS = 900_000;
      const STREAM_WAIT_MAX_MS = 5000;
      type TranslateBatchJson = {
        status?: string;
        code?: string;
        translations?: {
          original?: unknown;
          translated?: unknown;
          failed?: unknown;
        }[];
        message?: string;
      };
      // Dedupe per teks (urutan kemunculan pertama dipertahankan).
      type Uniq = { text: string; ids: string[] };
      type FetchBatchOk = {
        byText: Map<string, string>;
        failed: Set<string>;
      };
      type FetchBatchResult =
        | FetchBatchOk
        | { error: "rate_limited" | "failed" }
        | null;
      type RoundResult = "ok" | "failed-rate" | "failed";
      // Potong teks panjang di batas kalimat — SALINAN splitIntoChunks /
      // joinChunks dari app/api/translate/route.ts (sumber yang sama,
      // supaya pemotongan + penggabungan konsisten dengan server).
      type LongChunk = { text: string; spaceAfter: boolean };
      const splitLongText = (text: string, limit: number): LongChunk[] => {
        const chunks: LongChunk[] = [];
        let rest = text;
        while (rest.length > limit) {
          const slice = rest.slice(0, limit);
          let cut = -1;
          for (let i = slice.length - 1; i >= 0; i--) {
            const c = slice[i];
            if (c === "." || c === "!" || c === "?" || c === "\n") {
              if (
                i === slice.length - 1 ||
                slice[i + 1] === " " ||
                slice[i + 1] === "\n"
              ) {
                cut = i + 1;
                break;
              }
            }
          }
          if (cut <= 0) cut = limit;
          const piece = rest.slice(0, cut);
          const next = rest.slice(cut);
          const spaceAfter =
            /^\s/.test(next) || /[.!?]$/.test(piece.trimEnd());
          chunks.push({ text: piece, spaceAfter });
          rest = next.replace(/^\s+/, "");
        }
        if (rest.length > 0) chunks.push({ text: rest, spaceAfter: false });
        return chunks;
      };
      const joinLongText = (parts: string[], chunks: LongChunk[]): string => {
        let out = "";
        for (let i = 0; i < parts.length; i++) {
          if (i > 0 && chunks[i - 1].spaceAfter) out += " ";
          out += parts[i];
        }
        return out;
      };
      // RUMUS (item 2, Des 2026): teks yang SELURUHNYA rumus kimia
      // (CO2, H2O, 6CO2, ...) tidak diterjemahkan — pakai teks asli.
      // Aturan yang SAMA seperti shim (__trIsFormulaText) dan server
      // (isFormulaText di app/api/translate/route.ts): sisa sesudah
      // spasi/angka/operator dibuang harus tersusun dari simbol unsur
      // tabel periodik, lalu harus ada angka, simbol 2-huruf, atau
      // tepat 2 simbol 1-huruf. RONDE 2 (ITEM 1): ditambah SIMBOL
      // TUNGGAL + MUATAN — fragmen "O" (pecahan H2O) diterjemahkan
      // Google menjadi "HAI", jadi "O"/"H"/"H+"/"O-" dilewati tanpa
      // mesin (trade-off: kata ganti "I" ikut dilewati — lihat
      // route.ts). Teks biasa tidak kena ("HELLO" /
      // "Photosynthesis" gagal uji simbol). Lapis runner ini menutup
      // cache klien lama berisi terjemahan rusak ("BERSAMA 2",
      // "HAI") dan server versi lama yang mengembalikan rumus yang
      // sudah dirusak.
      const FORMULA_ELEMENT_SYMS =
        "He|Li|Be|Ne|Na|Mg|Al|Si|Cl|Ar|Ca|Sc|Ti|Cr|Mn|Fe|Co|Ni|Cu|Zn|Ga|Ge|As|Se|Br|Kr|Rb|Sr|Zr|Nb|Mo|Tc|Ru|Rh|Pd|Ag|Cd|In|Sn|Sb|Te|Xe|Cs|Ba|La|Ce|Pr|Nd|Pm|Sm|Eu|Gd|Tb|Dy|Ho|Er|Tm|Yb|Lu|Hf|Ta|Re|Os|Ir|Pt|Au|Hg|Tl|Pb|Bi|Po|At|Rn|Fr|Ra|Ac|Th|Pa|Np|Pu|Am|Cm|Bk|Cf|Es|Fm|Md|No|Lr|Rf|Db|Sg|Bh|Hs|Mt|Ds|Rg|Cn|Nh|Fl|Mc|Lv|Ts|Og|H|B|C|N|O|F|P|S|K|V|Y|I|W|U";
      const isFormulaText = (text: string): boolean => {
        const t = text.trim();
        if (!t || !/[A-Za-z]/.test(t)) return false;
        const rest = t.replace(
          /[0-9\u2080-\u2089\u00B2\u00B3\u00B9\u2070-\u2079\u207A\u207B\s+\-−→⇌=·•().,/:^]+/g,
          "",
        );
        if (!rest) return false;
        const seqRe = new RegExp(`^(?:${FORMULA_ELEMENT_SYMS})+$`);
        if (!seqRe.test(rest)) return false;
        const syms = rest.match(
          new RegExp(`(?:${FORMULA_ELEMENT_SYMS})`, "g"),
        );
        if (!syms || syms.join("") !== rest) return false;
        if (/[0-9\u2080-\u2089\u00B2\u00B3\u00B9\u2070-\u2079]/.test(t))
          return true;
        if (syms.some((s) => s.length === 2)) return true;
        if (syms.length === 2) return true;
        // RONDE 2: simbol tunggal ("O", "H") atau bermuatan ("H+").
        if (syms.length === 1) {
          if (/^[A-Za-z]$/.test(t)) return true;
          if (/^[A-Za-z][+\-−⁺⁻]$/.test(t)) return true;
        }
        return false;
      };
      // Validasi junk (RONDE 2, ITEM 1 — cerminan isJunkTranslation
      // di app/api/translate/route.ts): bila server (versi lama /
      // cache) mengembalikan terjemahan berisi frasa sampah TM yang
      // terbukti ("Tenaga Ahli", "SKK Migas"), jangan ditempel dan
      // jangan di-cache — perlakukan item itu sebagai gagal supaya
      // di-retry di akhir run dan toast akhir jujur.
      const JUNK_OUTPUT_PHRASES = ["tenaga ahli", "skk migas"];
      const isJunkTranslation = (translated: string): boolean => {
        const lower = translated.toLowerCase();
        return JUNK_OUTPUT_PHRASES.some((p) => lower.includes(p));
      };
      let done = done0;
      // G2-FIX (4 Des 2026): patokan apply RONDE INI — hitungan apply
      // nyata (trDocAppliedRef) saat run ini mulai. hasRealApply di
      // blok toast akhir memakai selisih terhadap patokan ini, bukan
      // nilai kumulatif dokumen (lihat TRACE §2.2: ronde uniq=0 lolos
      // lewat ~5.876 apply dokumen lama dan mengklaim sukses palsu).
      const applied0 = trDocAppliedRef.current.get(tabId) ?? 0;
      // FIX5 (b): penghitung progres yang jujur.
      // - totalRun: total BERJALAN — tumbuh saat teks baru masuk lewat
      //   antrean (observer more:true) selama run; total parameter
      //   hanya total collect awal. Tanpa ini done melampaui total
      //   (live: 12649/7881).
      // - countedIds: id yang SUDAH dihitung ke `done` di run ini —
      //   retry teks gagal (dihapus dari trDoneTextsRef lalu di-fetch
      //   + di-apply ulang) dulu menghitung id yang sama DUA kali.
      // - shownTotal: total yang DITAMPILKAN — tidak pernah di bawah
      //   done, supaya tampilan "x/y" tidak pernah mustahil apa pun
      //   penyebabnya (node hilang, drift recollect, dsb.).
      let totalRun = total;
      const countedIds = new Set<string>();
      const shownTotal = () => Math.max(totalRun, done);
      let stopRun = false;
      let hardStopShown = false;
      let lastRetryToastAt = 0;
      const translatedById = new Map<string, string>();
      // FIX3 (item 2+3): pelacak teks gagal run ini (teks asli ->
      // Uniq). noteFailed menghitung sekali per teks supaya retry
      // tidak menggandakan angka; markSucceeded menghapus teks dari
      // daftar gagal lintas ronde (trFailedTextsRef) begitu satu
      // percobaan berhasil. cachedMap membangun peta teks->terjemahan
      // untuk item cache — applyUniq mencari BERDASARKAN TEKS, jadi
      // meneruskan translatedById (kunci id) akan menerapkan teks
      // asli (bug laten di dua call site lama, diperbaiki di sini).
      const failedMap = new Map<string, Uniq>();
      const noteFailed = (u: Uniq) => {
        if (!failedMap.has(u.text)) failedMap.set(u.text, u);
      };
      const markSucceeded = (text: string) => {
        trFailedTextsRef.current.get(tabId)?.delete(text);
      };
      const cachedMap = (list: Uniq[]): Map<string, string> => {
        const m = new Map<string, string>();
        for (const u of list)
          m.set(u.text, translatedById.get(u.ids[0] ?? "") ?? u.text);
        return m;
      };
      const progressToast = () => {
        // FIX2: ronde recollect/follow-up (quiet) tetap menampilkan
        // progres bila showProgress — tidak ada jalur run yang diam
        // >5 dtk. Toast akhir tetap ditekan untuk ronde quiet (di bawah).
        if (totalRun < 20 || (opts?.quiet && !opts?.showProgress)) return;
        // FIX5 (b): persen + penyebut memakai total berjalan, dan
        // tidak pernah menampilkan done > total.
        const st = shownTotal();
        const pct = Math.min(100, Math.round((done / st) * 100));
        showToast(`Menerjemahkan… ${pct}% (${done}/${st})`, {
          sticky: true,
        });
      };
      const markKnown = (batch: Uniq[]) => {
        let known = trDoneTextsRef.current.get(tabId);
        if (!known) {
          known = new Set<string>();
          trDoneTextsRef.current.set(tabId, known);
        }
        for (const u of batch) known.add(u.text);
      };
      const applyUniq = (batch: Uniq[], byText: Map<string, string>) => {
        if (isStale()) return;
        const applyItems: { id: string; translated: string }[] = [];
        for (const u of batch) {
          const tr = byText.get(u.text) ?? u.text;
          for (const id of u.ids) {
            translatedById.set(id, tr);
            applyItems.push({ id, translated: tr });
          }
        }
        if (applyItems.length === 0) return;
        sendTranslateCommand(frame, {
          type: "pijar-translate",
          action: "apply",
          requestId,
          items: applyItems,
        });
        markKnown(batch);
        // FIX5 (b): hitung tiap id SEKALI per run — apply ulang di
        // ronde retry (teks gagal) tidak boleh menambah `done` lagi.
        let added = 0;
        for (const item of applyItems) {
          if (!countedIds.has(item.id)) {
            countedIds.add(item.id);
            added++;
          }
        }
        done += added;
        // RELOADFIX (3 Des 2026): hitung apply nyata ke dokumen ini —
        // satu-satunya bukti untuk toast sukses (lihat blok toast akhir
        // di bawah). Hanya naik di sini, direset tiap dokumen baru.
        if (added > 0)
          trDocAppliedRef.current.set(
            tabId,
            (trDocAppliedRef.current.get(tabId) ?? 0) + added,
          );
        setTrPageEntry(tabId, { done, total: shownTotal() });
        progressToast();
      };
      // Satu batch -> POST /api/translate lewat pacer (DESAIN §D4b).
      // Map+failed = sukses (ok/partial, per-item gagal tetap di
      // byText sebagai teks asli); {error} = gagal sesudah semua
      // retry; null = stale (pemanggil cek isStale).
      const fetchBatch = async (
        batch: Uniq[],
        fOpts?: { freeToken?: boolean; fastFirst?: boolean },
      ): Promise<FetchBatchResult> => {
        if (!fOpts?.freeToken) {
          const ok = await acquireTranslateToken(isStale);
          if (!ok) return null;
        }
        let invalidRetries = 0;
        let attempt429 = 0;
        let attemptNet = 0;
        for (;;) {
          if (isStale()) return null;
          const ctrl = new AbortController();
          const timer = window.setTimeout(
            () => ctrl.abort(),
            FETCH_TIMEOUT_MS,
          );
          let res: Response | null = null;
          let json: TranslateBatchJson | null = null;
          let netErr = false;
          try {
            res = await fetch("/api/translate", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                texts: batch.map((u) => u.text),
                target: "id",
                ...(fOpts?.fastFirst ? { fastFirst: true } : {}),
              }),
              signal: ctrl.signal,
            });
            json = (await res.json().catch(
              () => null,
            )) as TranslateBatchJson | null;
          } catch {
            netErr = true;
          } finally {
            window.clearTimeout(timer);
          }
          if (isStale()) return null;
          const status = res?.status;
          const is429 = status === 429 || json?.code === "rate_limited";
          const valid =
            !netErr &&
            json &&
            (json.status === "ok" || json.status === "partial") &&
            Array.isArray(json.translations);
          if (valid) {
            const byText = new Map<string, string>();
            const failed = new Set<string>();
            for (const tr of json?.translations ?? []) {
              if (
                tr &&
                typeof tr.original === "string" &&
                typeof tr.translated === "string"
              ) {
                // RUMUS (item 2): pertahanan lapis runner — bila
                // server (versi lama) mengembalikan rumus yang sudah
                // dirusak MT, paksa kembali ke teks asli dan timpa
                // cache klien dengan yang asli. Bukan "gagal": rumus
                // memang tidak diterjemahkan.
                if (isFormulaText(tr.original)) {
                  byText.set(tr.original, tr.original);
                  trCacheRef.current.set(tr.original, tr.original);
                  continue;
                }
                // JUNK (RONDE 2, ITEM 1): terjemahan berisi frasa
                // sampah TM yang terbukti ("Tenaga Ahli", "SKK
                // Migas") TIDAK ditempel dan TIDAK di-cache — item
                // dicatat gagal (teks asli dipakai sementara) supaya
                // di-retry di akhir run dan toast akhir jujur.
                if (
                  tr.failed !== true &&
                  isJunkTranslation(tr.translated)
                ) {
                  byText.set(tr.original, tr.original);
                  failed.add(tr.original);
                  continue;
                }
                byText.set(tr.original, tr.translated);
                if (tr.failed === true) failed.add(tr.original);
                else trCacheRef.current.set(tr.original, tr.translated);
              }
            }
            for (const u of batch)
              if (!byText.has(u.text)) byText.set(u.text, u.text);
            return { byText, failed };
          }
          if (is429) {
            if (attempt429 < RETRY_429_DELAYS_MS.length) {
              let delay = RETRY_429_DELAYS_MS[attempt429];
              attempt429++;
              // Hormati Retry-After bila lebih besar — tapi dibatasi
              // 10 dtk: Retry-After route (60 dtk) secara harfiah
              // akan menabrak watchdog 90 dtk, sementara bucket
              // route sendiri terisi 1 token per 2 dtk — 10 dtk
              // sudah jauh melebihi kebutuhan satu retry.
              const ra = res?.headers.get("Retry-After");
              if (ra) {
                const raMs = parseInt(ra, 10) * 1000;
                if (Number.isFinite(raMs) && raMs > delay)
                  delay = Math.min(raMs, 10000);
              }
              lastRetryToastAt = Date.now();
              if (!opts?.quiet)
                showToast("Server terjemahan sibuk — mencoba lagi…", {
                  sticky: true,
                });
              await new Promise((r) => window.setTimeout(r, delay));
              if (isStale()) return null;
              const ok = await acquireTranslateToken(isStale);
              if (!ok) return null;
              continue;
            }
            return { error: "rate_limited" };
          }
          if (netErr || (status !== undefined && status >= 500)) {
            if (attemptNet < RETRY_NET_DELAYS_MS.length) {
              const delay = RETRY_NET_DELAYS_MS[attemptNet];
              attemptNet++;
              await new Promise((r) => window.setTimeout(r, delay));
              if (isStale()) return null;
              const ok = await acquireTranslateToken(isStale);
              if (!ok) return null;
              continue;
            }
            return { error: "failed" };
          }
          // Respons invalid lain (bukan ok/partial, bukan 429/5xx):
          // 1 retry sesudah 800 ms (perilaku lama).
          if (invalidRetries < 1) {
            invalidRetries++;
            await new Promise((r) => window.setTimeout(r, 800));
            if (isStale()) return null;
            const ok = await acquireTranslateToken(isStale);
            if (!ok) return null;
            continue;
          }
          return { error: "failed" };
        }
      };
      // Batch-batch dari satu daftar, diambil malas (lazy) oleh
      // CONCURRENCY worker — ukuran batch adaptif (DESAIN §D2):
      // >15 dtk -> 40 item; 2x beruntun <8 dtk -> kembali 80.
      const runBatches = async (
        list: Uniq[],
        onBatch: (batch: Uniq[], res: FetchBatchOk) => void,
        bOpts?: {
          onBatchFail?: (batch: Uniq[]) => void;
          shouldStop?: () => boolean;
        },
      ): Promise<void> => {
        let next = 0;
        let bulkItems = BULK_BATCH_ITEMS;
        let fastStreak = 0;
        const takeBatch = (): Uniq[] | null => {
          if (next >= list.length) return null;
          const batch: Uniq[] = [];
          let chars = 0;
          while (next < list.length && batch.length < bulkItems) {
            const len = list[next].text.length;
            if (batch.length > 0 && chars + len > BULK_BATCH_CHARS) break;
            batch.push(list[next]);
            chars += len;
            next++;
          }
          return batch.length > 0 ? batch : null;
        };
        const workers = Array.from(
          { length: Math.min(CONCURRENCY, list.length) },
          async () => {
            for (;;) {
              if (bOpts?.shouldStop?.()) return;
              const batch = takeBatch();
              if (!batch) return;
              const tStart = Date.now();
              const res = await fetchBatch(batch);
              const dt = Date.now() - tStart;
              if (dt > 15000) {
                bulkItems = 40;
                fastStreak = 0;
              } else if (dt < 8000) {
                fastStreak++;
                if (fastStreak >= 2) {
                  bulkItems = BULK_BATCH_ITEMS;
                  fastStreak = 0;
                }
              } else {
                fastStreak = 0;
              }
              if (bOpts?.shouldStop?.()) return;
              if (!res) return; // stale
              if ("error" in res) {
                // FIX3 (item 2): batch gagal dihitung lewat
                // onBatchFail lalu LANJUT ke batch berikutnya — tidak
                // ada lagi opsi berhenti-yang-membuang-sisa-antrean.
                bOpts?.onBatchFail?.(batch);
                continue;
              }
              onBatch(batch, res);
            }
          },
        );
        await Promise.all(workers);
      };
      // Satu ronde: dedupe -> klasifikasi -> batch pertama -> teks
      // panjang -> bulk. "failed-rate"/"failed" = batch pertama gagal
      // sesudah semua retry (pemanggil putuskan restore atau diam).
      const processRound = async (
        roundItems: { id: string; text: string }[],
        roundOpts: { followUp: boolean },
      ): Promise<RoundResult> => {
        const knownRound = trDoneTextsRef.current.get(tabId);
        const uniq: Uniq[] = [];
        const uniqByText = new Map<string, Uniq>();
        for (const it of roundItems) {
          if (knownRound?.has(it.text)) continue;
          let u = uniqByText.get(it.text);
          if (!u) {
            u = { text: it.text, ids: [] };
            uniqByText.set(it.text, u);
            uniq.push(u);
          }
          u.ids.push(it.id);
        }
        // RELOADFIX-EXAM (3 Des 2026): teks tanpa huruf apa pun (jam
        // "14:28", angka "0 / 3", simbol "…") tidak bisa diterjemahkan
        // — tandai dikenal tanpa fetch. Tanpa ini, timer ujian yang
        // berdetak tiap detik membuat tiap siklus recollect/fetch
        // mengirim request baru untuk nilai jam yang baru, membakar
        // bucket route (30/menit) + kuota upstream, sehingga soal baru
        // ikut kena 429 (exam4: 86 request, 8× 429). \p{L} = huruf
        // Unicode apa pun, jadi teks CJK/Arab tetap di-fetch normal.
        for (let i = uniq.length - 1; i >= 0; i--) {
          if (!/\p{L}/u.test(uniq[i].text)) {
            let ks = trDoneTextsRef.current.get(tabId);
            if (!ks) {
              ks = new Set<string>();
              trDoneTextsRef.current.set(tabId, ks);
            }
            ks.add(uniq[i].text);
            uniq.splice(i, 1);
          }
        }
        if (uniq.length === 0) return "ok";
        const preTranslated: Uniq[] = [];
        const toFetch: Uniq[] = [];
        const longParents: { parent: Uniq; chunks: LongChunk[] }[] = [];
        for (const u of uniq) {
          // RUMUS (item 2): teks yang seluruhnya rumus kimia (CO2,
          // H2O, 6CO2, ...) TIDAK diterjemahkan — pakai teks asli.
          // Juga menutup cache klien lama yang berisi terjemahan
          // rusak ("BERSAMA 2") dari sebelum perbaikan ini.
          if (isFormulaText(u.text)) {
            for (const id of u.ids) translatedById.set(id, u.text);
            preTranslated.push(u);
            continue;
          }
          if (u.text.length > 1500) {
            longParents.push({ parent: u, chunks: splitLongText(u.text, 1500) });
            continue;
          }
          const cached = trCacheRef.current.get(u.text);
          if (cached !== undefined) {
            for (const id of u.ids) translatedById.set(id, cached);
            preTranslated.push(u);
          } else {
            toFetch.push(u);
          }
        }
        // Potongan teks panjang: dedupe per potongan, cek cache klien.
        const pieceByText = new Map<string, string>();
        const pieceFailed = new Set<string>();
        const pieceUniqs: Uniq[] = [];
        const pieceSeen = new Set<string>();
        for (const lp of longParents) {
          for (const c of lp.chunks) {
            if (pieceSeen.has(c.text)) continue;
            pieceSeen.add(c.text);
            const cached = trCacheRef.current.get(c.text);
            if (cached !== undefined) pieceByText.set(c.text, cached);
            else pieceUniqs.push({ text: c.text, ids: [] });
          }
        }
        // Daftarkan teks in-flight (anti-duplikasi collect-more).
        const inflight = trInflightTextsRef.current;
        for (const u of toFetch) inflight.add(u.text);
        for (const p of pieceUniqs) inflight.add(p.text);
        try {
          if (toFetch.length === 0 && pieceUniqs.length === 0) {
            if (isStale()) return "ok";
            applyUniq(preTranslated, cachedMap(preTranslated));
            return "ok";
          }
          // 1. Gelombang pertama (viewport, kecil): EMPAT batch paralel
          // 6+6+6+6 item — batch pertama bebas token pacer, sisanya
          // lewat pacer biasa (bucket penuh saat run mulai, tanpa
          // tunggu). FIX-FV (lihat FIRST-VISIBLE.md): 12 item pertama
          // collect hampir semuanya chrome header (Search, Donate,
          // Log in, …) dengan h1 di posisi ~7; sedikit saja urutan
          // collect bergeser (item TOC/banner sebelum h1), h1 + kata
          // pertama paragraf terlihat terdorong keluar dari batch
          // pertama dan first-visible melompat 3 dtk -> 9-14 dtk
          // (batch bulk ~8-10 dtk). Dua lapisan menutup dorongan itu:
          // (1) CONTENT-FIRST di shim — h1 + paragraf artikel selalu
          // di depan chrome di viewport yang sama; (2) gelombang 24
          // item sebagai jaring pengaman bila halaman tanpa
          // <main>/<article> (sort content-first tidak berlaku).
          // Teori "batch 6 item = 1 gelombang upstream ~1x latensi"
          // TIDAK TERBUKTI: fv-p1b-a mengukur batch 6 item 4,4-5,8
          // dtk (latensi per item upstream ~1,1-5,8 dtk mendominasi
          // atas jumlah gelombang saat gtx/MyMemory 429). Karena itu
          // gelombang memakai fastFirst (dict-first) — satu-satunya
          // yang terbukti memangkas latensi batch pertama saat
          // upstream terdegradasi. Dan batch #1 ditembak SENDIRIAN
          // (sekuensial, bukan Promise.all berempat): 1 request =
          // 1,9 dtk vs 4 request bersamaan = 4,3-4,4 dtk per batch
          // (kontensi egress, fv-final-a + curl langsung).
          const WAVE_BATCH_ITEMS = 6;
          const WAVE_BATCHES = 4;
          const takeFirst = (
            list: Uniq[],
            start: number,
            maxItems: number,
          ): Uniq[] => {
            const out: Uniq[] = [];
            let chars = 0;
            for (let i = start; i < list.length; i++) {
              const u = list[i];
              if (out.length >= maxItems) break;
              if (out.length > 0 && chars + u.text.length > FIRST_BATCH_CHARS)
                break;
              out.push(u);
              chars += u.text.length;
            }
            return out;
          };
          let first: Uniq[] = [];
          let rest: Uniq[] = [];
          const wave: Uniq[][] = [];
          if (toFetch.length > 0) {
            let taken = 0;
            for (let w = 0; w < WAVE_BATCHES; w++) {
              const b = takeFirst(toFetch, taken, WAVE_BATCH_ITEMS);
              if (b.length === 0) break;
              wave.push(b);
              taken += b.length;
            }
            first = wave[0] ?? [];
            rest = toFetch.slice(taken);
          }
          if (first.length > 0) {
            // FIX-FV (SEKUENSIAL): batch #1 ditembak SENDIRIAN dulu
            // dan diterapkan begitu kembali — batch 2-4 BARU ditembak
            // sesudahnya. Alasan terukur (fv-final-a + curl langsung
            // ke /api/translate): 1 request 6 item fastFirst = 1,9
            // dtk, sementara 4 request bersamaan = 4,3-4,4 dtk per
            // batch (kontensi egress: 24 koneksi upstream bersamaan
            // lewat relay CONNECT; latensi naik dengan jumlah request
            // bersamaan, bukan ukuran batch — 1 req 12 item 2,3 dtk,
            // 2 req 4,1 dtk, 4 req 4,4 dtk). Promise.all lama membuat
            // apply batch #1 menunggu batch paling lambat. Batch 2-4
            // tidak memengaruhi first-visible (h1 sudah di batch #1
            // berkat content-first), jadi keterlambatan mereka ~2 dtk
            // tidak masalah; cakupan 24 item tetap dipertahankan.
            const firstRes = await fetchBatch(first, {
              freeToken: true,
              fastFirst: true,
            });
            if (isStale() || stopRun) return "ok";
            if (!firstRes) return "ok"; // stale
            if ("error" in firstRes) {
              if (!roundOpts.followUp)
                return firstRes.error === "rate_limited"
                  ? "failed-rate"
                  : "failed";
              // FIX3 (item 2): batch pertama ronde follow-up gagal
              // TIDAK BOLEH membuang antrean (gate run 2: ~7.135 item
              // hilang) — hitung batch pertama sebagai gagal, terapkan
              // teks cache, lalu LANJUTKAN ke potongan + bulk di bawah
              // (bukan return dini). Ronde utama mempertahankan
              // perilaku lama (restore + matikan mode).
              for (const u of first) noteFailed(u);
              applyUniq(preTranslated, cachedMap(preTranslated));
            } else {
              for (const u of first) {
                if (firstRes.failed.has(u.text)) noteFailed(u);
                else markSucceeded(u.text);
              }
              const combined = new Map<string, string>(firstRes.byText);
              for (const u of preTranslated)
                combined.set(
                  u.text,
                  translatedById.get(u.ids[0] ?? "") ?? u.text,
                );
              applyUniq([...preTranslated, ...first], combined);
            }
            // Batch-batch berikutnya gelombang pertama: ditembak
            // bersamaan SESUDAH batch pertama diterapkan. Gagal ->
            // hitung gagal + lanjut (TIDAK PERNAH me-restore — batch
            // pertama sudah diterapkan). null = stale.
            if (wave.length > 1 && !isStale() && !stopRun) {
              const restRes = await Promise.all(
                wave.slice(1).map((b) => fetchBatch(b, { fastFirst: true })),
              );
              for (let w = 1; w < wave.length; w++) {
                const res = restRes[w - 1];
                const batch = wave[w];
                if (!res || isStale() || stopRun) break;
                if ("error" in res) {
                  for (const u of batch) noteFailed(u);
                } else {
                  for (const u of batch) {
                    if (res.failed.has(u.text)) noteFailed(u);
                    else markSucceeded(u.text);
                  }
                  applyUniq(batch, res.byText);
                }
              }
            }
          } else {
            applyUniq(preTranslated, cachedMap(preTranslated));
          }
          if (isStale() || stopRun) return "ok";
          // 2. Teks panjang: terjemahkan potongannya (bulk), gabung
          // kembali per kalimat — potongan gagal = potongan asli.
          if (pieceUniqs.length > 0) {
            await runBatches(
              pieceUniqs,
              (batch, res) => {
                for (const u of batch) {
                  const tr = res.byText.get(u.text);
                  if (tr !== undefined) pieceByText.set(u.text, tr);
                  if (res.failed.has(u.text)) pieceFailed.add(u.text);
                }
              },
              {
                // FIX3 (item 2): potongan yang batch-nya gagal ikut
                // dihitung gagal (sebelumnya diam-diam kembali ke
                // teks asli tanpa jejak) supaya retry akhir run
                // bisa mencoba induk teks panjangnya lagi.
                onBatchFail: (batch) => {
                  for (const u of batch) pieceFailed.add(u.text);
                },
              },
            );
            if (isStale() || stopRun) return "ok";
            const joinedMap = new Map<string, string>();
            const longUniqs: Uniq[] = [];
            for (const lp of longParents) {
              const parts = lp.chunks.map(
                (c) => pieceByText.get(c.text) ?? c.text,
              );
              joinedMap.set(lp.parent.text, joinLongText(parts, lp.chunks));
              longUniqs.push(lp.parent);
              if (lp.chunks.some((c) => pieceFailed.has(c.text)))
                noteFailed(lp.parent);
              else markSucceeded(lp.parent.text);
            }
            applyUniq(longUniqs, joinedMap);
            if (isStale() || stopRun) return "ok";
          }
          // 3. Sisa: batch bulk adaptif, 4 fetch bersamaan, apply
          // progresif. Per-item gagal (failed:true) ikut dihitung.
          // FIX3 (item 2): batch bulk yang gagal TIDAK menghentikan
          // ronde (dulu stopOnFail di ronde follow-up membuang sisa
          // antrean tanpa dihitung) — hitung batch-nya sebagai gagal
          // lalu LANJUTKAN ke batch berikutnya; penghentian hanya
          // bila stale / hard stop.
          if (rest.length > 0) {
            await runBatches(
              rest,
              (batch, res) => {
                for (const u of batch) {
                  if (res.failed.has(u.text)) noteFailed(u);
                  else markSucceeded(u.text);
                }
                applyUniq(batch, res.byText);
              },
              {
                onBatchFail: (batch) => {
                  for (const u of batch) noteFailed(u);
                },
                shouldStop: () => isStale() || stopRun,
              },
            );
          }
          return "ok";
        } finally {
          for (const u of toFetch) inflight.delete(u.text);
          for (const p of pieceUniqs) inflight.delete(p.text);
        }
      };
      trRunnerActiveRef.current.add(tabId);
      // Heartbeat progres 5 dtk (DESAIN §D6.2): menutup celah antar
      // apply yang lama; tidak menimpa toast retry 429 yang baru.
      // FIX2: heartbeat jalan juga sesudah laporan watchdog 90 dtk
      // (watchdog kini report-only, run lanjut) dan di ronde
      // recollect/follow-up (showProgress); berhenti hanya bila stale,
      // hard stop, atau ronde quiet tanpa showProgress.
      const heartbeatTimer = window.setInterval(() => {
        if (isStale() || stopRun || (opts?.quiet && !opts?.showProgress)) return;
        if (Date.now() - lastRetryToastAt < 3000) return;
        progressToast();
      }, HEARTBEAT_MS);
      // Watchdog 90 dtk — FIX2 (3 Des 2026): REPORT-ONLY, bukan
      // penghenti (dulu set stopRun = true sehingga run besar berhenti
      // di ~21-25% dan sisanya hanya lanjut diam-diam via recollect).
      // Saat menyala: toast jujur dengan angka nyata (sticky — heartbeat
      // menggantikannya dengan progres ≤5 dtk kemudian), TAPI run
      // LANJUTKAN sampai antrean habis dan toast sukses/sebagian tampil.
      // Mode TETAP ON (teks yang sudah diterjemahkan dipertahankan).
      const watchdogTimer = window.setTimeout(() => {
        if (isStale()) return;
        showToast(
          `Terjemahan belum selesai — ${done} dari ${shownTotal()} teks sudah diterjemahkan`,
          { sticky: true },
        );
        setTrPageEntry(tabId, { done, total: shownTotal() });
      }, WATCHDOG_MS);
      // Hard stop absolut 15 menit sejak run dimulai (FIX2: 10 menit;
      // FIX3: 15 menit — run dingin butuh ~500-700 dtk pada upstream
      // terdegradasi, gate run 1 terpotong di 88% oleh batas 10 menit).
      // Pengaman terakhir bila run tak kunjung habis. Alasan 15 menit:
      // run besar nyata (4.099 teks unik, ~52 batch) butuh ~115 dtk
      // pacing saja dan ~6,5 menit pada upstream terdegradasi (batch
      // ~25-30 dtk, 4 worker); 15 menit memberi ruang untuk itu +
      // backoff 429 + satu retry teks gagal, sambil tetap menjadi
      // batas nyata. Tiap batch sudah dibatasi fetch timeout 60 dtk +
      // budget server 25 dtk, jadi tidak ada satu batch pun yang bisa
      // menggantung run selamanya; recollect berhenti sesudah 2x
      // zero-streak; antrean kosong = run selesai. Saat tercapai:
      // hentikan penjadwalan, toast jujur, mode TETAP ON (teks yang
      // sudah diterjemahkan dipertahankan, tanpa restore). Catatan:
      // hard stop ini per-run; ronde recollect berikutnya (bila masih
      // ada teks baru) mendapat budget 15 menit sendiri — total kerja
      // tetap terbatas karena tiap teks hanya di-fetch sekali (dedupe
      // trDoneTextsRef) dan recollect berhenti sesudah 2x zero-streak.
      const hardStopTimer = window.setTimeout(() => {
        if (isStale()) return;
        stopRun = true;
        hardStopShown = true;
        // FIX3 (item 4): toast PENGHUBUNG sticky — gate run 1 diam
        // 34,4 dtk tanpa toast sesudah toast hard stop (1,8 dtk)
        // habis, sampai recollect menampilkan progres. Toast ini
        // TETAP tampil sampai toast progres recollect (sticky juga)
        // menggantikannya; heartbeat run ini sudah berhenti (stopRun)
        // jadi tidak ada yang menimpanya lebih dulu.
        showToast(
          `Terjemahan belum selesai — ${done} dari ${shownTotal()} teks sudah diterjemahkan. Melanjutkan sisa terjemahan…`,
          { sticky: true },
        );
        setTrPageEntry(tabId, { done, total: shownTotal() });
      }, HARD_STOP_MS);
      try {
        // FIX3 (item 2): ronde LANJUTAN — follow-up observer maupun
        // recollect quiet — TIDAK BOLEH membuang antrean (apalagi
        // me-restore halaman) bila batch pertamanya gagal: lanjutkan
        // seperti ronde follow-up. Hanya ronde UTAMA yang
        // mempertahankan restore saat batch pertama gagal.
        const first = await processRound(items, {
          followUp: opts?.followUp === true || opts?.quiet === true,
        });
        if (isStale()) return;
        if (first !== "ok") {
          if (opts?.followUp) return;
          sendTranslateCommand(frame, {
            type: "pijar-translate",
            action: "restore",
            requestId,
          });
          setTrPageEntry(tabId, { enabled: false, done: 0, total: 0 });
          trDoneTextsRef.current.delete(tabId);
          trFailedTextsRef.current.delete(tabId);
          trDocAppliedRef.current.delete(tabId);
          // FIX5 (c): toast akhir — 6 dtk + tercatat.
          showFinalTranslateToast(
            first === "failed-rate"
              ? "Server terjemahan sibuk — coba lagi sebentar lagi"
              : "Terjemahan gagal — halaman tidak diubah",
          );
          return;
        }
        // Kuras antrean tunggal per tab (DESAIN §D7/§13): chunk
        // collect susulan + follow-up observer yang tiba selama run.
        // Bila antrean kosong tapi stream collect masih terbuka, tunggu
        // sebentar (maks 5 dtk) — chunk susulan yang terlambat tetap
        // ditangkap recollect berikutnya bila terlewat.
        let waitedMs = 0;
        for (;;) {
          if (isStale() || stopRun) break;
          const q = trQueueRef.current.get(tabId);
          if (q && q.length > 0) {
            trQueueRef.current.set(tabId, []);
            waitedMs = 0;
            const known = trDoneTextsRef.current.get(tabId);
            const fresh = q.filter(
              (it) =>
                !known?.has(it.text) &&
                !trInflightTextsRef.current.has(it.text),
            );
            if (fresh.length > 0) {
              // FIX5 (b): total run ikut tumbuh dengan teks baru yang
              // masuk lewat antrean (observer more:true) — teks-teks
              // itu bukan bagian total collect awal. Chunk stream
              // biasa sudah termasuk total awal, jadi hanya `extra`
              // yang dicatat handler more:true yang ditambahkan.
              const extra = trQueueExtraRef.current.get(tabId) ?? 0;
              if (extra > 0) {
                trQueueExtraRef.current.set(tabId, 0);
                totalRun += extra;
              }
              await processRound(fresh, { followUp: true });
              continue;
            }
            continue;
          }
          const stream = trStreamRef.current.get(tabId);
          if (stream && stream.open && stream.requestId === requestId) {
            if (waitedMs >= STREAM_WAIT_MAX_MS) break;
            await new Promise((r) => window.setTimeout(r, 120));
            waitedMs += 120;
            continue;
          }
          break;
        }
        if (isStale()) return;
        // FIX3 (item 3): RETRY SEKALI item-item yang gagal di run ini
        // (failed:true dari partial budget-cut maupun gagal batch)
        // sebelum menyatakan selesai. Item gagal dihapus dari
        // trDoneTextsRef supaya processRound tidak melewatinya
        // (applyUniq sudah menandainya dikenal), lalu di-fetch ulang
        // sebagai ronde follow-up — ronde ini tidak pernah membuang
        // antrean (item 2). Item yang berhasil di retry keluar dari
        // failedMap (dan dari trFailedTextsRef lewat markSucceeded);
        // yang masih gagal tetap dihitung di bawah. Retry dilewati
        // bila hard stop menyala — run sudah kehabisan budget, sisa
        // gagal diserahkan ke recollect (sinkronisasi di bawah).
        if (!stopRun && !hardStopShown && failedMap.size > 0) {
          const retryUniqs = [...failedMap.values()];
          const knownRetry = trDoneTextsRef.current.get(tabId);
          for (const u of retryUniqs) knownRetry?.delete(u.text);
          failedMap.clear();
          const retryItems = retryUniqs.flatMap((u) =>
            u.ids.map((id) => ({ id, text: u.text })),
          );
          showToast("Mencoba lagi teks yang gagal diterjemahkan…", {
            sticky: true,
          });
          await processRound(retryItems, { followUp: true });
          if (isStale()) return;
        }
        // FIX3 (item 3): sinkronisasi sisa gagal lintas ronde. Teks
        // yang masih gagal sesudah retry dicatat di trFailedTextsRef
        // (toast akhir di bawah memakai total ini — bukan hanya gagal
        // run ini — supaya recollect tidak mengklaim sukses sementara
        // teks gagal run utama masih Inggris) dan dihapus dari
        // trDoneTextsRef supaya recollect berikutnya mengumpulkannya
        // sebagai fresh dan mencoba lagi. Teks yang berhasil di retry
        // sudah keluar dari failedMap dan sudah dihapus dari store
        // oleh markSucceeded selama ronde retry.
        if (!isStale()) {
          let store = trFailedTextsRef.current.get(tabId);
          if (!store) {
            store = new Map<string, number>();
            trFailedTextsRef.current.set(tabId, store);
          }
          for (const [text, u] of failedMap)
            store.set(text, u.ids.length);
          const knownLeft = trDoneTextsRef.current.get(tabId);
          for (const text of failedMap.keys()) knownLeft?.delete(text);
        }
        // Total teks gagal yang tersisa (run ini + ronde sebelumnya
        // yang belum berhasil) — penentu kejujuran toast akhir.
        const failedTotal = [
          ...(trFailedTextsRef.current.get(tabId)?.values() ?? []),
        ].reduce((n, c) => n + c, 0);
        if (isStale()) return;
        // FIX2: toast akhir tampil bila run selesai normal — TERMASUK
        // sesudah laporan watchdog 90 dtk (watchdog tidak lagi menekan
        // toast akhir). Ditekan hanya bila hard stop yang mengakhiri
        // run (toast jujurnya sudah tampil di sana). Ronde quiet
        // (recollect/follow-up) menutup dengan toast sukses/sebagian
        // sendiri bila ia berdiri sendiri — follow-up selalu (ia tidak
        // merangkai recollect), recollect bila ronde ini tidak
        // menerapkan apa pun (done === done0: halaman sudah lengkap
        // pada titik ini) — supaya toast progres sticky tidak
        // tertinggal selamanya di layar dan tidak ada toast sukses
        // berulang tiap ronde recollect yang menerapkan teks baru.
        // FIX3 (item 3): "Halaman diterjemahkan" HANYA bila
        // failedTotal === 0 — selama masih ada teks gagal (run ini
        // atau ronde sebelumnya), toastnya sebagian, bukan sukses.
        // RELOADFIX (3 Des 2026): failedTotal === 0 saja TIDAK CUKUP
        // — run dokumen baru yang uniq=0 (0 apply) tetap lolos
        // syarat itu dan mengklaim sukses palsu pasca-reload. Toast
        // sukses HANYA bila ada apply nyata: run ini menerapkan teks
        // (done > done0) ATAU dokumen ini sudah pernah diterapkan
        // sebelumnya (recollect ronde berikutnya pada dokumen yang
        // sama yang memang sudah lengkap). Bila tidak ada apply sama
        // sekali di dokumen ini, tampilkan toast jujur — collect ulang
        // dijadwalkan lewat recollect afterStream, bukan klaim sukses.
        const appliedThisDoc = trDocAppliedRef.current.get(tabId) ?? 0;
        // G2-FIX (4 Des 2026): hasRealApply RONDE INI SAJA — apply
        // yang terjadi selama run ini (done naik, atau
        // trDocAppliedRef naik sejak applied0). Nilai kumulatif
        // dokumen TIDAK BOLEH lagi menjadi bukti sukses sendirian:
        // ronde recollect uniq=0 (0 apply, 0 fetch) lolos lewat
        // ~5.876 apply dokumen lama dan menembak toast sukses palsu
        // (TRACE §2.2). `docApplied` di bawah adalah syarat TAMBAHAN
        // yang terpisah dan aman: dokumen INKARNASI INI sudah pernah
        // diterapkan — berlaku untuk ronde quiet recollect pada halaman
        // yang memang sudah lengkap, dan untuk collect ulang navigasi
        // SPA yang semua teksnya sudah dikenal (shim menerapkan ulang
        // dari __trByOriginal; ronde itu sendiri menerapkan 0 teks).
        // Nilainya TIDAK PERNAH basi lintas reload: direset saat klik
        // Muat ulang (reloadActive) dan saat collect dokumen baru
        // (requestPageTranslateCollect, isNewDoc); dan blok ini sudah
        // dijaga `if (isStale()) return;` di atas, jadi ronde
        // gelandangan dari dokumen lama tidak pernah sampai ke sini.
        const appliedThisRound = appliedThisDoc - applied0;
        const hasRealApply = done > done0 || appliedThisRound > 0;
        const docApplied = appliedThisDoc > 0;
        if (!hardStopShown && !opts?.quiet) {
          if (failedTotal > 0 && !opts?.followUp)
            showFinalTranslateToast(
              `Sebagian teks gagal diterjemahkan — ${failedTotal} teks dibiarkan aslinya`,
            );
          else if (!opts?.followUp)
            if (hasRealApply || docApplied)
              showFinalTranslateToast("Halaman diterjemahkan");
            else
              showFinalTranslateToast(
                "Terjemahan belum diterapkan — mencoba lagi…",
              );
        } else if (
          !hardStopShown &&
          opts?.quiet &&
          opts?.showProgress &&
          (opts?.followUp === true || done === done0)
        ) {
          if (failedTotal > 0)
            showFinalTranslateToast(
              `Sebagian teks gagal diterjemahkan — ${failedTotal} teks dibiarkan aslinya`,
            );
          else if (hasRealApply || docApplied)
            showFinalTranslateToast("Halaman diterjemahkan");
          else
            showFinalTranslateToast(
              "Terjemahan belum diterapkan — mencoba lagi…",
            );
        }
      } finally {
        window.clearInterval(heartbeatTimer);
        window.clearTimeout(watchdogTimer);
        window.clearTimeout(hardStopTimer);
        trRunnerActiveRef.current.delete(tabId);
        // FIX5 (b): sisa `extra` yang tidak terkuras run ini tidak
        // boleh terbawa — teksnya (bila masih antre) ikut collect
        // berikutnya dengan total baru.
        trQueueExtraRef.current.set(tabId, 0);
      }
    },
    [
      sendTranslateCommand,
      setTrPageEntry,
      showToast,
      showFinalTranslateToast,
      acquireTranslateToken,
    ],
  );
  // PANEL HASIL OCR (item 5, Des 2026): catat baris OCR (teks asli +
  // terjemahan bila ada) dari satu jalan OCR manual ke state panel,
  // lalu buka panel (sheet mode "ocr") bila belum ada sheet terbuka.
  // Run baru (requestId/tabId berbeda) mengganti isi; gambar
  // berikutnya dalam run yang sama menambah isi (dedupe per teks
  // asli). Bila sheet lain (search/translate) sedang terbuka, hasil
  // tetap dicatat tanpa merebut sheet — panel tidak dibuka paksa.
  // R2-ITEM3 (3b): opts.autoOpen=false (re-kick diam-diam: onLoad /
  // pijar-nav / pasca-restore) — isi dicatat tapi panel TIDAK dibuka:
  // panel tidak boleh muncul sendiri sesudah navigasi, walau isinya
  // segar. Hanya run manual (menu / Ctrl+Alt+G) yang membuka panel.
  // HARUS didefinisikan sebelum runOcrTranslate (dep array-nya memakai
  // callback ini — definisi di bawah = TDZ).
  const recordOcrPanelLines = useCallback(
    (
      tabId: string,
      requestId: number,
      newLines: OcrPanelLine[],
      opts?: { autoOpen?: boolean },
    ) => {
      if (newLines.length === 0) return;
      const cur = ocrRunRef.current;
      const sameRun =
        !!cur && cur.tabId === tabId && cur.requestId === requestId;
      if (!sameRun) {
        ocrRunRef.current = { tabId, requestId };
        setOcrLines(newLines);
      } else {
        setOcrLines((prev) => {
          const seen = new Set(prev.map((p) => p.original));
          const add = newLines.filter((l) => !seen.has(l.original));
          return add.length > 0 ? [...prev, ...add] : prev;
        });
      }
      if (opts?.autoOpen !== false && !gsheetRef.current) {
        setGsheet({ query: "Hasil OCR gambar", state: "open", mode: "ocr" });
      }
    },
    [],
  );
  // Salin SEMUA teks hasil OCR (teks asli, per baris) dari panel.
  // R2-ITEM3 (3c): toast sukses HANYA bila clipboard benar-benar
  // terisi (copyTextChecked); gagal = toast gagal yang jujur, bukan
  // toast sukses palsu. Durasi 3 dtk seperti toast "Disalin".
  const copyOcrResults = useCallback(async () => {
    const text = ocrLines.map((l) => l.original).join("\n");
    if (!text) return;
    const ok = await copyTextChecked(text);
    showToast(
      ok ? "Hasil OCR disalin" : "Gagal menyalin teks OCR — coba lagi",
      { durationMs: 3000 },
    );
  }, [ocrLines, copyTextChecked, showToast]);
  // R2-ITEM3 (3b): bersihkan panel OCR saat TAB PEMILIK RUN-nya
  // bernavigasi. Panel menampilkan hasil SATU run OCR milik SATU tab
  // (ocrRunRef): begitu tab itu pindah halaman, isinya basi — tutup
  // panel (bila mode "ocr") + buang isi + lupakan run-nya, supaya
  // re-kick diam-diam sesudah navigasi tidak menghidupkannya lagi
  // dengan isi basi/baru tanpa diminta. Navigasi tab LAIN tidak
  // menyentuh panel (isinya masih berlaku untuk tab pemiliknya; user
  // bisa kembali ke tab itu dan melihatnya). TIDAK dipanggil saat
  // pindah tab tanpa navigasi.
  // Dipanggil dari onLoad iframe (navigasi penuh — hanya bila dokumen
  // BERGANTI, lihat trOcrDocRef) + handler pijar-nav (navigasi SPA).
  const clearOcrPanelOnNav = useCallback((tabId: string) => {
    if (ocrRunRef.current?.tabId !== tabId) return;
    ocrRunRef.current = null;
    setOcrLines([]);
    if (gsheetRef.current?.mode === "ocr") setGsheet(null);
  }, []);
  // TERJEMAH OCR (§12b): shim mengirim hasil OCR per gambar (satu
  // pesan per gambar, lines = baris OCR + bbox dalam koordinat piksel
  // gambar). Parent menerjemahkan tiap baris lewat /api/translate
  // yang sudah ada (satu item per baris, jauh di bawah batas 500
  // karakter/item), lalu mengirim terjemahan per baris balik ke shim
  // (apply-ocr) untuk ditempel sebagai overlay per baris. Baris yang
  // gagal diterjemahkan (failed) TIDAK di-overlay (teks asli di
  // gambar dibiarkan). Gagal total = gambar dilewati diam-diam;
  // teks halaman tetap diterjemahkan seperti biasa.
  const runOcrTranslate = useCallback(
    async (
      tabId: string,
      frame: HTMLIFrameElement | null,
      requestId: number,
      imageId: string,
      lines: {
        text: string;
        conf: number;
        bbox: { x0: number; y0: number; x1: number; y1: number };
        imgW: number;
        imgH: number;
      }[],
    ) => {
      if (!frame) return;
      // R2-ITEM3 (3b): dibaca sinkron di awal — sesudah await pertama
      // trOcrPendingRef bisa sudah dibersihkan handler ocr-done, jadi
      // quiet harus ditangkap di sini (lihat trOcrQuietReqRef).
      const runQuiet =
        trOcrQuietReqRef.current.get(requestId) === true;
      // Diterima bila: collect-ocr manual yang masih ditunggu
      // (requestId cocok), tombol OCR manual menyala, atau terjemah
      // halaman menyala dan overlay OCR tidak sedang disupresi tombol OCR.
      const manualPending =
        trOcrPendingRef.current?.tabId === tabId &&
        trOcrPendingRef.current.requestId === requestId;
      const manualOn = trOcrRef.current[tabId]?.enabled === true;
      const pageOk =
        trPageRef.current[tabId]?.enabled === true &&
        trOcrRef.current[tabId]?.suppressed !== true;
      if (!manualPending && !manualOn && !pageOk) return;
      if (trOcrDoneRef.current.get(tabId)?.has(imageId)) return;
      // DESAIN §D5: antre di belakang teks — hasil OCR yang datang
      // saat run teks aktif DITAHAN (bukan dibuang, bukan di-fetch
      // langsung): request-nya ikut makan budget limiter yang sama dan
      // dulu ikut memicu 429 yang membunuh run teks. Dikuras sesudah
      // teks selesai (drainTrOcrQueue, maks 10 gambar pertama).
      if (trRunnerActiveRef.current.has(tabId)) {
        const q = trOcrQueueRef.current.get(tabId) ?? [];
        if (!q.some((e) => e.imageId === imageId)) {
          q.push({ tabId, frame, requestId, imageId, lines });
          trOcrQueueRef.current.set(tabId, q);
        }
        return;
      }
      const texts = lines
        .map((l) => l.text)
        .filter((t) => t && t.trim().length > 0 && t.length <= 500);
      if (texts.length === 0) return;
      const translatedByText = new Map<string, string>();
      const toFetch: string[] = [];
      for (const t of texts) {
        const cached = trCacheRef.current.get(t);
        if (cached !== undefined) translatedByText.set(t, cached);
        else if (!toFetch.includes(t)) toFetch.push(t);
      }
      if (toFetch.length > 0) {
        // DESAIN §D5: OCR lewat pacer yang sama + timeout 30 dtk +
        // 1 retry khusus 429 (jeda 5 dtk). OCR pelengkap: gagal =
        // gambar dilewati diam-diam (di bawah), tanpa retry berlebih.
        const ocrStale = () =>
          trPageRef.current[tabId]?.enabled !== true &&
          trOcrRef.current[tabId]?.enabled !== true;
        const gotToken = await acquireTranslateToken(ocrStale);
        if (!gotToken) return;
        let json: {
          status?: string;
          code?: string;
          translations?: {
            original?: unknown;
            translated?: unknown;
            failed?: unknown;
          }[];
        } | null = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          if (attempt > 0) {
            await new Promise((r) => window.setTimeout(r, 5000));
            if (ocrStale()) return;
            const ok = await acquireTranslateToken(ocrStale);
            if (!ok) return;
          }
          const ctrl = new AbortController();
          const timer = window.setTimeout(() => ctrl.abort(), 30000);
          try {
            const res = await fetch("/api/translate", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ texts: toFetch, target: "id" }),
              signal: ctrl.signal,
            });
            const attemptJson = (await res.json().catch(() => null)) as
              | {
                  status?: string;
                  code?: string;
                  translations?: {
                    original?: unknown;
                    translated?: unknown;
                    failed?: unknown;
                  }[];
                }
              | null;
            if (
              res.status === 429 ||
              attemptJson?.code === "rate_limited"
            ) {
              // 429: retry sekali (loop), bila ini percobaan terakhir
              // json tetap null -> gambar dilewati diam-diam.
              json = null;
              continue;
            }
            json = attemptJson;
            break;
          } catch {
            // Network/abort: tanpa retry (OCR pelengkap).
            json = null;
            break;
          } finally {
            window.clearTimeout(timer);
          }
        }
        if (
          json &&
          (json.status === "ok" || json.status === "partial") &&
          Array.isArray(json.translations)
        ) {
          for (const tr of json.translations) {
            if (
              tr &&
              typeof tr.original === "string" &&
              typeof tr.translated === "string" &&
              tr.failed !== true
            ) {
              translatedByText.set(tr.original, tr.translated);
              trCacheRef.current.set(tr.original, tr.translated);
            }
          }
        }
      }
      // Re-validasi sesudah fetch (mode bisa dimatikan saat fetch jalan):
      // kondisi yang sama seperti di atas — manual pending / manual on /
      // halaman on tanpa supresi.
      const stillManualPending =
        trOcrPendingRef.current?.tabId === tabId &&
        trOcrPendingRef.current.requestId === requestId;
      const stillManualOn = trOcrRef.current[tabId]?.enabled === true;
      const stillPageOk =
        trPageRef.current[tabId]?.enabled === true &&
        trOcrRef.current[tabId]?.suppressed !== true;
      if (!stillManualPending && !stillManualOn && !stillPageOk) return;
      const outLines = lines
        .filter((l) => translatedByText.has(l.text))
        .map((l) => ({
          text: l.text,
          translated: translatedByText.get(l.text) ?? l.text,
          bbox: l.bbox,
          imgW: l.imgW,
          imgH: l.imgH,
        }));
      // R2-ITEM3 (3a): terjemahan GAGAL TOTAL (mis. /api/translate 429
      // saat backend terdegradasi — sesi live 3 Des) tidak boleh lagi
      // membuat panel hilang sama sekali: OCR-nya sendiri berhasil,
      // jadi panel manual tetap dibuka dengan teks asli saja
      // (translated kosong), sesuai maksud komentar di bawah ("baris
      // yang gagal diterjemahkan tetap tampil dengan teks aslinya").
      // Tanpa overlay (tidak ada terjemahan untuk ditempel) dan tanpa
      // menandai gambar selesai (retry nanti tetap bisa memprosesnya).
      if (outLines.length === 0) {
        if (stillManualPending || stillManualOn) {
          recordOcrPanelLines(
            tabId,
            requestId,
            lines.map((l) => ({ original: l.text, translated: "" })),
            { autoOpen: !runQuiet },
          );
        }
        return;
      }
      let set = trOcrDoneRef.current.get(tabId);
      if (!set) {
        set = new Set<string>();
        trOcrDoneRef.current.set(tabId, set);
      }
      set.add(imageId);
      sendTranslateCommand(frame, {
        type: "pijar-translate",
        action: "apply-ocr",
        requestId,
        imageId,
        lines: outLines,
      });
      // PANEL HASIL OCR (item 5): jalan OCR MANUAL (toggle OCR, bukan
      // terjemah halaman) ikut dicatat ke panel — SEMUA baris OCR
      // gambar ini (teks asli + terjemahan bila ada; baris yang gagal
      // diterjemahkan tetap tampil dengan teks aslinya, supaya teks
      // hasil OCR bisa dibaca/disalin meski terjemahan gagal).
      // Panel dibuka recordOcrPanelLines bila belum ada sheet terbuka.
      if (stillManualPending || stillManualOn) {
        recordOcrPanelLines(
          tabId,
          requestId,
          lines.map((l) => ({
            original: l.text,
            translated: translatedByText.get(l.text) ?? "",
          })),
          // R2-ITEM3 (3b): re-kick diam-diam mencatat isi tanpa
          // membuka panel sendiri (lihat trOcrQuietReqRef).
          { autoOpen: !runQuiet },
        );
      }
      // FIX5 (c): jangan timpa toast akhir terjemah halaman yang baru
      // tampil (<6 dtk) — toast OCR per gambar dulu menimpa toast
      // sukses halaman sesaat sesudah run selesai, sehingga toast
      // sukses praktis tidak terlihat. Overlay OCR di gambar tetap
      // diterapkan; toast halaman yang sudah menyatakan selesai cukup.
      if (Date.now() - trFinalToastAtRef.current >= 6000)
        showToast("Teks pada gambar diterjemahkan");
    },
    [sendTranslateCommand, showToast, acquireTranslateToken, recordOcrPanelLines],
  );
  // Kuras antrean OCR sesudah run teks selesai (DESAIN §D5): maks 10
  // gambar pertama; sisanya dilewati diam-diam seperti kegagalan OCR
  // sekarang. Dipanggil dari .then() runner di handler collect.
  const drainTrOcrQueue = useCallback(
    (tabId: string) => {
      const q = trOcrQueueRef.current.get(tabId);
      if (!q || q.length === 0) return;
      trOcrQueueRef.current.delete(tabId);
      for (const it of q.slice(0, 10)) {
        void runOcrTranslate(
          it.tabId,
          it.frame,
          it.requestId,
          it.imageId,
          it.lines,
        );
      }
    },
    [runOcrTranslate],
  );
  // Jalankan callback "sesudah runner" tab itu (mis. keputusan
  // recollect untuk stream yang itemnya dikonsumsi runner lain yang
  // sedang jalan). Dipanggil dari .then() runner di handler collect.
  const runTrAfterRun = useCallback((tabId: string) => {
    const cbs = trAfterRunRef.current.get(tabId);
    if (!cbs || cbs.length === 0) return;
    trAfterRunRef.current.delete(tabId);
    for (const cb of cbs) {
      try {
        cb();
      } catch {
        // Callback pasca-run tidak boleh menggagalkan .then runner.
      }
    }
  }, []);
  // Toggle menu "Terjemah halaman" (per tab aktif). Aktif = collect;
  // nonaktif = restore (teks asli dikembalikan shim dari simpanannya).
  const togglePageTranslate = useCallback(() => {
    const tabId = activeIdRef.current;
    const frame = iframeRefs.current[tabId] ?? null;
    const cur = trPageRef.current[tabId];
    hideSelBubble();
    if (cur?.enabled) {
      trGenRef.current += 1; // batalkan runner batch yang sedang jalan
      trPendingRef.current = null;
      trStreamRef.current.delete(tabId);
      trQueueRef.current.delete(tabId);
      trOcrQueueRef.current.delete(tabId);
      trAfterRunRef.current.delete(tabId);
      trCollectDocRef.current.delete(tabId);
      trDoneTextsRef.current.delete(tabId);
      trFailedTextsRef.current.delete(tabId);
      trDocAppliedRef.current.delete(tabId);
      trOcrDoneRef.current.delete(tabId);
      if (trRecollectTimerRef.current !== undefined) {
        window.clearTimeout(trRecollectTimerRef.current);
        trRecollectTimerRef.current = undefined;
      }
      sendTranslateCommand(frame, {
        type: "pijar-translate",
        action: "restore",
        requestId: ++trRequestIdRef.current,
      });
      setTrPageEntry(tabId, { enabled: false, done: 0, total: 0 });
      // RELOADFIX-EXAM (3 Des 2026): cerminkan enabled:false secara
      // sinkron juga (pasangan pre-seed ON di bawah) supaya run yang
      // masih jalan mati segera lewat isStale, bukan menunggu flush
      // useEffect.
      trPageRef.current = {
        ...trPageRef.current,
        [tabId]: {
          ...(trPageRef.current[tabId] ?? {
            enabled: false,
            done: 0,
            total: 0,
          }),
          enabled: false,
          done: 0,
          total: 0,
        },
      };
      showToast("Terjemahan dimatikan — teks asli dikembalikan");
      // OCR manual tetap menyala: restore ikut menghapus overlay OCR —
      // jalankan lagi OCR saja (diam-diam) supaya overlay kembali
      // tanpa teks halaman.
      if (trOcrRef.current[tabId]?.enabled === true) {
        requestOcrCollect(tabId, frame, { quiet: true });
      }
      // Supresi OCR direset: aktivasi terjemah halaman berikutnya
      // mengikutkan OCR lagi seperti semula.
      setTrOcrEntry(tabId, { suppressed: false });
      return;
    }
    setTrOcrEntry(tabId, { suppressed: false });
    setTrPageEntry(tabId, { enabled: true, done: 0, total: 0 });
    // RELOADFIX-EXAM (3 Des 2026, video user 21:06 WIB): cerminkan
    // enabled:true ke trPageRef secara SINKRON. setTrPageEntry lewat
    // React state + useEffect — bila shim menjawab collect dalam
    // <1 frame (halaman kecil seperti ujian: 28 item, jawab <1 mdtk),
    // run pertama membaca enabled=false dari trPageRef dan mati
    // stillborn (isStale), sehingga fitur bergantung pada recollect
    // 2 dtk — dan bila recollect itu gagal, timeout 10 dtk mematikan
    // mode ("shim tidak menjawab"). Pre-seed ini idempotent: useEffect
    // menimpa dengan nilai state yang sama saat render berikut.
    trPageRef.current = {
      ...trPageRef.current,
      [tabId]: {
        ...(trPageRef.current[tabId] ?? {
          enabled: false,
          done: 0,
          total: 0,
        }),
        enabled: true,
        done: 0,
        total: 0,
      },
    };
    // FIX2: sticky selama menunggu collect — toast 1,8 dtk lama bisa
    // habis sebelum walk collect halaman besar kembali, menyisakan
    // layar diam; toast progres (sticky juga) menggantikannya begitu
    // apply pertama tiba, atau toast gagal bila collect timeout.
    showToast("Menerjemahkan halaman…", { sticky: true });
    requestPageTranslateCollect(tabId, frame);
  }, [
    hideSelBubble,
    requestOcrCollect,
    requestPageTranslateCollect,
    sendTranslateCommand,
    setTrOcrEntry,
    setTrPageEntry,
    showToast,
  ]);

  // Toggle menu "Terjemah gambar (OCR)" (per tab aktif). Menyala =
  // overlay OCR tampil — entah dari tombol ini (OCR saja) atau dari
  // "Terjemah halaman" yang menyala. Mati = hapus overlay OCR SAJA
  // (action "clear-ocr"); teks halaman TIDAK di-restore.
  const toggleOcrTranslate = useCallback(() => {
    const tabId = activeIdRef.current;
    const frame = iframeRefs.current[tabId] ?? null;
    const entry = trOcrRef.current[tabId];
    const pageOn = trPageRef.current[tabId]?.enabled === true;
    const effectiveOn =
      entry?.suppressed !== true && (entry?.enabled === true || pageOn);
    hideSelBubble();
    if (effectiveOn) {
      trOcrPendingRef.current = null;
      trOcrDoneRef.current.delete(tabId);
      // PANEL HASIL OCR: matikan = tutup panel + buang isinya.
      if (gsheetRef.current?.mode === "ocr") setGsheet(null);
      ocrRunRef.current = null;
      setOcrLines([]);
      setTrOcrEntry(tabId, { enabled: false, suppressed: true });
      sendTranslateCommand(frame, {
        type: "pijar-translate",
        action: "clear-ocr",
        requestId: ++trRequestIdRef.current,
      });
      showToast("Terjemahan gambar dimatikan");
      return;
    }
    // PANEL HASIL OCR: run baru = isi lama dibuang (diganti hasil run ini).
    ocrRunRef.current = null;
    setOcrLines([]);
    setTrOcrEntry(tabId, { enabled: true, suppressed: false });
    showToast("Menerjemahkan gambar…");
    requestOcrCollect(tabId, frame);
  }, [
    hideSelBubble,
    requestOcrCollect,
    sendTranslateCommand,
    setTrOcrEntry,
    showToast,
  ]);

  // GOOGLE SELECTION-SEARCH — lifecycle effects.
  useEffect(() => {
    gsheetRef.current = gsheet;
  }, [gsheet]);
  // Pindah tab: seleksi milik tab lama — sembunyikan gelembung. Sheet
  // tetap terbuka (kueri masih berlaku) sampai user menutupnya.
  useEffect(() => {
    hideSelBubble();
  }, [activeId, hideSelBubble]);
  // Ketuk di luar gelembung (area parent) membatalkannya. Ketukan di
  // dalam iframe tidak sampai ke sini — shim yang melaporkan seleksi
  // batal lewat pesan text kosong.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && t.closest("[data-gsel]")) return;
      hideSelBubble();
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [hideSelBubble]);
  // Fallback poll: baca seleksi iframe aktif langsung (same-origin).
  // Hanya MENGATUR bubble, tidak pernah menghapus — penghapusan adalah
  // wewenang pesan shim (text kosong) supaya tidak berkedip saat
  // seleksi sedang diubah.
  useEffect(() => {
    const t = window.setInterval(() => {
      if (gsheetRef.current) return;
      // TERJEMAH HALAMAN aktif di tab ini: gelembung seleksi
      // disembunyikan (teks halaman sedang diganti shim).
      if (trPageRef.current[activeIdRef.current]?.enabled) return;
      const frame = iframeRefs.current[activeIdRef.current];
      if (!frame) return;
      try {
        const sel = frame.contentWindow?.getSelection?.();
        if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
        const text = sel.toString().replace(/\s+/g, " ").trim();
        if (!text) return;
        const r = sel.getRangeAt(0).getBoundingClientRect();
        placeSelBubble(
          text,
          {
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
            width: r.width,
            height: r.height,
          },
          frame,
        );
      } catch {
        // Cross-origin / sedang unload — diam.
      }
    }, 300);
    return () => window.clearInterval(t);
  }, [placeSelBubble]);
  // Koreksi posisi gelembung TERUKUR (item 1, Des 2026): setelah
  // gelembung ter-render, ukur lebar sebenarnya dan simpan setengahnya
  // (dipakai placeSelBubble untuk penempatan berikutnya — tanpa ini,
  // poll 300 ms menempatkan ulang dengan HALF_W perkiraan lalu effect
  // ini mengoreksi lagi tiap tick = churn render). Bila kotak keluar
  // viewport (kiri < 8 atau kanan > vw-8), geser x secukupnya, sekali
  // saja: setelah koreksi, pengukuran berikutnya sudah pas sehingga
  // tidak ada loop render. PENTING: guard HARUS membandingkan nilai
  // x yang SUDAH dibulatkan (yang benar-benar disimpan) — membandingkan
  // nx mentah (pecahan) vs x bulat membuat setState jalan terus dengan
  // nilai yang sama (objek baru tiap kali) = loop tak berujung ->
  // React error #185. Terbukti di mobile 360 px (Des 2026): rect kanan
  // meluber 0,2 px -> nx=198,79 != 199 -> setSelBubble({x:199}) berulang
  // sampai root unmount. Jangan kembalikan guard ke nx mentah.
  useLayoutEffect(() => {
    if (!selBubble) return;
    const el = bubbleElRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const w = el.offsetWidth;
    if (w > 0) bubbleHalfWRef.current = Math.round(w / 2);
    const vw = window.innerWidth;
    let nx = selBubble.x;
    if (r.left < 8) nx = selBubble.x + (8 - r.left);
    else if (r.right > vw - 8) nx = selBubble.x - (r.right - (vw - 8));
    const roundedNx = Math.round(nx);
    if (roundedNx !== selBubble.x) {
      const next = { ...selBubble, x: roundedNx };
      selBubbleRef.current = next;
      setSelBubble(next);
    }
  }, [selBubble]);
  // Sheet hasil: ambil daftar dari /api/gsearch saat sheet terbuka
  // (state "open"). Peek -> open lagi tidak mem-fetch ulang (cap
  // gsearchFetchedRef); "Coba lagi" menaikkan gsheetKey -> fetch ulang.
  // SENGAJA tanpa cleanup abort: peek (open -> peek) tidak boleh
  // membatalkan fetch yang sedang berjalan — bila dibatalkan, buka
  // lagi tidak mem-fetch ulang (cap stamp masih cocok) dan sheet
  // mentok di loading. Hasil fetch basi (query sudah diganti) dibuang
  // lewat guard gsearchLatestRef di bawah; fetch yang ditinggal
  // (sheet ditutup) selesai diam-diam tanpa mengubah apa pun.
  useEffect(() => {
    if (!gsheet || gsheet.state !== "open" || gsheet.mode !== "search")
      return;
    const stamp = `${gsheet.query}\0${gsheetKey}`;
    if (gsearchFetchedRef.current === stamp) return;
    gsearchFetchedRef.current = stamp;
    gsearchLatestRef.current = stamp;
    const ctrl = new AbortController();
    setGsearch({ status: "loading", results: [], source: "" });
    fetch(`/api/gsearch?q=${encodeURIComponent(gsheet.query)}&hl=id`, {
      signal: ctrl.signal,
    })
      .then(async (res) => {
        if (gsearchLatestRef.current !== stamp) return;
        const json = (await res.json().catch(() => null)) as {
          status?: string;
          results?: GSearchResult[];
          source?: string;
          message?: string;
        } | null;
        if (!json || typeof json !== "object") throw new Error("bad json");
        const status = json.status;
        setGsearch({
          status:
            status === "ok" ||
            status === "empty" ||
            status === "blocked" ||
            status === "error"
              ? status
              : "error",
          results: Array.isArray(json.results) ? json.results : [],
          source: typeof json.source === "string" ? json.source : "bing",
          message: typeof json.message === "string" ? json.message : undefined,
        });
      })
      .catch(() => {
        if (gsearchLatestRef.current !== stamp) return;
        if (ctrl.signal.aborted) return;
        setGsearch({
          status: "error",
          results: [],
          source: "bing",
          message: "Pencarian gagal dimuat. Coba lagi.",
        });
      });
  }, [gsheet, gsheetKey]);
  // TERJEMAH SELEKSI: POST /api/translate saat sheet mode "translate"
  // terbuka (state "open"). Pola stamp sama seperti gsearch di atas:
  // peek -> open tidak mem-fetch ulang; "Coba lagi" menaikkan
  // gsheetKey -> fetch ulang; hasil basi dibuang via tselLatestRef.
  // SENGAJA tanpa cleanup abort (alasan sama seperti gsearch).
  useEffect(() => {
    if (!gsheet || gsheet.state !== "open" || gsheet.mode !== "translate")
      return;
    const stamp = `${gsheet.query}\0${gsheetKey}`;
    if (tselFetchedRef.current === stamp) return;
    tselFetchedRef.current = stamp;
    tselLatestRef.current = stamp;
    const ctrl = new AbortController();
    setTsel({
      status: "loading",
      original: gsheet.query,
      translated: "",
      source: "",
    });
    // DESAIN §D4a (#16): seleksi ikut antre di pacer terjemah yang
    // sama — tanpa ini seleksi + OCR bisa menghabiskan bucket bersama
    // dan memicu 429 yang sama dari arah lain.
    void (async () => {
      await acquireTranslateToken();
      if (tselLatestRef.current !== stamp || ctrl.signal.aborted) return;
      try {
        const res = await fetch("/api/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // fastFirst (temuan 4, Des 2026): seleksi juga dict-first.
          // Alasan terukur di live: gtx 429 terus-menerus dari egress
          // Vercel + kuota anonim MyMemory habis tiap hari, sehingga
          // rantai default membayar 2 percobaan gagal (~2,1 dtk) sebelum
          // dict berhasil, dan footer sempat berlabel "MyMemory" saat
          // kuota MyMemory masih ada; dict-first ~0,9 dtk dan footer
          // stabil "Google Translate" selama dict sehat. Rantai fallback
          // tetap utuh (dict -> gtx -> MyMemory), hanya urutannya.
          body: JSON.stringify({
            texts: [gsheet.query],
            target: "id",
            fastFirst: true,
          }),
          signal: ctrl.signal,
        });
        if (tselLatestRef.current !== stamp) return;
        const json = (await res.json().catch(() => null)) as {
          status?: string;
          translations?: {
            original?: unknown;
            translated?: unknown;
            failed?: unknown;
            skipped?: unknown;
          }[];
          source?: string;
          message?: string;
        } | null;
        const first =
          json && Array.isArray(json.translations)
            ? json.translations[0]
            : null;
        const translated =
          first && typeof first.translated === "string"
            ? first.translated
            : "";
        if (!json || typeof json !== "object" || !translated)
          throw new Error("bad translate");
        setTsel({
          status:
            json.status === "ok" || json.status === "partial"
              ? "ok"
              : "error",
          original: gsheet.query,
          translated,
          source: typeof json.source === "string" ? json.source : "",
          message:
            typeof json.message === "string" ? json.message : undefined,
          skipped: first ? first.skipped === true : false,
        });
      } catch {
        if (tselLatestRef.current !== stamp) return;
        if (ctrl.signal.aborted) return;
        setTsel({
          status: "error",
          original: gsheet.query,
          translated: "",
          source: "",
          message: "Terjemahan gagal dimuat. Coba lagi.",
        });
      }
    })();
  }, [gsheet, gsheetKey, acquireTranslateToken]);

  // Model scale mode desktop — sama seperti "Situs desktop" Chrome di HP:
  // iframe di-layout selebar 1280px dan setinggi AREA TERLIHAT / scale, lalu
  // diperkecil dengan transform agar pas satu lebar layar. Dokumen di dalam
  // iframe yang lebih tinggi dari viewport layout-nya scroll SECARA INTERNAL
  // (seperti Chrome asli) — jadi elemen position:fixed/sticky tetap menempel
  // di area terlihat, bukan ikut tergulung bersama halaman. Tidak ada lagi
  // pengukuran tinggi konten (v1 mengukur scrollHeight + MutationObserver +
  // polling — rapuh dan merusak fixed UI).
  // Lebar layout: minimal 1280px; saat Chrome UI di-hide DAN viewport lebih
  // lebar dari 1280, layout mengikuti lebar viewport supaya iframe mengisi
  // layar penuh (kontrak hide-chrome di layar desktop: 1920x1080).
  const desktopLayoutWidth =
    desktopMode && chromeHidden
      ? Math.max(DESKTOP_WIDTH, viewportWidth)
      : DESKTOP_WIDTH;
  const desktopScale =
    desktopMode && viewportWidth > 0
      ? Math.min(1, viewportWidth / desktopLayoutWidth)
      : 1;
  // Tinggi layout iframe saat mode desktop (px, tak ter-scale): area terlihat
  // dibagi scale — mis. 751px / 0,28125 = 2670px di HP 360px. Di layar
  // >=1280px scale = 1 sehingga sama dengan tinggi area terlihat.
  const desktopLayoutHeight =
    desktopMode && viewportHeight > 0
      ? Math.max(1, Math.round(viewportHeight / desktopScale))
      : undefined;

  /** INSTANT-PAINT: true begitu React selesai mengukur area konten
   *  (useLayoutEffect di atas). Sebelum itu (SSR / pra-hidrasi), JANGAN
   *  emit inline width/height/transform yang salah (dulu: stage 1280px +
   *  tanpa scale di HP 360px) — biarkan CSS memakai variabel --ip-* dari
   *  skrip pra-paint di layout, yang sudah benar sejak paint pertama. */
  const measured = viewportWidth > 0 && viewportHeight > 0;

  // Ukur area konten untuk faktor scale + tinggi layout (termasuk rotasi/resize).
  // Resize-poll fix (PERF-BASELINE.md R2/R3/R5/R7 + lubang resize-poll):
  // ini HARUS useLayoutEffect, bukan useEffect. Dengan useEffect,
  // desktopLayoutHeight masih `undefined` pada paint pertama (viewportHeight
  // 0 sampai ResizeObserver pertama jalan) sehingga tinggi iframe paint
  // pertama datang dari rantai CSS height:100% — di viewport kecil (mis.
  // HP 360px) itu berarti innerHeight 751px, baru melonjak ke 2670px
  // (area/scale) setelah pengukuran. Situs yang mem-poll ukuran viewport
  // tiap detik (asesmen ketat v2: baseline saat Mulai, strike bila berubah
  // >25% DAN >80px 2 tick berturut-turut) bisa menangkap baseline di
  // tengah transisi itu. useLayoutEffect mengukur + setState SEBELUM paint
  // pertama, jadi paint pertama sudah memakai tinggi layout yang benar dan
  // innerHeight di dalam iframe deterministik sejak awal — tidak ada lagi
  // jendela pra-settle yang bisa dijadikan baseline. (SSR: useLayoutEffect
  // tidak jalan di server — hanya warning di dev; di production render
  // pertama klien sudah terukur sebelum paint, dan state awal 0 tetap sama
  // dengan SSR sehingga tidak ada hydration mismatch.)
  // ResizeObserver tetap dipasang untuk rotasi/resize sesudahnya.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      const vw = el.clientWidth;
      const vh = el.clientHeight;
      setViewportWidth(vw);
      setViewportHeight(vh);
      // Sinkronkan --ip-scale dengan lebar viewport saat ini, memakai
      // derivasi yang sama persis dengan skrip pra-paint di layout.tsx
      // (sc = dm ? Math.min(1, vw/1280) : 1; dm lewat desktopModeRef
      // supaya nilainya live, bukan closure awal effect ini) dan dengan
      // desktopScale di atas — keduanya identik secara numerik untuk
      // semua vw (layoutWidth = max(1280, vw) saat chromeHidden pun
      // menghasilkan min(1, vw/1280) yang sama). Tanpa ini --ip-scale
      // macet di nilai saat load (mis. 0.28125 dari 360px): saat resize
      // ke >=1280px, inline transform dihapus (scale == 1) lalu fallback
      // CSS scale(var(--ip-scale)) mengambil alih dengan nilai basi
      // sehingga frame tetap ter-render selebar viewport lama.
      const sc =
        desktopModeRef.current && vw > 0
          ? Math.min(1, vw / DESKTOP_WIDTH)
          : 1;
      document.documentElement.style.setProperty("--ip-scale", String(sc));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the address pill in sync with the active tab (unless the user is typing).
  // FIX-ADDRBAR-229 (temuan sekunder repro): pindah tab SELALU sinkron
  // (draft milik tab lama tidak berlaku di tab baru); di tab yang sama,
  // draft yang sedang diketik user (addrDraftUserEditedRef) tidak boleh
  // tertimpa redirect background — pill baru ditulis setelah draft
  // di-submit / di-blur / tab berpindah.
  useEffect(() => {
    if (activeTab.id !== addrSyncTabIdRef.current) {
      addrSyncTabIdRef.current = activeTab.id;
      addrDraftUserEditedRef.current = false;
      if (!addrFocused.current) {
        setAddrDraft(displayAddress(activeTab));
      }
      return;
    }
    if (!addrFocused.current && !addrDraftUserEditedRef.current) {
      setAddrDraft(displayAddress(activeTab));
    }
  }, [activeTab]);

  // G-04 (desain ulang): Back/Forward browser menyusuri entri joint yang
  // sudah ditandai markOuterStep. Restorasi joint SUDAH menaruh iframe di
  // halaman yang benar — handler TIDAK PERNAH me-traverse iframe
  // (traverse delta di desain lama overshoot: popstate menyala SETELAH
  // joint memindahkan iframe). Handler hanya mengadopsi index mirror +
  // pindah tab bila entri milik tab lain. Poll 300 ms menyinkronkan pill
  // dari lokasi live; markOuterStep mengadopsi via stateIdx (tanpa push
  // baru). Entri tanpa marker (state null — sebelum entri basis, atau
  // entri load awal) berarti pengguna mundur keluar dari aplikasi —
  // biarkan browser pergi, seperti browser biasa.
  useEffect(() => {
    function onPopState(e: PopStateEvent) {
      const st = e.state as { __pijarOuter?: unknown; idx?: unknown } | null;
      if (!st || st.__pijarOuter !== true || typeof st.idx !== "number") return;
      const hist = outerHistRef.current;
      const targetIdx = st.idx;
      if (targetIdx < 0 || targetIdx >= hist.entries.length) return;
      const target = hist.entries[targetIdx];
      if (!target) return;
      hist.index = targetIdx;
      if (target.tabId !== activeIdRef.current) {
        // Entri milik tab lain: tampilkan tab itu. Iframe-nya sudah
        // dipulihkan joint ke halaman entri tersebut.
        if (!tabsRef.current.some((t) => t.id === target.tabId)) return;
        setActiveId(target.tabId);
      }
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // The bridge shim inside the iframe postMessages its path on every
  // History API navigation; match the message to its tab via event.source.
  // Pijar pages report a virtual Pijar path; generic pages report /web/<host>/...
  // P1-5: pesan dari dokumen LAMA yang belum mati (tiba sesaat setelah
  // navigasi address bar) diabaikan bila path-nya tidak cocok dengan yang
  // diminta user — dokumen lama berarti navigasi belum commit sama sekali,
  // bukan pesan basi (guard ada di applyReported, FIX-NAV-GUARD-WORKER.md).
  // P2-1: hanya terima pesan dari origin aplikasi sendiri — halaman dalam
  // iframe adalah same-origin, jadi pesan lintas origin tidak pernah sah.
  // G-09: same-origin saja TIDAK CUKUP — SEMUA halaman relay (situs
  // arbitrer lewat /web/, skrip pihak ketiga di dalamnya) adalah
  // same-origin dan bisa postMessage ke parent. Karena itu, selain origin
  // + event.source yang dicocokkan ke iframe yang dikenal, laporan
  // `pijar-nav` hanya dipercaya bila cocok dengan lokasi LIVE iframe
  // pengirim (dibaca langsung parent via readLiveTarget), dan
  // `pijar-open-tab` hanya diterima bila pengirim sedang menampilkan
  // halaman relay. Pesan dari origin lain ditolak tanpa kecuali.
  // Kontrak `pijar-open-tab` (shim hash c289ed1cfa35): shim mengirim
  // {type:"pijar-open-tab", path:"/pijar-api/exam/..." | "/web/<host>/..."}
  // saat sebuah link harus dibuka sebagai TAB BARU di dalam web (mis.
  // tombol "Mulai Asesmen" yang membuka exam.pijarsekolah.id/cbt/<uuid>).
  // Parent membuka tab baru itu, menjadikannya aktif, dan WAJIB membalas
  // {type:"pijar-open-tab-ack", path:<path yang sama persis>} ke iframe
  // pengirim — shim menunggu ack ~300 ms; tanpa ack, shim fallback ke
  // location.assign same-frame sehingga terjadi double-navigate (tab baru
  // terbuka DAN tab lama ikut pindah ke path yang sama).
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.origin !== window.location.origin) return;
      const data = e.data as { type?: unknown; path?: unknown } | null;
      if (!data || typeof data.type !== "string") return;
      // Cari iframe pengirim (untuk pijar-nav maupun pijar-open-tab).
      let senderId: string | null = null;
      let senderFrame: HTMLIFrameElement | null = null;
      for (const [id, frame] of Object.entries(iframeRefs.current)) {
        if (frame && frame.contentWindow === e.source) {
          senderId = id;
          senderFrame = frame;
          break;
        }
      }
      if (!senderId || !senderFrame) return;
      /* SHORTCUT-MAP: awal — jembatan shortcut dari shim (fokus di dalam
         iframe). Pengirim sudah dipastikan iframe yang dikenal (cek di
         atas) + origin aplikasi sendiri; combo yang tidak dikenal
         ditolak runShortcut (return false). Aksi menargetkan tab aktif,
         sama seperti shortcut parent. */
      if (data.type === "pijar-shortcut") {
        const combo = (data as { combo?: unknown }).combo;
        if (typeof combo === "string") runShortcutRef.current(combo);
        return;
      }
      /* SHORTCUT-MAP: akhir */
      /* R3-OCR-NAV: dokumen pengirim mulai unload (navigasi penuh /
         reload) — panel OCR milik dokumen itu langsung basi: tutup
         SEKARANG, jangan tunggu load dokumen baru selesai. No-op bila
         tab ini bukan pemilik run OCR (lihat clearOcrPanelOnNav).
         Pengirim sudah dipastikan iframe yang dikenal + origin sendiri
         (cek di atas); tidak ada path yang perlu divalidasi — pesannya
         memang tentang dokumen pengirim yang sedang unload. */
      if (data.type === "pijar-nav-start") {
        clearOcrPanelOnNav(senderId);
        return;
      }
      if (data.type === "pijar-translate-collect") {
        // TERJEMAH HALAMAN: shim mengembalikan text node yang
        // dikumpulkannya. Hanya dari TAB AKTIF.
        if (senderId !== activeIdRef.current) return;
        const d = data as {
          requestId?: unknown;
          items?: unknown;
          total?: unknown;
          done?: unknown;
          more?: unknown;
        };
        const items = (
          Array.isArray(d.items) ? d.items : []
        )
          .filter(
            (it): it is { id: string; text: string } =>
              !!it &&
              typeof it === "object" &&
              (typeof (it as { id?: unknown }).id === "string" ||
                typeof (it as { id?: unknown }).id === "number") &&
              typeof (it as { text?: unknown }).text === "string" &&
              ((it as { text: string }).text.trim().length > 0),
          )
          .map((it) => ({ id: String(it.id), text: it.text }));
        const total =
          typeof d.total === "number" && d.total >= 0 ? d.total : items.length;
        const done =
          typeof d.done === "number" && d.done >= 0 ? d.done : 0;
        // Collect susulan (more:true) dari observer shim: node baru
        // yang teksnya belum dikenal. Diterima bila tab masih dalam
        // mode terjemah dan TIDAK ada collect yang sedang ditunggu
        // (supaya tidak balapan dengan collect penuh).
        if (d.more === true) {
          if (trPendingRef.current?.tabId === senderId) return;
          if (!trPageRef.current[senderId]?.enabled) return;
          if (items.length === 0) return;
          // PERF-SATSET: buang teks yang sudah dikenal tab ini atau
          // sedang di-fetch runner utama — tanpa ini observer
          // me-fetch ulang batch yang masih dalam perjalanan
          // (baseline g-many: 331 item di-fetch untuk 151 node).
          // Teks in-flight tetap sampai ke node barunya lewat
          // reapply shim (__trByOriginal) sesudah apply utama.
          const knownMore = trDoneTextsRef.current.get(senderId);
          const freshMore = items.filter(
            (it) =>
              !knownMore?.has(it.text) &&
              !trInflightTextsRef.current.has(it.text),
          );
          if (freshMore.length === 0) return;
          setTrPageEntry(senderId, { total });
          // DESAIN §D7/§13: follow-up MELOMPAT antrean — bila runner
          // aktif, masuk ke DEPAN antrean yang sama (di belakang batch
          // yang sedang berjalan); bila tidak ada runner, jalan sebagai
          // runner followUp sendiri (diam, tanpa restore).
          if (trRunnerActiveRef.current.has(senderId)) {
            const q = trQueueRef.current.get(senderId) ?? [];
            trQueueRef.current.set(senderId, [...freshMore, ...q]);
            // FIX5 (b): teks-teks ini baru bagi runner yang sedang
            // jalan (total collect-nya sudah lewat) — catat supaya
            // total run ikut tumbuh saat antrean dikuras. TAPI hanya
            // yang benar-benar belum antre: teks chunk stream yang
            // masih antre (belum diterapkan, belum dikenal, belum
            // in-flight) SUDAH termasuk total run — bila ikut dihitung,
            // total menggelembung palsu (staging: 7214 -> 13008
            // padahal halaman ~8013 node) dan persen jadi merendah.
            const queuedTexts = new Set<string>();
            for (const qi of q) queuedTexts.add(qi.text);
            const extraFresh = freshMore.filter(
              (it) => !queuedTexts.has(it.text),
            );
            const extra = trQueueExtraRef.current.get(senderId) ?? 0;
            trQueueExtraRef.current.set(
              senderId,
              extra + extraFresh.length,
            );
            return;
          }
          const done0 = trPageRef.current[senderId]?.done ?? 0;
          void runPageTranslate(
            senderId,
            typeof d.requestId === "number" ? d.requestId : 0,
            freshMore,
            total,
            done0,
            { quiet: true, followUp: true, showProgress: true },
          ).then(() => {
            drainTrOcrQueue(senderId);
            runTrAfterRun(senderId);
          });
          return;
        }
        // Balasan collect biasa — STREAMING (DESAIN §D7/§13): jangan
        // tunggu done >= total. Chunk pertama langsung menjalankan
        // runner (batch viewport); chunk berikut masuk antrean yang
        // sama; penanda stream (trStreamRef) menggantikan akumulasi
        // trAccumRef yang lama.
        let stream = trStreamRef.current.get(senderId);
        // RELOADFIX (3 Des 2026, Jalur A): stream lama milik dokumen
        // yang sudah mati (runner lama belum selesai unwinding) TIDAK
        // BOLEH menelan chunk pertama collect yang sedang ditunggu —
        // bila requestId cocok dengan trPendingRef, buang stream lama
        // dan terima chunk ini sebagai stream baru. Balasan yang
        // requestId-nya tidak cocok dengan pending tetap dibuang
        // (basi) seperti semula.
        if (
          stream &&
          stream.requestId !== d.requestId &&
          trPendingRef.current?.tabId === senderId &&
          trPendingRef.current?.requestId === d.requestId
        ) {
          trStreamRef.current.delete(senderId);
          stream = undefined;
        }
        if (!stream) {
          // Chunk pertama: hanya bila cocok dengan collect yang sedang
          // ditunggu (requestId) — balasan basi / dokumen lama dibuang.
          const pending = trPendingRef.current;
          if (
            !pending ||
            pending.tabId !== senderId ||
            pending.requestId !== d.requestId
          )
            return;
          // Disarm timeout 4 dtk: shim SUDAH menjawab.
          trPendingRef.current = null;
          stream = {
            requestId: d.requestId as number,
            total,
            received: done,
            open: done < total,
            recollect: pending.recollect,
            zeroStreak: pending.zeroStreak,
            retriedEmpty: pending.retriedEmpty,
            freshSeen: 0,
            applied0: trDocAppliedRef.current.get(senderId) ?? 0,
          };
          trStreamRef.current.set(senderId, stream);
          if (items.length === 0) {
            // Collect kosong — logika lama dipertahankan: total > 0
            // tapi 0 item = aneh, anggap selesai; total 0 = re-scan
            // sekali sesudah 1,5 dtk baru toast bila tetap 0 teks.
            trStreamRef.current.delete(senderId);
            if (total > 0) {
              setTrPageEntry(senderId, { enabled: true, done, total });
              // FIX3 (item 3): collect kosong bukan bukti halaman
              // selesai bila masih ada teks gagal dari ronde
              // sebelumnya — toastnya sebagian, bukan sukses.
              const failedLeft = [
                ...(trFailedTextsRef.current.get(senderId)?.values() ?? []),
              ].reduce((n, c) => n + c, 0);
              if (failedLeft > 0)
                showFinalTranslateToast(
                  `Sebagian teks gagal diterjemahkan — ${failedLeft} teks dibiarkan aslinya`,
                );
              else if (
                (trDocAppliedRef.current.get(senderId) ?? 0) > 0
              )
                // Recollect dokumen yang sama yang memang sudah
                // lengkap: suksesnya jujur (sudah diterapkan).
                showFinalTranslateToast("Halaman diterjemahkan");
              else
                // RELOADFIX (3 Des 2026): collect kosong di dokumen
                // yang BELUM pernah diterapkan bukan bukti selesai —
                // jangan klaim sukses tanpa satu apply pun.
                showFinalTranslateToast(
                  "Belum ada teks yang diterjemahkan di halaman ini",
                );
            } else if (!pending.retriedEmpty) {
              window.setTimeout(() => {
                if (!trPageRef.current[senderId]?.enabled) return;
                if (trPendingRef.current?.tabId === senderId) return;
                requestPageTranslateCollect(senderId, senderFrame, {
                  retriedEmpty: true,
                });
              }, 1500);
            } else {
              setTrPageEntry(senderId, { enabled: false, done: 0, total: 0 });
              // FIX5 (c): toast akhir — 6 dtk + tercatat.
              showFinalTranslateToast(
                "Tidak ada teks yang terdeteksi di halaman ini",
              );
            }
            return;
          }
          const knownFirst = trDoneTextsRef.current.get(senderId);
          stream.freshSeen += items.filter(
            (it) => !knownFirst?.has(it.text),
          ).length;
          setTrPageEntry(senderId, { enabled: true, total });
          // done0 = jumlah id yang SUDAH diterapkan tab ini (bukan
          // d.done — dulu d.done (= total) dipakai di sini sehingga
          // persen mulai dari 100% lalu melampaui total).
          // RELOADFIX (3 Des 2026): done0 collect dokumen baru = 0
          // secara sinkron — JANGAN baca trPageRef yang belum ter-flush
          // dari reset onLoad (racun done0=7881 pasca-reload: progres
          // mulai dari 100% padahal dokumen baru belum diterjemahkan).
          const done0 = pending.newDoc
            ? 0
            : (trPageRef.current[senderId]?.done ?? 0);
          // Keputusan recollect sesudah runner selesai: collect ulang
          // hanya menerjemahkan teks BARU; berhenti sesudah 2 collect
          // berturut-turut tanpa teks baru (zeroStreak).
          const streamRequestId = stream.requestId;
          const afterStream = () => {
            const st = trStreamRef.current.get(senderId);
            // Stream sudah diganti (collect baru) / dihapus (toggle
            // OFF): pemilik baru yang menjadwalkan.
            if (!st || st.requestId !== streamRequestId) return;
            trStreamRef.current.delete(senderId);
            if (st.recollect) {
              // RELOADFIX-SPIN (3 Des 2026): berhenti juga bila siklus
              // ini tidak menerapkan apa pun — teks "baru" yang tidak
              // pernah bisa di-apply (mis. metadata COinS di atribut
              // title Wikipedia: freshSeen=1 selamanya, done tidak
              // pernah naik) membuat recollect berputar tanpa henti
              // dan toast akhir di-re-arm tiap ~2 dtk. Patokan =
              // trDocAppliedRef (hanya naik lewat applyUniq parent;
              // tidak disentuh shim). Teks yang gagal fetch (429)
              // tetap punya kesempatan: retry di dalam run + 2 siklus
              // no-progress sebelum berhenti, dan observer tetap
              // menerjemahkan konten baru lewat followUp.
              const appliedThisCycle =
                (trDocAppliedRef.current.get(senderId) ?? 0) -
                (st.applied0 ?? 0);
              const noProgress =
                (st.freshSeen ?? 0) === 0 || appliedThisCycle <= 0;
              if (noProgress) {
                const streak = (st.zeroStreak ?? 0) + 1;
                // RELOADFIX (3 Des 2026): JANGAN tulis done = total di
                // sini — recollect tanpa teks baru bukan bukti semua
                // teks diterapkan (racun yang menampilkan 100%
                // (7889/7889) + toast sukses palsu pasca-reload).
                // `done` hanya naik lewat applyUniq; keputusan
                // berhenti cukup memakai zeroStreak.
                if (streak < 2) scheduleTrRecollect(senderId, streak);
              } else {
                scheduleTrRecollect(senderId, 0);
              }
            } else {
              scheduleTrRecollect(senderId, 0);
            }
          };
          if (trRunnerActiveRef.current.has(senderId)) {
            // Runner lain masih jalan (mis. followUp observer): chunk
            // ini masuk antreannya; keputusan recollect dijalankan
            // sesudah runner itu selesai.
            const q = trQueueRef.current.get(senderId) ?? [];
            q.push(...items);
            trQueueRef.current.set(senderId, q);
            const cbs = trAfterRunRef.current.get(senderId) ?? [];
            cbs.push(afterStream);
            trAfterRunRef.current.set(senderId, cbs);
            return;
          }
          void runPageTranslate(
            senderId,
            stream.requestId,
            items,
            total,
            done0,
            stream.recollect
              ? { quiet: true, showProgress: true }
              : undefined,
          ).then(() => {
            drainTrOcrQueue(senderId);
            runTrAfterRun(senderId);
            afterStream();
          });
          return;
        }
        // Chunk susulan dari stream yang sama: requestId lain = basi.
        if (stream.requestId !== d.requestId) return;
        stream.received = done;
        if (done >= total) stream.open = false;
        const knownChunk = trDoneTextsRef.current.get(senderId);
        const freshChunk = items.filter(
          (it) =>
            !knownChunk?.has(it.text) &&
            !trInflightTextsRef.current.has(it.text),
        );
        stream.freshSeen += freshChunk.length;
        if (freshChunk.length > 0) {
          const q = trQueueRef.current.get(senderId) ?? [];
          q.push(...freshChunk);
          trQueueRef.current.set(senderId, q);
        }
        return;
      }
      if (data.type === "pijar-translate-state") {
        // TERJEMAH HALAMAN: progres dari shim (setelah apply/restore
        // atau saat observer menambah node). Per-tab, jadi tab
        // background pun boleh memperbarui entrinya sendiri.
        const d = data as {
          enabled?: unknown;
          done?: unknown;
          total?: unknown;
        };
        if (typeof d.enabled !== "boolean") return;
        setTrPageEntry(senderId, {
          enabled: d.enabled,
          done: typeof d.done === "number" && d.done >= 0 ? d.done : 0,
          total: typeof d.total === "number" && d.total >= 0 ? d.total : 0,
        });
        return;
      }
      if (data.type === "pijar-translate-images") {
        // TERJEMAH OCR (§12b): shim menemukan gambar terlihat dan
        // sedang memuat worker OCR (lazy-load, ~0,6–3 dtk). Hanya
        // tab aktif + mode terjemah yang masih menyala.
        if (senderId !== activeIdRef.current) return;
        if (
          trPageRef.current[senderId]?.enabled !== true &&
          trOcrRef.current[senderId]?.enabled !== true
        )
          return;
        const d = data as { images?: unknown };
        if (Array.isArray(d.images) && d.images.length > 0)
          showToast("Memuat OCR…");
        return;
      }
      if (data.type === "pijar-translate-ocr") {
        // TERJEMAH OCR (§12b): satu gambar selesai di-OCR (baris +
        // bbox). Terjemahkan barisnya, kirim balik ke shim pengirim
        // (senderFrame — shim itulah yang memegang overlay gambar).
        if (senderId !== activeIdRef.current) return;
        // Jalur manual (collect-ocr): requestId cocok dengan yang
        // ditunggu. Jalur halaman: terjemah menyala + OCR tidak disupresi.
        const dPre = data as { requestId?: unknown };
        const manualOcr =
          trOcrPendingRef.current?.tabId === senderId &&
          typeof dPre.requestId === "number" &&
          trOcrPendingRef.current.requestId === dPre.requestId;
        const pageOcr =
          trPageRef.current[senderId]?.enabled === true &&
          trOcrRef.current[senderId]?.suppressed !== true;
        if (!manualOcr && !pageOcr) return;
        const d = data as {
          requestId?: unknown;
          imageId?: unknown;
          lines?: unknown;
          imgW?: unknown;
          imgH?: unknown;
        };
        if (typeof d.imageId !== "string" || !d.imageId) return;
        const lines = (Array.isArray(d.lines) ? d.lines : [])
          .filter(
            (
              l,
            ): l is {
              text: string;
              conf: number;
              bbox: { x0: number; y0: number; x1: number; y1: number };
            } =>
              !!l &&
              typeof l === "object" &&
              typeof (l as { text?: unknown }).text === "string" &&
              ((l as { text: string }).text.trim().length > 0) &&
              !!(l as { bbox?: unknown }).bbox &&
              typeof (
                (l as { bbox: { x0?: unknown } }).bbox as { x0?: unknown }
              ).x0 === "number",
          )
          .map((l) => ({
            text: l.text,
            conf: typeof l.conf === "number" ? l.conf : 0,
            bbox: l.bbox,
            imgW: typeof d.imgW === "number" ? d.imgW : 0,
            imgH: typeof d.imgH === "number" ? d.imgH : 0,
          }));
        if (lines.length === 0) return;
        void runOcrTranslate(
          senderId,
          senderFrame,
          typeof d.requestId === "number" ? d.requestId : 0,
          d.imageId,
          lines,
        );
        return;
      }
      if (data.type === "pijar-translate-ocr-error") {
        // Umpan balik jujur jalur manual: worker OCR gagal dimuat.
        // Hanya untuk collect-ocr yang sedang ditunggu (requestId cocok);
        // error dari jalur "Terjemah halaman" tetap diam seperti semula.
        // Tombol dimatikan supaya bisa dicoba ulang (shim mereset latch).
        const p = trOcrPendingRef.current;
        if (!p || p.tabId !== senderId) return;
        const d = data as { requestId?: unknown };
        if (typeof d.requestId === "number" && d.requestId !== p.requestId)
          return;
        trOcrPendingRef.current = null;
        if (!p.quiet) {
          setTrOcrEntry(senderId, { enabled: false });
          showToast("OCR gagal dimuat — coba lagi");
        }
        return;
      }
      if (data.type === "pijar-translate-ocr-done") {
        // Ringkasan satu jalan OCR (shim): berapa gambar + baris.
        // Hanya untuk collect-ocr manual yang ditunggu. lines > 0:
        // runOcrTranslate yang memberi toast sukses saat overlay ditempel.
        const p = trOcrPendingRef.current;
        if (!p || p.tabId !== senderId) return;
        const d = data as {
          requestId?: unknown;
          images?: unknown;
          lines?: unknown;
        };
        if (typeof d.requestId === "number" && d.requestId !== p.requestId)
          return;
        trOcrPendingRef.current = null;
        if (p.quiet) return;
        const images = typeof d.images === "number" ? d.images : 0;
        const lines = typeof d.lines === "number" ? d.lines : 0;
        if (images === 0) showToast("Tidak ada gambar di halaman ini");
        else if (lines === 0)
          showToast("Tidak ada teks terdeteksi di gambar");
        return;
      }
      if (data.type === "pijar-selection") {
        // GOOGLE SELECTION-SEARCH: laporan seleksi dari shim. Pengirim
        // sudah terverifikasi di atas (event.source == iframe yang
        // dikenal, origin sama). Hanya seleksi di TAB AKTIF yang
        // menampilkan gelembung — tab background tidak boleh memunculkan
        // bubble di atas tab lain. text kosong = seleksi dibatalkan.
        // Tidak ada pengecekan lokasi live seperti pijar-nav: teks
        // seleksi bukan klaim navigasi, worst case halaman relay
        // menampilkan gelembung — tidak berbahaya.
        if (senderId !== activeIdRef.current) return;
        // TERJEMAH HALAMAN aktif di tab ini: gelembung seleksi
        // disembunyikan (teks halaman sedang diganti shim).
        if (trPageRef.current[senderId]?.enabled) return;
        const d = data as { text?: unknown; rect?: unknown };
        const text = typeof d.text === "string" ? d.text.trim() : "";
        if (!text) {
          hideSelBubble();
          return;
        }
        const r = d.rect as SelRect | null;
        const okRect =
          r &&
          typeof r.left === "number" &&
          typeof r.top === "number" &&
          typeof r.right === "number" &&
          typeof r.bottom === "number" &&
          typeof r.width === "number" &&
          typeof r.height === "number"
            ? r
            : null;
        placeSelBubble(text, okRect, senderFrame);
        return;
      }
      if (data.type === "pijar-nav" && typeof data.path === "string") {
        // Navigasi membatalkan seleksi — sembunyikan gelembung.
        hideSelBubble();
        const rawPath = data.path;
        // Normalisasi dulu: satu bentuk {kind, host, path} untuk guard + update.
        let reported: Target;
        if (rawPath.startsWith(`${WEB_PREFIX}/`)) {
          const rest = rawPath.slice(WEB_PREFIX.length + 1);
          const slash = rest.indexOf("/");
          const host = slash === -1 ? rest : rest.slice(0, slash);
          const path = slash === -1 ? "/" : rest.slice(slash);
          reported = { kind: "web", host, path };
        } else {
          // Shim mengirim pathname+search — pada tab exam, pathname itu
          // hasil-strip (/cbt/..., /login, /logout): petakan kembali ke
          // relay exam berdasarkan tab pengirim, supaya pill + judul
          // menampilkan exam.pijarsekolah.id/... bukan siswa.../cbt/....
          const rawPathname = rawPath.split("?")[0]?.split("#")[0] ?? "";
          const senderTab = tabsRef.current.find((t) => t.id === senderId);
          const exam = examRelayPath(senderTab?.path, rawPathname);
          reported = exam
            ? {
                kind: "pijar",
                host: "",
                path: exam + rawPath.slice(rawPathname.length),
              }
            : { kind: "pijar", host: "", path: normalisePijarPath(rawPath) };
        }
        // G-09 (trust boundary): same-origin saja tidak membuktikan apa-apa
        // — halaman relay mana pun bisa memalsukan path ini. Laporan hanya
        // dipercaya bila cocok dengan lokasi LIVE iframe pengirim, dibaca
        // langsung oleh parent: pijar-nav palsu yang mengklaim path lain
        // dibuang. Shim melaporkan pathname+search (tanpa hash), jadi
        // lokasi live dibandingkan tanpa hash. Laporan sah yang tiba
        // setelah halaman sudah pindah lagi juga dibuang — poll lokasi
        // 300 ms menyinkronkan ulang pill dari lokasi live, jadi worst
        // case-nya hanya pill tertinggal sesaat.
        const live = readLiveTarget(senderId, senderFrame);
        if (!live) return;
        if (
          reported.kind !== live.kind ||
          reported.host !== live.host ||
          !samePath(stripHash(reported.path), stripHash(live.path))
        ) {
          return;
        }
        applyReported(senderId, reported);
        // P0 — navigasi SPA saat terjemah halaman aktif: halaman baru
        // harus ikut diterjemahkan. Debounce ~800 ms (navigasi bisa
        // beruntun), lalu collect ulang untuk tab itu.
        if (trPageRef.current[senderId]?.enabled) {
          if (trNavDebounceRef.current !== undefined)
            window.clearTimeout(trNavDebounceRef.current);
          trNavDebounceRef.current = window.setTimeout(() => {
            trNavDebounceRef.current = undefined;
            const f = iframeRefs.current[senderId] ?? null;
            if (!f) return;
            if (!trPageRef.current[senderId]?.enabled) return;
            if (trPendingRef.current?.tabId === senderId) return;
            // FIX2 (item 3): sama seperti onLoad di atas — navigasi SPA
            // saat run sedang jalan untuk dokumen yang sama tidak perlu
            // collect susulan (konten baru ditangkap observer more:true
            // + recollect); collect susulan hanya akan membunuh runner
            // lewat gen bump. Dokumen baru / tidak ada run aktif tetap
            // collect ulang seperti semula.
            const knownDocNav = trCollectDocRef.current.get(senderId);
            const sameDocNav =
              !!knownDocNav &&
              !!f.contentDocument &&
              knownDocNav === f.contentDocument;
            const runActiveNav =
              trRunnerActiveRef.current.has(senderId) ||
              trStreamRef.current.has(senderId);
            if (sameDocNav && runActiveNav) return;
            requestPageTranslateCollect(senderId, f);
          }, 800);
        }
        // R2-ITEM3 (3b): navigasi SPA saat tombol OCR manual menyala.
        // Dokumennya SAMA (bukan load baru), jadi overlay OCR lama
        // tetap menempel di DOM — menutupi konten halaman baru bila
        // elemen gambarnya dipertahankan SPA (terbukti harness Q2) —
        // dan panel menampilkan isi halaman lama. Maka: bersihkan
        // panel + hapus overlay SEKARANG (clear-ocr ke shim dokumen
        // yang sama), lalu re-kick OCR diam-diam sesudah debounce
        // yang sama (navigasi bisa beruntun; re-kick tidak membuka
        // panel — lihat trOcrQuietReqRef). Bila hanya terjemah
        // halaman yang menyala (OCR dari jalur halaman), overlay lama
        // tetap dihapus — re-collect halaman di atas me-OCR ulang
        // konten baru lewat kickoff tertunda shim.
        {
          const ocrManualOn =
            trOcrRef.current[senderId]?.enabled === true;
          const pageOn = trPageRef.current[senderId]?.enabled === true;
          if (ocrManualOn) {
            clearOcrPanelOnNav(senderId);
            sendTranslateCommand(senderFrame, {
              type: "pijar-translate",
              action: "clear-ocr",
              requestId: ++trRequestIdRef.current,
            });
            if (trOcrNavDebounceRef.current !== undefined)
              window.clearTimeout(trOcrNavDebounceRef.current);
            trOcrNavDebounceRef.current = window.setTimeout(() => {
              trOcrNavDebounceRef.current = undefined;
              const f = iframeRefs.current[senderId] ?? null;
              if (!f) return;
              if (trOcrRef.current[senderId]?.enabled !== true) return;
              if (trOcrPendingRef.current?.tabId === senderId) return;
              trOcrDoneRef.current.delete(senderId);
              requestOcrCollect(senderId, f, { quiet: true });
            }, 800);
          } else if (pageOn) {
            sendTranslateCommand(senderFrame, {
              type: "pijar-translate",
              action: "clear-ocr",
              requestId: ++trRequestIdRef.current,
            });
          }
        }
      } else if (data.type === "pijar-open-tab" && typeof data.path === "string") {
        const rawPath = data.path;
        const target = targetFromRelayPath(rawPath);
        // Prefix di luar relay (/pijar-api/, /web/, /pijar/) -> abaikan,
        // tanpa ack (shim fallback same-frame seperti biasa).
        if (!target) return;
        // G-09 (trust boundary): pengirim harus benar-benar sedang
        // menampilkan halaman relay — pesan dari frame about:blank /
        // sedang unload / lolos bukan berasal dari halaman yang sedang
        // dilihat pengguna, jadi tidak ada tab yang dibuka untuknya
        // (shim lalu fallback ke navigasi same-frame, jadi link tetap
        // sampai).
        if (!readLiveTarget(senderId, senderFrame)) return;
        const tab = newTab(target.path, target.kind, target.host, desktopMode);
        setTabs((prev) => [...prev, tab]);
        setActiveId(tab.id);
        // Ack SEGERA setelah tab baru dibuat — ke contentWindow iframe
        // pengirim, origin sama. Tanpa ini shim double-navigate.
        try {
          senderFrame.contentWindow?.postMessage(
            { type: "pijar-open-tab-ack", path: rawPath },
            window.location.origin,
          );
        } catch {
          // Ack gagal terkirim — shim akan fallback same-frame; tab baru
          // tetap terbuka, jadi tidak ada kehilangan navigasi.
        }
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [
    applyReported,
    desktopMode,
    readLiveTarget,
    hideSelBubble,
    placeSelBubble,
    runPageTranslate,
    runOcrTranslate,
    setTrPageEntry,
    showToast,
    showFinalTranslateToast,
    requestPageTranslateCollect,
    scheduleTrRecollect,
    // R2-ITEM3 (3b): dipakai blok OCR navigasi SPA di atas (semuanya
    // useCallback stabil — tidak memicu subscribe ulang).
    clearOcrPanelOnNav,
    requestOcrCollect,
    sendTranslateCommand,
  ]);

  // Known issue (FIX-FAKE-ALL-DETECT-REPORT.md §11): tab.path basi ~3 dtk
  // setelah klik link di dalam iframe bila halamannya MPA (mis. Wikipedia)
  // — halaman bernavigasi dengan full reload / history.replaceState tanpa
  // pernah mengirim postMessage, dan self-heal lama telat ~3 dtk; selama
  // itu mengetik alamat yang tampil adalah no-op. Iframe ini same-origin,
  // jadi parent bisa membaca contentWindow.location secara langsung.
  // FIX-HISTORY-BACK: kedua jalur di bawah ini hanya menyinkronkan
  // kind/host/path (address pill + title) — TIDAK PERNAH menyentuh
  // `src`. Dulu `src` dihitung ulang dari `path` di setiap render,
  // sehingga laporan basi/transien bisa me-revert navigasi yang sedang
  // berjalan (dan setiap navigasi in-iframe diikuti reload duplikat +
  // entri history duplikat). Sekarang laporan yang salah paling buruk
  // hanya mengacaukan pill sesaat; navigasi iframe tidak bisa dibatalkan
  // dari sini.
  // Dua jalur sinkronisasi, keduanya memakai guard navigasi basi yang sama
  // (applyReported):
  //  (a) onLoad iframe — navigasi penuh (MPA reload) tersinkron saat commit,
  //      tanpa menunggu tick poll;
  //  (b) poll tiap 300 ms pada SEMUA tab (B2.4) — backstop untuk navigasi
  //      history.pushState/replaceState yang tidak me-reload iframe. Dulu
  //      hanya tab aktif yang di-poll: tab ujian non-aktif yang bernavigasi
  //      sendiri tetap basi sampai diaktifkan, dan path basi itu meracuni
  //      toggle mode desktop / restore. applyReported tidak me-render
  //      ulang bila tab sudah cocok, jadi poll ini murah.
  //      Draft address bar tidak terganggu: effect sinkronisasi alamat
  //      hanya menulis bila input tidak sedang difokuskan.
  //  B2.5: seluruh pembacaan Location (href/pathname/search/hash) ada DI
  //  DALAM try — pada iframe cross-origin, membaca properti Location
  //  melempar SecurityError. Dulu `loc.href` dibaca di luar try sehingga
  //  sync cross-origin melempar tanpa tertangkap; sekarang kegagalan
  //  beruntun menandai tab "di luar web" di pill alamat (lihat
  //  crossOriginFailsRef / outsideWebIds di atas).
  const syncTabFromFrame = useCallback(
    (id: string, frame: HTMLIFrameElement | null) => {
      if (!frame) return;
      // R3-OCR-NAV: navigasi PENUH terdeteksi di sini saat
      // contentDocument BERGANTI (commit, sebelum load selesai) — panel
      // OCR milik dokumen lama langsung basi: bersihkan SEKARANG, jangan
      // tunggu onLoad. Backstop untuk pesan pijar-nav-start shim yang
      // hilang (shim tidak ada / navigasi tanpa unload). Navigasi SPA
      // tidak mengganti dokumen → tidak ada clear palsu. contentDocument
      // null (unload / cross-origin) dilewati — doc baru yang muncul
      // sesudahnya tetap terdeteksi karena prev masih doc lama.
      try {
        const doc = frame.contentDocument ?? null;
        if (doc) {
          const prevDoc = trNavDocRef.current.get(id);
          if (prevDoc && prevDoc !== doc) clearOcrPanelOnNav(id);
          if (prevDoc !== doc) trNavDocRef.current.set(id, doc);
        }
      } catch {
        // contentDocument tidak bisa dibaca — bukan navigasi yang bisa
        // dipastikan; onLoad tetap menjadi backstop terakhir.
      }
      try {
        const loc = frame.contentWindow?.location ?? null;
        if (!loc || loc.href === "about:blank") {
          // Belum termuat / sedang unload — netral, bukan cross-origin.
          crossOriginFailsRef.current[id] = 0;
          return;
        }
        const reported = parseRelayLocation(
          loc.pathname,
          loc.search,
          loc.hash,
          // Konteks tab untuk pemetaan exam-strip (lihat parseRelayLocation).
          tabsRef.current.find((t) => t.id === id)?.path,
        );
        if (!reported) return;
        // Sinkronisasi berhasil — tab ini same-origin.
        crossOriginFailsRef.current[id] = 0;
        // G-01: sinkronisasi sukses = episode lolos selesai — reset hitung
        // pemulihan dan bersihkan penanda di luar web.
        recoveryCountRef.current[id] = 0;
        delete outsideWebIdsRef.current[id];
        delete outsideSinceRef.current[id];
        setOutsideWebIds((prev) => {
          if (!prev[id]) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        applyReported(id, reported);
      } catch {
        // Cross-origin / sedang unload: satu gagal bisa jadi transien,
        // jadi penanda baru muncul setelah 3 gagal beruntun (~900 ms).
        const n = (crossOriginFailsRef.current[id] ?? 0) + 1;
        crossOriginFailsRef.current[id] = n;
        if (n >= 3) {
          // G-01: catat kapan tab PERTAMA KALI terdeteksi di luar web
          // (untuk masa tenggang pemulihan).
          if (!outsideWebIdsRef.current[id]) {
            outsideWebIdsRef.current[id] = true;
            outsideSinceRef.current[id] = Date.now();
          }
          setOutsideWebIds((prev) =>
            prev[id] ? prev : { ...prev, [id]: true },
          );
        }
      }
    },
    [applyReported, clearOcrPanelOnNav],
  );
  /** INSTANT-PAINT: tandai tab siap begitu dokumen di dalam iframe
   *  benar-benar menampilkan konten (input/tombol/tautan atau teks) —
   *  bukan sekadar event load (SPA Pijar masih boot ~detik setelah load,
   *  dan halaman putihnya tidak ada bedanya dengan iframe kosong).
   *  Batas atas: 5 dtk setelah load, skeleton dilepas apa pun isinya,
   *  supaya halaman yang memang nyaris tanpa konten tidak tertutup
   *  selamanya. Hanya tab aktif yang diperiksa; tab lain sudah siap
   *  atau diperiksa saat menjadi aktif. */
  const checkContentReady = useCallback(
    (id: string, frame: HTMLIFrameElement | null) => {
      const tab = tabsRef.current.find((t) => t.id === id);
      if (!tab) return;
      const key = `${tab.id}:${tab.reloadKey}`;
      if (readyByTabRef.current[id] === key) return;
      let ready = false;
      try {
        const doc = frame?.contentDocument;
        if (doc?.body) {
          ready =
            doc.querySelector("input,button,select,textarea,a[href]") !== null ||
            doc.body.innerText.trim().length > 20;
        }
      } catch {
        return; // Cross-origin / sedang unload — biarkan apa adanya.
      }
      if (!ready) {
        const loadedAt = loadedAtRef.current[key];
        if (loadedAt !== undefined && Date.now() - loadedAt > 5000) ready = true;
      }
      if (!ready) return;
      setReadyByTab((prev) =>
        prev[id] === key ? prev : { ...prev, [id]: key },
      );
    },
    [],
  );
  useEffect(() => {
    const timer = window.setInterval(() => {
      for (const tab of tabsRef.current) {
        syncTabFromFrame(tab.id, iframeRefs.current[tab.id] ?? null);
      }
      // INSTANT-PAINT: only the active tab is probed; other tabs are
      // already ready or probed when they become active.
      checkContentReady(activeId, iframeRefs.current[activeId] ?? null);
    }, 300);
    return () => window.clearInterval(timer);
  }, [activeId, syncTabFromFrame, checkContentReady]);

  // Instant prefetch — activate a tab, clearing its deferred flag first
  // so a restored background tab starts loading the moment it is opened.
  // No-op setTabs when the tab is already eager (avoids an extra render).
  const activateTab = useCallback((id: string) => {
    const t = tabsRef.current.find((x) => x.id === id);
    if (t && t.deferred) {
      setTabs((prev) =>
        prev.map((x) => (x.id === id ? { ...x, deferred: false } : x)),
      );
    }
    setActiveId(id);
  }, []);

  // Instant prefetch — warm one deferred tab now (hover/focus on its
  // switcher row). No-op for eager tabs. SAFETY GATE (opsi c): warming
  // is speculative, so it is suspended while any exam tab is open and
  // only runs for allowlisted relay URLs. Activating the tab (click)
  // is an explicit user action and is NOT gated (see activateTab).
  const warmTab = useCallback(
    (id: string) => {
      const t = tabsRef.current.find((x) => x.id === id);
      if (!t || !t.deferred) return;
      if (hasExamTabOpen()) return;
      if (
        !isSafeToPrefetch(gateUrlForRelay(relayUrlForTab(t, desktopMode)))
      ) {
        return;
      }
      setTabs((prev) =>
        prev.map((x) => (x.id === id ? { ...x, deferred: false } : x)),
      );
    },
    [desktopMode],
  );

  // Instant prefetch — drop the staged tab, if any (its target is stale,
  // denied, or the user navigated elsewhere).
  const dropStaged = useCallback(
    (reason: string) => {
      const staged = tabsRef.current.find((t) => t.staged);
      if (!staged) return;
      const key = relayUrlForTab(staged, desktopMode);
      clearStagedAt(key);
      recordPrefetchEvent("dropped", key, reason);
      setTabs((prev) => prev.filter((t) => !t.staged));
    },
    [desktopMode],
  );

  // Instant prefetch — stage the address-bar target in a hidden background
  // tab (max one staged tab; a previous stage is replaced). The staged
  // iframe loads the target early; Enter adopts it instead of reloading.
  // SAFETY GATE (opsi c): isPrefetchable (target-level) AND
  // isSafeToPrefetch (relay-URL-level, default-deny) must BOTH pass, and
  // staging is suspended while any exam tab is open. The strictest wins.
  const stageForDraft = useCallback(
    (draft: string) => {
      const target = resolveAddress(draft);
      const chk = isPrefetchable(target);
      if (!chk.ok) {
        dropStaged(chk.reason);
        return;
      }
      if (hasExamTabOpen()) {
        dropStaged("exam tab open — prefetch suspended");
        return;
      }
      const key = relayUrlForTab(target, desktopMode);
      const verdict = classifyPrefetch(gateUrlForRelay(key));
      if (!verdict.allowed) {
        dropStaged(
          `prefetch safety gate (${verdict.category}): ${verdict.reason}`,
        );
        return;
      }
      const cur = tabsRef.current;
      const active = cur.find((t) => t.id === activeIdRef.current) ?? cur[0];
      if (active && targetsEqual(active, target)) {
        dropStaged("same as active tab");
        return;
      }
      if (cur.some((t) => t.staged && targetsEqual(t, target))) return;
      // Staging = dokumen baru: cap mode saat ini ke URL-nya.
      desktopStampRef.current = desktopMode;
      const tab = newTab(
        target.path,
        target.kind,
        target.host,
        desktopStampRef.current,
      );
      markStaged(key);
      recordPrefetchEvent("staged", key, chk.reason);
      setTabs((prev) => [
        ...prev.filter((t) => !t.staged),
        { ...tab, staged: true },
      ]);
    },
    [dropStaged, desktopMode],
  );

  const scheduleStage = useCallback(
    (draft: string) => {
      if (stageTimerRef.current !== null) {
        window.clearTimeout(stageTimerRef.current);
      }
      stageTimerRef.current = window.setTimeout(
        () => stageForDraft(draft),
        STAGE_DEBOUNCE_MS,
      );
    },
    [stageForDraft],
  );

  // G-01 (mitigasi parent — DETEKSI + PEMULIHAN): intersepsi location.*
  // di non-Chromium mustahil dari shim (properti location non-configurable,
  // tanpa sinyal destinasi), jadi yang tersisa adalah mengembalikan tab
  // yang lolos. Bila sebuah tab Pijar/exam terdeteksi cross-origin
  // (badge "DI LUAR WEB") dan tetap di luar web melewati masa tenggang
  // OUTSIDE_GRACE_MS, parent me-remount iframenya kembali ke path relay
  // terakhir yang diketahui (tab.path — tidak pernah ditulis oleh laporan
  // cross-origin, jadi itulah halaman relay terakhir yang sah) dan
  // menampilkan penanda "DIKEMBALIKAN KE WEB". Syarat pemulihan:
  //  - HANYA tab Pijar/exam (path /pijar/* atau /pijar-api/*) — tab web
  //    generik dibiarkan di luar web (halaman asing memang boleh
  //    cross-origin; yang dilindungi adalah sesi Pijar/exam);
  //  - TIDAK ADA navigasi yang dipicu user sedang berjalan untuk tab itu
  //    (pendingNav segar < PENDING_NAV_GUARD_MS) — src tidak disentuh
  //    selama pengguna sedang menavigasi;
  //  - MAKS 3 pemulihan beruntun tanpa sinkronisasi sukses di antaranya —
  //    halaman yang lolos lagi di setiap load tidak di-remount tanpa henti
  //    (pengguna tetap bisa memulihkan manual lewat Muat ulang).
  // Masa tenggang melindungi navigasi sah yang sebentar cross-origin
  // (mis. hop singkat lalu kembali): selama tenggang, sinkronisasi yang
  // sukses membersihkan penanda dan pemulihan tidak pernah jalan.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      for (const tab of tabsRef.current) {
        const since = outsideSinceRef.current[tab.id];
        if (!since) continue;
        if (now - since < OUTSIDE_GRACE_MS) continue;
        if (
          !tab.path.startsWith("/pijar/") &&
          !tab.path.startsWith("/pijar-api/")
        ) {
          continue;
        }
        const pending = pendingNavRef.current[tab.id];
        if (pending && now - pending.at < PENDING_NAV_GUARD_MS) continue;
        const count = recoveryCountRef.current[tab.id] ?? 0;
        if (count >= MAX_AUTO_RECOVERIES) continue;
        recoveryCountRef.current[tab.id] = count + 1;
        delete outsideSinceRef.current[tab.id];
        delete outsideWebIdsRef.current[tab.id];
        crossOriginFailsRef.current[tab.id] = 0;
        setOutsideWebIds((prev) => {
          if (!prev[tab.id]) return prev;
          const next = { ...prev };
          delete next[tab.id];
          return next;
        });
        // Remount paksa (reloadKey+1): src tab sudah menunjuk relay, tapi
        // iframe telah bernavigasi pergi — tanpa remount, React tidak
        // menerapkan ulang src yang sama.
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tab.id
              ? {
                  ...t,
                  src: iframeSrc(t, desktopModeRef.current),
                  reloadKey: t.reloadKey + 1,
                }
              : t,
          ),
        );
        // Penanda kecil: tab ini baru saja dikembalikan ke dalam web.
        setReturnedToWeb((prev) => ({ ...prev, [tab.id]: now }));
        const prevTimer = returnedTimersRef.current[tab.id];
        if (prevTimer) window.clearTimeout(prevTimer);
        returnedTimersRef.current[tab.id] = window.setTimeout(() => {
          setReturnedToWeb((prev) => {
            if (!prev[tab.id]) return prev;
            const next = { ...prev };
            delete next[tab.id];
            return next;
          });
        }, RETURNED_BADGE_MS);
        showToast("Halaman dikembalikan ke dalam web");
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [showToast]);

  const navigateActive = useCallback(
    (raw: string, opts?: { forceReload?: boolean }) => {
      if (stageTimerRef.current !== null) {
        window.clearTimeout(stageTimerRef.current);
        stageTimerRef.current = null;
      }
      const target = resolveAddress(raw);
      // QUERY ADDRESS BAR -> SHEET INTERNAL (item 1, Des 2026): kata
      // polos di-resolve ke tab www.google.com/search, tapi Google
      // lewat relay selalu kena /sorry/ + reCAPTCHA "unusual traffic"
      // dari IP server — tab pencarian Google tidak pernah menampilkan
      // hasil. Buka sheet pencarian internal (/api/gsearch: Wikipedia
      // utama + Bing) di atas tab yang sedang tampil; tab TIDAK
      // berpindah dan pill kembali ke alamat tab aktif. HARUS di sini
      // (sebelum dedupe + staged — keduanya mengira ini navigasi tab
      // biasa). Prefetch sudah menolak target ini (isPrefetchable:
      // "search results — query still changing"), jadi tidak ada staged
      // tab Google yang perlu ditangani.
      if (
        target.kind === "web" &&
        target.host === SEARCH_HOST &&
        target.path.startsWith("/search")
      ) {
        const q =
          new URLSearchParams(target.path.slice("/search".length)).get("q") ??
          "";
        const cur = tabsRef.current.find((t) => t.id === activeIdRef.current);
        addrDraftUserEditedRef.current = false;
        if (cur) setAddrDraft(displayAddress(cur));
        openGsheet(q);
        return;
      }
      // FIX-ADDRBAR-229: dedupe — bila navigasi ke target yang SAMA masih
      // in-flight (pendingNav segar, < PENDING_NAV_IN_FLIGHT_MS), abaikan
      // submit ulang supaya Go/Enter berulang tidak menaikkan reloadKey
      // lagi dan me-restart first-fetch relay yang lambat dari nol.
      // Dedupe HANYA memakai entri tab AKTIF: entri tab LAIN yang masih
      // segar (mis. tab 1 baru saja kembali ke login lewat Ctrl+Alt+B,
      // lalu tab 2 menekan Ctrl+Alt+B juga dalam 45 dtk) sempat
      // menggagalkan navigasi tab aktif secara diam-diam — target yang
      // sama di tab lain bukan submit ulang tab ini.
      const ownPending = pendingNavRef.current[activeId];
      if (
        ownPending &&
        sameTarget(ownPending, target) &&
        Date.now() - ownPending.at < PENDING_NAV_IN_FLIGHT_MS
      ) {
        return;
      }
      // Navigasi baru = dokumen baru: cap mode saat ini ke URL-nya.
      // (INSTANT-MOBILE desktopStampRef; diletakkan di sini — tepat
      // setelah resolve, sebelum blok capture `from` di bawah — supaya
      // `src` yang dibangun di bawah memakai cap yang baru.)
      desktopStampRef.current = desktopMode;
      // Instant prefetch — optimistic navigation: a staged tab for this
      // exact target is simply ACTIVATED (its document is already loaded
      // or loading), no iframe reload, no spinner. If the tab the user
      // typed in is still the untouched login page, it is closed so the
      // tab count stays stable; a tab with real content is kept.
      const staged = tabsRef.current.find(
        (t) => t.staged && targetsEqual(t, target),
      );
      if (staged) {
        const key = relayUrlForTab(target, desktopMode);
        const waitedMs = takeStagedAt(key);
        recordPrefetchEvent(
          "adopted",
          key,
          `waited=${waitedMs ?? -1}ms`,
        );
        // P1-5: guard the staged tab the same way as a user navigation —
        // a stale pijar-nav from its previous document must not clobber it.
        // `from: null` — tab staged tidak punya dokumen sebelumnya, jadi
        // jendela PENDING_NAV_GUARD_MS menjadi backstop.
        pendingNavRef.current[staged.id] = { ...target, at: Date.now(), from: null };
        // FIX-ADDRBAR-229: tandai navigasi berjalan (indikator pill) dan
        // draft resmi di-submit — bukan lagi ketikan yang belum terkirim.
        setNavInFlight({ tabId: staged.id, key: navTargetKey(target), at: Date.now() });
        addrDraftUserEditedRef.current = false;
        setTabs((prev) => {
          const prevActive = prev.find((t) => t.id === activeIdRef.current);
          let next = prev.map((t) =>
            t.id === staged.id ? { ...t, staged: false } : t,
          );
          if (
            prevActive &&
            prevActive.id !== staged.id &&
            isPristineLoginTab(prevActive, LOGIN_PATH)
          ) {
            next = next.filter((t) => t.id !== prevActive.id);
          }
          return next;
        });
        setActiveId(staged.id);
        setAddrDraft(
          displayAddress({
            id: "",
            kind: target.kind,
            host: target.host,
            path: target.path,
            reloadKey: 0,
            src: "",
          }),
        );
        return;
      }
      // P1-5 / FIX-NAV-GUARD: tandai navigasi yang diminta user, beserta
      // lokasi dokumen yang SEDANG tampil di iframe (`from`, dibaca dari
      // contentWindow — bukan dari tab tercatat, yang bisa saja belum
      // commit dari navigasi sebelumnya). Laporan yang sama dengan `from`
      // berarti navigasi belum commit sama sekali dan tidak boleh
      // me-revert tab, berapa pun lambatnya first-fetch relay.
      let from: Target | null = null;
      try {
        const frame = iframeRefs.current[activeId];
        const loc = frame?.contentWindow?.location ?? null;
        if (loc && loc.href !== "about:blank") {
          from = parseRelayLocation(
            loc.pathname,
            loc.search,
            loc.hash,
            // Konteks tab untuk pemetaan exam-strip.
            tabsRef.current.find((t) => t.id === activeId)?.path,
          );
        }
      } catch {
        // Cross-origin / sedang unload — from null, jendela guard jadi backstop.
      }
      pendingNavRef.current[activeId] = { ...target, at: Date.now(), from };
      // FIX-ADDRBAR-229: tandai navigasi berjalan (indikator pill) dan
      // draft resmi di-submit — bukan lagi ketikan yang belum terkirim.
      setNavInFlight({ tabId: activeId, key: navTargetKey(target), at: Date.now() });
      addrDraftUserEditedRef.current = false;
      // B2.2: submit eksplisit dari address bar SELALU navigasi/reload ke
      // target meski src identik — naikkan reloadKey bila src baru sama
      // dengan src saat ini, supaya iframe me-remount (key berubah).
      // Tanpa ini, mengetik ulang URL yang sama adalah no-op dan halaman
      // error untuk src itu tidak bisa diperbaiki dari address bar.
      // Navigasi lain (Home, dsb.) tidak memakai forceReload.
      const newSrc = iframeSrc(target, desktopStampRef.current);
      crossOriginFailsRef.current[activeId] = 0;
      // G-01: navigasi user = awal baru untuk tab ini — bersihkan penanda
      // di luar web + hitung pemulihan.
      delete outsideWebIdsRef.current[activeId];
      delete outsideSinceRef.current[activeId];
      recoveryCountRef.current[activeId] = 0;
      setOutsideWebIds((prev) => {
        if (!prev[activeId]) return prev;
        const next = { ...prev };
        delete next[activeId];
        return next;
      });
      // FIX-HISTORY-BACK: a user-initiated navigation is the one case
      // that moves the iframe — so it also rewrites the tab's stored
      // `src`. In-iframe navigations (link clicks, back/forward) only
      // ever update kind/host/path via applyReported; their `src` stays
      // untouched, so the parent can never re-navigate the iframe to a
      // stale or duplicate URL.
      setTabs((prev) =>
        // A stage for another target is now stale — drop it.
        prev
          .filter((t) => !t.staged)
          .map((t) =>
            t.id === activeId
              ? {
                  ...t,
                  kind: target.kind,
                  host: target.host,
                  path: target.path,
                  src: newSrc,
                  reloadKey:
                    opts?.forceReload && newSrc === t.src
                      ? t.reloadKey + 1
                      : t.reloadKey,
                }
              : t,
          ),
      );
      setAddrDraft(
        // P2-2: draft alamat harus memakai bentuk tampilan tab (displayAddress),
        // bukan selalu REAL_HOST + path — untuk tab relay /pijar-api/exam/…
        // bentuk yang benar adalah exam.pijarsekolah.id/…, dan bentuk lama
        // (siswa.pijarsekolah.id/pijar-api/exam/…) sempat berkedip sesaat.
        displayAddress({
          id: "",
          kind: target.kind,
          host: target.host,
          path: target.path,
          reloadKey: 0,
          src: "",
        }),
      );
    },
    [activeId, desktopMode, openGsheet],
  );

  /** FIX-ADDRBAR-229 (2 Des 2026): submit address bar lewat <form>.
   *  Satu-satunya pemicu navigasi dulu adalah onKeyDown `e.key === "Enter"`;
   *  tombol Go keyboard virtual Android (IME) bisa tiba sebagai keydown
   *  `key "Unidentified"` + keyCode 229 — handler diam total, layar tetap
   *  di Pijar (terbukti repro Playwright Pixel 5). Submit form adalah
   *  jalur IME yang andal: browser memicu onSubmit apa pun key/keyCode
   *  yang dikirim keyboard. Nilai dibaca dari DOM (addrInputRef), BUKAN
   *  state addrDraft — selama komposisi IME nilai DOM bisa mendahului
   *  state, dan blur/keyboard-tutup sebagai event terpisah bisa me-reset
   *  draft sebelum handler jalan. Blur dilakukan SETELAH nilai dibaca ke
   *  variabel lokal, supaya onBlur tidak memengaruhi navigasi. */
  const submitAddress = useCallback(
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const domValue = addrInputRef.current?.value ?? "";
      const value = domValue.trim() ? domValue : addrDraft;
      addrInputRef.current?.blur();
      navigateActive(value, { forceReload: true });
    },
    [addrDraft, navigateActive],
  );

  const reloadActive = useCallback(() => {
    // G2-FIX (4 Des 2026): reload = dokumen lama MATI SEKARANG.
    // Batalkan state terjemah SEGERA saat klik — JANGAN menunggu
    // onLoad dokumen baru (~+4–6 dtk). Tanpa ini ada jendela
    // pasca-klik di mana state dokumen lama masih hidup:
    //  (A) toast sukses 6 dtk dari ronde recollect pra-reload masih
    //      tampil sementara h1 baru masih Inggris (toast hidup di DOM
    //      parent, tidak ikut reload iframe) — TRACE §2;
    //  (B) ronde gelandangan yang dimulai pra-reload menyelesaikan
    //      RUN-END + toast sukses sesudah klik — isStale() baru benar
    //      saat onLoad menaikkan gen (TRACE §3).
    // Pola pembatalan = cabang OFF togglePageTranslate di atas
    // (minus restore + minus matikan mode: mode TETAP ON supaya
    // dokumen baru ikut diterjemahkan sesudah onLoad).
    if (trPageRef.current[activeId]?.enabled) {
      trGenRef.current += 1; // ronde lama mati lewat isStale()
      if (trPendingRef.current?.tabId === activeId)
        trPendingRef.current = null;
      trStreamRef.current.delete(activeId);
      trQueueRef.current.delete(activeId);
      trAfterRunRef.current.delete(activeId);
      trCollectDocRef.current.delete(activeId);
      trDoneTextsRef.current.delete(activeId);
      trFailedTextsRef.current.delete(activeId);
      trDocAppliedRef.current.delete(activeId);
      if (trRecollectTimerRef.current !== undefined) {
        window.clearTimeout(trRecollectTimerRef.current);
        trRecollectTimerRef.current = undefined;
      }
      hideToast();
    }
    // Reload = dokumen baru: cap mode saat ini ke URL-nya.
    desktopStampRef.current = desktopMode;
    // FIX-HISTORY-BACK: the tab's stored `src` may be stale after
    // in-iframe navigations (link clicks / back / forward never touch
    // it), so a reload must target the page the iframe is ACTUALLY
    // showing — read from contentWindow, like navigateActive's `from`
    // above — not the stale `src`. The live target also refreshes the
    // tab's path, so the pill stays honest after the reload.
    let live: Target | null = null;
    try {
      const frame = iframeRefs.current[activeId];
      const loc = frame?.contentWindow?.location ?? null;
      if (loc && loc.href !== "about:blank") {
        live = parseRelayLocation(
          loc.pathname,
          loc.search,
          loc.hash,
          // Konteks tab untuk pemetaan exam-strip.
          tabsRef.current.find((t) => t.id === activeId)?.path,
        );
      }
    } catch {
      // Cross-origin / sedang unload — fall back to the tab's own target.
    }
    crossOriginFailsRef.current[activeId] = 0;
    // G-01: reload manual = awal baru untuk tab ini (lihat navigateActive).
    delete outsideWebIdsRef.current[activeId];
    delete outsideSinceRef.current[activeId];
    recoveryCountRef.current[activeId] = 0;
    setOutsideWebIds((prev) => {
      if (!prev[activeId]) return prev;
      const next = { ...prev };
      delete next[activeId];
      return next;
    });
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== activeId) return t;
        const target: Target = live ?? {
          kind: t.kind,
          host: t.host,
          path: t.path,
        };
        return {
          ...t,
          kind: target.kind,
          host: target.host,
          path: target.path,
          src: iframeSrc(target, desktopStampRef.current),
          reloadKey: t.reloadKey + 1,
        };
      }),
    );
  }, [activeId, desktopMode, hideToast]);

  /** G-04: tombol Back/Forward parent — traverse NATIVE history iframe
   *  (contentWindow.history.back()/forward()), TEPAT SATU langkah joint.
   *  Tidak pernah menyentuh src/location (FIX-HISTORY-BACK): tujuan
   *  traverse adalah URL relay/virtual yang sudah dikunjungi.
   *  Satu langkah cukup karena desain ulang markOuterStep: satu langkah
   *  web = tepat satu entri joint, jadi satu back()/forward() selalu
   *  memindahkan satu halaman (helper retry lama DIHAPUS — retry buta
   *  pada commit lambat justru overshoot: dari B melompati A ke login,
   *  lalu menembus entri load awal dan menavigasi top frame pergi dari
   *  aplikasi, terbukti di probe). Di akhir history, panggilan ini
   *  no-op secara native — KECUALI di langkah pertama: tanpa guard,
   *  back() dari entri basis mendarat di entri load awal (iframe jadi
   *  about:blank) dan satu back lagi meninggalkan aplikasi. Karena itu
   *  Back toolbar no-op bila entri saat ini bukan entri bertanda
   *  (sudah di/di bawah entri load) atau bila ini entri basis di sesi
   *  segar (halaman live = halaman basis + basis di-push saat history
   *  pendek — tidak ada halaman nyata di belakangnya; pasca-reload
   *  basis di-push ulang lebih jauh, Back tetap diizinkan menuju
   *  langkah pra-reload). Forward tidak butuh guard: forward()
   *  di ujung history adalah no-op native dan tidak bisa meninggalkan
   *  aplikasi. Cross-origin (iframe lolos) melempar SecurityError —
   *  ditangkap, pengguna diberi tahu. */
  const goIframeBack = useCallback(() => {
    const frame = iframeRefs.current[activeId] ?? null;
    try {
      const cw = frame?.contentWindow;
      if (!cw) return;
      const st = window.history.state as {
        __pijarOuter?: unknown;
        idx?: unknown;
      } | null;
      const isMarker =
        st && st.__pijarOuter === true && typeof st.idx === "number";
      if (!isMarker) return;
      if (st.idx === 0) {
        // Di entri basis: mundur hanya bila ada halaman nyata di
        // belakangnya. Basis sesi segar (baseLenRef <= 3) tidak punya —
        // back() akan mendarat di entri load awal (iframe blank) dan
        // satu back lagi meninggalkan aplikasi. Pasca-reload basis
        // di-push ulang lebih jauh (baseLenRef > 3): langkah pra-reload
        // ada di belakang, jadi Back diizinkan.
        const hist = outerHistRef.current;
        const base = hist.entries[0];
        const live = readLiveTarget(activeId, frame);
        const atBase =
          hist.index === 0 &&
          !!base &&
          !!live &&
          live.kind === base.kind &&
          live.host === base.host &&
          samePath(live.path, base.path);
        if (atBase && baseLenRef.current <= 3) return;
      }
      cw.history.back();
    } catch {
      showToast("Tidak bisa kembali dari halaman ini");
    }
  }, [activeId, showToast, readLiveTarget]);
  const goIframeForward = useCallback(() => {
    const frame = iframeRefs.current[activeId] ?? null;
    try {
      const cw = frame?.contentWindow;
      if (!cw) return;
      cw.history.forward();
    } catch {
      showToast("Tidak bisa maju dari halaman ini");
    }
  }, [activeId, showToast]);

  /* SHORTCUT-MAP: awal — toggle "Situs desktop" sebagai useCallback
     bernama, diekstrak VERBATIM dari onClick inline item menu (dulu
     app/page.tsx:4236-4307) supaya shortcut Ctrl+Alt+D memanggil fungsi
     yang sama persis dengan klik menu. Perilaku tidak berubah: rewrite
     `src` semua tab (halaman live, mode baru), toast, lalu sinkronkan
     state. Satu-satunya penyesuaian: `next` dibaca dari desktopModeRef
     (bukan state `desktopMode`) supaya callback stabil dan bisa dipakai
     dari dispatcher shortcut yang memakai ref-mirror. setMenuOpen tetap
     urusan pemanggil (klik menu menutup menu; shortcut sudah menutupnya
     di runShortcut). */
  const toggleDesktopMode = useCallback(() => {
    // P1-7: menu tetap menutup (ala Chrome), tapi status toggle
    // langsung terlihat lewat toast + badge DESKTOP persisten.
    const next = !desktopModeRef.current;
    // FIX-HISTORY-BACK + B2.1: with `src` decoupled from `path`,
    // the toggle must rewrite every tab's `src` itself
    // (same page, new ?__pijar_desktop) — the param change
    // is what makes the iframe reload with the new mode.
    // B2.1: URL TIDAK PERNAH dibangun dari tab.path yang bisa
    // basi. Untuk tiap tab, baca lokasi LIVE dari contentWindow
    // (seperti reloadActive): bila ada, reload halaman live
    // itu dengan mode baru dan segarkan path tab; bila iframe
    // belum termuat (about:blank), path tab adalah target yang
    // diminta — aman dipakai; bila lokasi tidak bisa dibaca
    // (cross-origin), JANGAN sentuh src tab itu sama sekali.
    setTabs((prev) =>
      prev.map((t) => {
        let live: Target | null = null;
        let unreadable = false;
        try {
          const frame = iframeRefs.current[t.id];
          const loc = frame?.contentWindow?.location ?? null;
          if (loc && loc.href !== "about:blank") {
            // t.path adalah konteks untuk pemetaan exam-strip:
            // lokasi live /cbt/... dipetakan kembali ke relay
            // /pijar-api/exam/cbt/... — toggle me-reload relay,
            // bukan path hasil-strip.
            live = parseRelayLocation(loc.pathname, loc.search, loc.hash, t.path);
          }
        } catch {
          unreadable = true;
        }
        if (unreadable) return t;
        const target: Target = live ?? {
          kind: t.kind,
          host: t.host,
          path: t.path,
        };
        return {
          ...t,
          kind: target.kind,
          host: target.host,
          path: target.path,
          src: iframeSrc(target, next),
        };
      }),
    );
    showToast(next ? "Mode desktop aktif" : "Mode desktop nonaktif");
    // TOGGLE-FIX (2 Des 2026): sinkronkan state dengan toggle.
    // Tanpa ini, `desktopMode` tetap bernilai lama: badge
    // DESKTOP / aria-pressed tidak berubah, dan cap tab baru
    // (desktopStampRef, disinkron dari `desktopMode` di
    // openNewTab/navigateActive/dll.) tetap memakai mode lama.
    // Tidak ada efek yang menulis ulang `src` saat `desktopMode`
    // berubah (hanya mirror desktopModeRef + persist + re-register
    // listener), jadi ini tidak memicu reload ganda — reload
    // tab di atas (batch-1) tetap satu-satunya reload.
    setDesktopMode(next);
  }, [showToast]);
  /* SHORTCUT-MAP: akhir */

  // Hide / restore the whole Chrome-like UI. The iframes stay mounted (and
  // their sessions alive) — only the toolbar collapses via CSS and a small
  // floating button appears to bring it back. Escape restores it too.
  const hideChrome = useCallback(() => {
    setMenuOpen(false);
    setSwitcherOpen(false);
    setChromeHidden(true);
  }, []);
  const restoreChrome = useCallback(() => setChromeHidden(false), []);

  /* LAYAR PENUH (menu ⋮): status fullscreen dokumen, disinkronkan dari
     event fullscreenchange supaya label menu tetap benar bila user
     keluar lewat Esc / F11 browser. Fullscreen API di documentElement
     (bukan iframe) — seluruh web yang memenuhi layar. Tidak ada pintasan
     keyboard baru: menu ini satu-satunya kontrolnya, supaya peta
     shortcut + blocklist shim tidak berubah. */
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => {
    const onFsChange = () =>
      setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFsChange);
    return () =>
      document.removeEventListener("fullscreenchange", onFsChange);
  }, []);
  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (!document.fullscreenEnabled) {
        // ITEM 4 R2: lingkungan (mis. browser cloud/tertanam) tidak
        // mengizinkan Fullscreen API sama sekali — requestFullscreen
        // pasti reject di sana. Bedakan pesannya supaya tidak terkesan
        // klik user yang gagal: ini batas lingkungan, bukan bug.
        showToast("Browser ini tidak mengizinkan layar penuh");
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch (e) {
      // ITEM 4 R2: toast lama menelan DOMException (name/message)
      // sehingga penyebab gagal di browser cloud 3 Des tidak pernah
      // terekam. Simpan alasan persis di window supaya pemeriksaan
      // live berikutnya bisa membacanya via evaluate.
      try {
        (
          window as unknown as {
            __pijarFsLastError?: { name: string; message: string };
          }
        ).__pijarFsLastError =
          e instanceof Error
            ? { name: e.name, message: e.message }
            : { name: "UnknownError", message: String(e) };
      } catch {
        /* abaikan — pencatatan gagal tidak boleh menutupi toast */
      }
      showToast("Layar penuh tidak bisa diaktifkan di sini");
    }
    setMenuOpen(false);
  }, [showToast]);

  useEffect(() => {
    if (!chromeHidden) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      // Rantai prioritas Esc (§4.3 peta): sheet / panel pintasan /
      // vault menutup DULU — jangan tampilkan Chrome di tekanan yang
      // sama (TEMUAN 1 item 6, Des 2026: Esc#1 dulu selalu restore
      // Chrome sementara vault tetap terbuka).
      // AKAR MASALAH (terbukti via trace listener): setState di
      // listener ini memicu flush React sinkron DI TENGAH dispatch
      // keydown — cleanup effect lalu menghapus listener Esc vault
      // sebelum gilirannya, jadi vault tidak pernah tertutup di Esc#1.
      // Dengan skip di sini (tanpa setState), tidak ada flush dan
      // listener vault jalan normal: Esc#1 tutup vault (Chrome tetap
      // hidden), Esc#2 tampilkan Chrome. Cek via ref (closure efek
      // ini hanya di-re-register saat chromeHidden berubah).
      if (
        gsheetRef.current ||
        shortcutsOpenRef.current ||
        menuOpenRef.current ||
        vaultOpenRef.current
      )
        return;
      setChromeHidden(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chromeHidden]);

  // Re-send the desktop-mode choice to the iframe on every (re)load so the
  // shim can remember it for later SPA navigations in the same iframe.
  const notifyDesktopMode = useCallback(
    (frame: HTMLIFrameElement | null) => {
      try {
        frame?.contentWindow?.postMessage(
          { type: "pijar-desktop-mode", desktop: desktopMode },
          // G-09: target origin eksplisit (same-origin) — jangan "*".
          window.location.origin,
        );
      } catch {
        // postMessage to the same-origin iframe does not throw usefully.
      }
    },
    [desktopMode],
  );

  // Kirim mode desktop ke SEMUA iframe yang ter-mount (tanpa reload):
  // shim menyimpan ke sessionStorage (lihat lib/bridge-shim.ts §8) supaya
  // navigasi / load dokumen berikutnya di tiap tab memakai mode yang benar.
  // Dipanggil saat toggle — menggantikan reload paksa semua tab.
  const broadcastDesktopMode = useCallback((next: boolean) => {
    for (const frame of Object.values(iframeRefs.current)) {
      try {
        frame?.contentWindow?.postMessage(
          { type: "pijar-desktop-mode", desktop: next },
          "*",
        );
      } catch {
        // Iframe sedang unload — abaikan.
      }
    }
  }, []);

  const openNewTab = useCallback(() => {
    // Tab baru = dokumen baru: cap mode saat ini ke URL-nya.
    desktopStampRef.current = desktopMode;
    // A stage belongs to the previous tab's draft — it is stale now.
    dropStaged("new-tab-opened");
    const tab = newTab(LOGIN_PATH, "pijar", "", desktopStampRef.current);
    setTabs((prev) => [...prev, tab]);
    setWarmId(activeId);
    setActiveId(tab.id);
    setMenuOpen(false);
    setSwitcherOpen(false);
    // The new tab is for typing any link: focus the address bar right away.
    // Synchronous (inside the click handler, not a timer): iOS Safari only
    // shows the keyboard for a focus() that runs in the user gesture. The
    // input element itself is shared across tabs, so it already exists.
    addrInputRef.current?.focus();
    addrInputRef.current?.select();
  }, [activeId, desktopMode, dropStaged]);

  const closeTab = useCallback(
    (id: string) => {
      if (id === activeId || id === warmId) setWarmId(null);
      // Instant prefetch: staged tabs are hidden from the switcher, so
      // close counts visible tabs only; closing also drops any stage
      // (next only contains visible tabs).
      const visible = tabs.filter((t) => !t.staged);
      if (visible.length <= 1) {
        // Tab pengganti = dokumen baru: cap mode saat ini ke URL-nya.
        desktopStampRef.current = desktopMode;
        const fresh = newTab(LOGIN_PATH, "pijar", "", desktopStampRef.current);
        setTabs([fresh]);
        setActiveId(fresh.id);
        return;
      }
      const idx = visible.findIndex((t) => t.id === id);
      const next = visible.filter((t) => t.id !== id);
      setTabs(next);
      if (id === activeId) {
        const fallback = next[Math.max(0, idx - 1)] ?? next[0];
        activateTab(fallback.id);
      }
    },
    [tabs, activeId, warmId, desktopMode, activateTab],
  );

  // "Real" URL for copy / open-in-browser: displayAddress already maps
  // relay paths back to their upstream host (exam.pijarsekolah.id, ...).
  const realUrl = `https://${displayAddress(activeTab)}`;
  // B2.5: tab aktif yang iframenya cross-origin (sync gagal beruntun).
  const isOutsideWeb = !!outsideWebIds[activeTab.id];
  // G-01: tab aktif baru saja dikembalikan ke dalam web oleh pemulihan otomatis.
  const wasReturnedToWeb = !!returnedToWeb[activeTab.id];

  /* BUKA-DI-BROWSER DARI IFRAME (Ctrl+Alt+O): shim membuka alamat asli
     langsung di dalam handler keydown-nya (gestur frame iframe — lihat
     lib/bridge-shim.ts __shortcutBridge), karena window.open yang
     dipanggil parent dari handler postMessage berjalan di luar user
     gesture parent sehingga bisa diblokir browser. Supaya shim tahu URL-nya, parent
     mengirim {type:"pijar-real-url", url} ke semua iframe setiap kali
     realUrl berubah (efek di bawah) + ke tiap iframe saat load
     (notifyRealUrl di onLoad — dokumen baru kehilangan __realUrl shim
     meski realUrl tidak berubah, mis. reload halaman yang sama).
     Target origin eksplisit (same-origin, seperti notifyDesktopMode) —
     hanya iframe relay aplikasi sendiri yang menerima URL ini. */
  const notifyRealUrl = useCallback(
    (frame: HTMLIFrameElement | null) => {
      try {
        frame?.contentWindow?.postMessage(
          { type: "pijar-real-url", url: realUrl },
          window.location.origin,
        );
      } catch {
        // postMessage to the same-origin iframe does not throw usefully.
      }
    },
    [realUrl],
  );
  useEffect(() => {
    for (const frame of Object.values(iframeRefs.current)) {
      notifyRealUrl(frame);
    }
  }, [realUrl, notifyRealUrl]);

  /** INSTANT-PAINT: skeleton tampil selama kunci load tab aktif belum
   *  terkonfirmasi siap (lihat checkContentReady). */
  const activeLoadKey = `${activeTab.id}:${activeTab.reloadKey}`;
  const activeReady = readyByTab[activeTab.id] === activeLoadKey;

  const copyAddress = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(realUrl);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = realUrl;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    showToast("Alamat disalin");
    setMenuOpen(false);
  }, [realUrl, showToast]);

  /* SHORTCUT-MAP: awal — dispatcher SATU PINTU untuk semua shortcut web.
     Dipanggil dari dua tempat: (1) listener keydown parent di atas
     (fokus di UI parent), (2) handler postMessage "pijar-shortcut" dari
     shim (fokus di dalam iframe — lihat lib/bridge-shim.ts). Keduanya
     memicu handler yang sama persis, jadi perilaku shortcut identik dari
     mana pun ditekan. Fungsi biasa (bukan useCallback) yang dibuat ulang
     tiap render dan dicerminkan ke runShortcutRef — closure-nya selalu
     membaca state terbaru (chromeHidden, vaultOpen, activeId, realUrl).
     Mengembalikan true bila kombinasi dikenali + dijalankan, false bila
     tidak (pemanggil lalu membiarkan event lewat ke handler lain).
     Combo: huruf kecil "n/r/d/t/g/h/c/o/b/l/p/w/m" (Ctrl+Alt+<huruf>),
     "vault" (Ctrl+Shift+F dari shim — listener parent-nya sendiri yang
     menangani bila fokus di parent), "esc" (rantai prioritas §4.3 peta:
     sheet → panel pintasan → menu → vault → tampilkan Chrome). */
  const runShortcut = (combo: string): boolean => {
    if (combo === "esc") {
      if (gsheet) {
        setGsheet(null);
        return true;
      }
      if (shortcutsOpen) {
        setShortcutsOpen(false);
        return true;
      }
      // Menu utama TIDAK ada di rantai ini sebelumnya — Esc saat menu
      // terbuka jadi no-op (tes live 3 Des 20:22-20:47). Menu menutup
      // di sini, sebelum vault / tampilkan Chrome (menu dan vault
      // tidak pernah terbuka bersamaan: membuka vault menutup menu).
      if (menuOpen) {
        setMenuOpen(false);
        return true;
      }
      if (vaultOpen) {
        // Dari shim (fokus di iframe) listener Esc vault sendiri tidak
        // jalan — tutup popup langsung. Dari parent, cabang ini tidak
        // pernah tercapai: listener keydown di atas hanya mendelegasikan
        // Esc bila sheet/panel terbuka, jadi urutan pratinjau-dulu-baru-
        // popup milik file-vault tetap berlaku di sana.
        setVaultOpen(false);
        return true;
      }
      if (chromeHidden) {
        restoreChrome();
        return true;
      }
      return false;
    }
    if (combo === "vault") {
      setMenuOpen(false);
      setVaultOpen((v) => !v);
      return true;
    }
    const actions: Record<string, () => void> = {
      n: () => openNewTab(),
      r: () => reloadActive(),
      d: () => toggleDesktopMode(),
      t: () => togglePageTranslate(),
      g: () => toggleOcrTranslate(),
      h: () => (chromeHidden ? restoreChrome() : hideChrome()),
      c: () => copyAddress(),
      o: () => window.open(realUrl, "_blank", "noopener"),
      b: () => navigateActive(LOGIN_PATH),
      l: () => {
        addrInputRef.current?.focus();
        addrInputRef.current?.select();
      },
      p: () => setSwitcherOpen(true),
      w: () => closeTab(activeId),
      m: () => setMenuOpen((v) => !v),
    };
    const run = actions[combo];
    if (!run) return false;
    // Seperti File Saya: tutup menu dulu — kecuali 'm' yang memang
    // me-toggle menu itu sendiri.
    if (combo !== "m") setMenuOpen(false);
    run();
    return true;
  };
  // Cerminkan dispatcher terbaru ke ref tiap render (tanpa dep array —
  // sengaja jalan setiap render, seperti pola ref-mirror lain di file ini).
  useEffect(() => {
    runShortcutRef.current = runShortcut;
  });
  /* SHORTCUT-MAP: akhir */

  return (
    <div
      className={`chrome${chromeHidden ? " chrome-hidden" : ""}${desktopMode ? " desktop-scaled" : ""}${menuOpen ? " menu-open" : ""}`}
    >
      <div className="toolbar">
        <button
          className="icon-btn"
          type="button"
          aria-label="Kembali ke halaman sebelumnya"
          title="Kembali"
          data-testid="iframe-back"
          onClick={goIframeBack}
        >
          <IconBack />
        </button>
        <button
          className="icon-btn"
          type="button"
          aria-label="Maju ke halaman berikutnya"
          title="Maju"
          data-testid="iframe-forward"
          onClick={goIframeForward}
        >
          <IconForward />
        </button>
        <button
          className="icon-btn"
          type="button"
          aria-label="Beranda — kembali ke halaman login"
          title="Beranda"
          onClick={() => navigateActive(LOGIN_PATH)}
        >
          <IconHome />
        </button>

        {/* REBRAND-V2: brand resmi Pijar di toolbar — mark resmi Pijar
            (frame favicon resmi) + nama "Pijar Sekolah" di samping logo,
            "Sekolah" oranye #F69421 seperti wordmark resmi Pijar
            (lockup "pijar" putih/biru + "sekolah" oranye di header
            Pijar asli). Klik → kembali ke halaman login (sama seperti
            tombol Beranda). */}
        <button
          className="brand"
          type="button"
          aria-label="Pijar Sekolah — kembali ke halaman login"
          title="Pijar Sekolah"
          onClick={() => navigateActive(LOGIN_PATH)}
        >
          <img
            className="brand-logo"
            src="/pijar-logo.png"
            alt=""
            width={26}
            height={26}
          />
          <span className="brand-name">
            Pijar <span className="brand-sekolah">Sekolah</span>
          </span>
        </button>

        {/* FIX-ADDRBAR-229: address bar adalah <form> — tombol Go keyboard
            virtual Android memicu onSubmit apa pun key/keyCode-nya, tidak
            lagi bergantung pada keydown Enter (lihat submitAddress). */}
        <form className="addr-pill" onSubmit={submitAddress}>
          <span className="addr-lock" aria-hidden="true">
            <IconLock />
          </span>
          <input
            className="addr-input"
            type="text"
            value={addrDraft}
            aria-label="Alamat"
            placeholder="Cari atau ketik alamat web"
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            inputMode="url"
            enterKeyHint="go"
            ref={addrInputRef}
            onFocus={(e) => {
              addrFocused.current = true;
              e.target.select();
            }}
            onBlur={(e) => {
              addrFocused.current = false;
              // FIX-ADDRBAR-229: fokus pindah ke tombol Go di pill yang
              // sama (Tab / ketuk) BUKAN ditinggalkan — jangan reset draft
              // sebelum submit sempat membacanya (klik tombol mem-blur
              // input; tanpa guard ini draft sudah kembali ke alamat tab
              // lama saat onSubmit jalan).
              const rt = e.relatedTarget as HTMLElement | null;
              if (rt && rt.closest("form.addr-pill")) return;
              addrDraftUserEditedRef.current = false;
              setAddrDraft(displayAddress(activeTab));
            }}
            onChange={(e) => {
              setAddrDraft(e.target.value);
              // Draft ketikan user — jangan biarkan sinkronisasi pill
              // menimpanya saat redirect tab background (lihat effect di atas).
              addrDraftUserEditedRef.current =
                e.target.value !== displayAddress(activeTab);
              // Instant prefetch: stage the typed target in a hidden tab
              // (debounced inside scheduleStage).
              scheduleStage(e.target.value);
            }}
            onKeyDown={(e) => {
              // Enter TIDAK lagi ditangani di sini — submit form sudah
              // memicunya (dan menangani Enter 2x = navigateActive ganda
              // + reloadKey naik 2x). Sisakan Escape.
              if (e.key === "Escape") {
                (e.target as HTMLInputElement).blur();
              }
            }}
          />
          {navInFlight &&
            navInFlight.tabId === activeId &&
            Date.now() - navInFlight.at < PENDING_NAV_IN_FLIGHT_MS && (
              <span
                className="addr-loading"
                data-testid="addr-loading"
                aria-label="Memuat halaman"
                title="Memuat halaman…"
              />
            )}
          <button
            className="addr-go"
            type="submit"
            aria-label="Buka alamat"
            title="Buka alamat"
            // FIX-ADDRBAR-229: mousedown pada tombol tidak boleh mem-blur
            // input (blur me-reset draft ke alamat tab lama sebelum submit
            // sempat membaca nilai DOM) — fokus tetap di input, klik tetap
            // memicu submit form.
            onMouseDown={(e) => e.preventDefault()}
          >
            Go
          </button>
          {desktopMode && <span className="desktop-badge">DESKTOP</span>}
          {isOutsideWeb && (
            <span
              title="Halaman ini lolos ke luar web — alamat di atas mungkin bukan halaman yang sedang tampil"
              style={{
                flexShrink: 0,
                fontSize: 10,
                fontWeight: 700,
                letterSpacing: ".04em",
                color: "#7c2d12",
                background: "#fdba74",
                border: "1px solid #ea580c",
                borderRadius: 999,
                padding: "2px 7px",
                whiteSpace: "nowrap",
              }}
            >
              DI LUAR WEB
            </span>
          )}
          {wasReturnedToWeb && (
            <span
              title="Halaman ini lolos ke luar web dan sudah dikembalikan ke dalam web"
              data-testid="returned-to-web"
              style={{
                flexShrink: 0,
                fontSize: 10,
                fontWeight: 700,
                letterSpacing: ".04em",
                color: "#14532d",
                background: "#86efac",
                border: "1px solid #16a34a",
                borderRadius: 999,
                padding: "2px 7px",
                whiteSpace: "nowrap",
              }}
            >
              DIKEMBALIKAN KE WEB
            </span>
          )}
        </form>

        <button
          className="icon-btn"
          type="button"
          aria-label="Muat ulang"
          title="Muat ulang"
          onClick={reloadActive}
        >
          <IconReload />
        </button>

        <button
          className="icon-btn tab-count"
          type="button"
          aria-label={`Pengalih tab — ${visibleTabs.length} tab terbuka`}
          title={`${visibleTabs.length} tab`}
          onClick={() => setSwitcherOpen(true)}
        >
          <IconTabs />
          <span className="badge-num">{visibleTabs.length}</span>
        </button>

        <button
          className="icon-btn"
          type="button"
          aria-label="Menu"
          title="Menu"
          data-testid="menu-toggle"
          onClick={() => setMenuOpen((v) => !v)}
        >
          <IconDots />
        </button>
      </div>

      <div className="content-scroll" ref={scrollRef}>
        {/* Mode desktop: seluruh halaman 1280px diperkecil (transform scale)
            agar pas satu lebar layar seperti "Situs desktop" Chrome di HP.
            Stage tepat seukuran area terlihat (tak ada scroll luar); frame di
            dalamnya setinggi area-terlihat/scale — dokumen yang lebih tinggi
            scroll secara internal di dalam iframe. */}
        <div
          className="scale-stage"
          style={
            desktopMode && measured
              ? {
                  // Sebelum pengukuran pertama (viewportWidth 0) jangan
                  // tulis lebar 1280px: CSS (.desktop-scaled .scale-stage)
                  // memberi width:100% supaya paint pra-hidrasi tidak
                  // melebar; setelah terukur, lebar inline = lebar viewport.
                  width:
                    viewportWidth > 0
                      ? Math.round(desktopLayoutWidth * desktopScale)
                      : undefined,
                  height: viewportHeight || undefined,
                }
              : undefined
          }
        >
          <div
            className={`content-frame${desktopMode ? " content-frame-scaled" : ""}`}
            style={{
              width: desktopMode ? desktopLayoutWidth : MOBILE_WIDTH,
              maxWidth: desktopMode ? "none" : "100%",
              height: measured ? desktopLayoutHeight : undefined,
              transform:
                desktopMode && measured && desktopScale < 1
                  ? `scale(${desktopScale})`
                  : undefined,
            }}
          >
            {tabs.map((tab) => (
              <iframe
                key={`${tab.id}:${tab.reloadKey}`}
                ref={(el) => {
                  iframeRefs.current[tab.id] = el;
                }}
                // FIX-HISTORY-BACK: the rendered src is the tab's stored
                // `src`, NOT iframeSrc(tab) recomputed from `path` — the
                // iframe is only ever (re)navigated by the parent when
                // the user asks for a navigation (see the Tab type).
                // Instant prefetch: a deferred (restored background) tab
                // renders without src until warmed (idle / hover /
                // activation) — tabs stay mounted, as before.
                src={tab.deferred ? undefined : tab.src}
                title={titleFor(tab)}
                /* allowFullScreen: needed so generic (non-exam) pages can
                   really go fullscreen (option (c) gate B0/B2). Safe now
                   that option (c) holds native requestFullscreen on exam
                   pages in the shim — an exam page can no longer enter
                   real fullscreen, so this attribute cannot reopen the
                   360px resize-poll hole. Added 1 Des 2026 (verify-from-zero). */
                allowFullScreen
                onLoad={(e) => {
                  const frame = e.currentTarget;
                  // Instant prefetch: a staged tab's document is ready.
                  if (isStagedKey(tab.src)) {
                    recordPrefetchEvent("ready", tab.src);
                  }
                  notifyDesktopMode(frame);
                  notifyRealUrl(frame);
                  // TERJEMAH HALAMAN: shim hidup per-dokumen — dokumen
                  // baru (navigasi penuh / reload) kehilangan status
                  // terjemah. Bila tab ini masih terjemah-aktif, kumpulkan
                  // ulang dari dokumen baru (pola notifyDesktopMode).
                  // FIX2 (item 3): load event yang TERLAMBAT dari dokumen
                  // yang SAMA (picu terjemah <1 dtk sesudah h1, halaman
                  // belum selesai dimuat) JANGAN memicu collect susulan:
                  // run sudah jalan untuk dokumen ini, dan collect susulan
                  // menaikkan trGenRef (runner jadi stale + mati
                  // diam-diam) lalu timeoutnya bisa mematikan mode
                  // (terbukti probe fix2-early: gap null 133 dtk).
                  // Lewati bila run/collect/stream masih aktif DAN
                  // dokumennya sama (contentDocument identik). Dokumen
                  // BARU (navigasi penuh — contentDocument berganti)
                  // tetap collect ulang seperti semula.
                  if (trPageRef.current[tab.id]?.enabled) {
                    const knownDoc = trCollectDocRef.current.get(tab.id);
                    const sameDoc =
                      !!knownDoc &&
                      !!frame.contentDocument &&
                      knownDoc === frame.contentDocument;
                    const runActive =
                      trRunnerActiveRef.current.has(tab.id) ||
                      trPendingRef.current?.tabId === tab.id ||
                      trStreamRef.current.has(tab.id);
                    if (!(sameDoc && runActive)) {
                      // G2-FIX (4 Des 2026): dokumen BARU — toast dari
                      // dokumen lama tidak boleh menyeberangi batas
                      // ini (mekanisme A juga lewat navigasi, bukan
                      // hanya tombol Muat ulang; dan menutup ronde
                      // gelandangan yang sempat menembak toast sukses
                      // sebelum collect baru menaikkan gen). Hanya
                      // sembunyikan bila yang tampil MEMUNGKINKAN toast
                      // akhir terjemah (tercatat <6 dtk lalu = masa
                      // tampilnya) atau toast progres run lama yang
                      // masih jalan (runner/stream aktif): toast sticky
                      // "Menerjemahkan halaman…" dari toggle saat
                      // collect masih pending TIDAK disentuh.
                      if (
                        Date.now() - trFinalToastAtRef.current < 6000 ||
                        trRunnerActiveRef.current.has(tab.id) ||
                        trStreamRef.current.has(tab.id)
                      )
                        hideToast();
                      setTrPageEntry(tab.id, { done: 0, total: 0 });
                      requestPageTranslateCollect(tab.id, frame);
                    }
                  }
                  // R2-ITEM3 (3b): navigasi penuh (dokumen BERGANTI) =
                  // panel OCR milik dokumen lama basi — tutup + buang
                  // isinya SEBELUM re-kick. Load TERLAMBAT dari dokumen
                  // yang SAMA (collect sudah dikirim untuk dokumen ini —
                  // pola FIX2 trCollectDocRef) bukan navigasi: panel
                  // dipertahankan.
                  {
                    const ocrKnownDoc = trOcrDocRef.current.get(tab.id);
                    if (
                      !!ocrKnownDoc &&
                      !!frame.contentDocument &&
                      ocrKnownDoc !== frame.contentDocument
                    ) {
                      clearOcrPanelOnNav(tab.id);
                    }
                  }
                  // TERJEMAH GAMBAR (OCR): dokumen baru kehilangan overlay
                  // shim; bila tombol OCR manual menyala, jalankan lagi
                  // OCR saja (diam-diam). Dedupe parent dibersihkan supaya
                  // hasil cache shim tidak dibuang sebagai "sudah".
                  if (trOcrRef.current[tab.id]?.enabled === true) {
                    trOcrDoneRef.current.delete(tab.id);
                    requestOcrCollect(tab.id, frame, { quiet: true });
                  }
                  // (a) di atas: navigasi penuh tersinkron saat commit.
                  syncTabFromFrame(tab.id, frame);
                  // INSTANT-PAINT: load pertama untuk kunci ini hanya
                  // mencatat waktu (skeleton dilepas oleh poll saat
                  // konten terkonfirmasi). Load BERIKUTNYA dengan kunci
                  // yang sama = navigasi penuh di dalam iframe (klik
                  // link MPA, atau navigasi address bar) — dokumen lama
                  // sudah tidak berlaku, jadi hapus tanda siap supaya
                  // skeleton tampil sampai dokumen baru terkonfirmasi.
                  // Reload (reloadKey) sudah membuat kunci baru, jadi
                  // tidak kena jalur ini.
                  const key = `${tab.id}:${tab.reloadKey}`;
                  loadedAtRef.current[key] = Date.now();
                  if (seenLoadRef.current.has(key)) {
                    setReadyByTab((prev) => {
                      if (prev[tab.id] !== key) return prev;
                      const next = { ...prev };
                      delete next[tab.id];
                      return next;
                    });
                  } else {
                    seenLoadRef.current.add(key);
                  }
                }}
                /* Instant tab switch: tab aktif tampil; tab "hangat"
                   (terakhir aktif) disembunyikan lewat class .tab-inactive
                   (visibility:hidden + absolute, lihat globals.css) —
                   BUKAN display:none, supaya lapis render iframe tetap
                   hidup dan pindah tab tidak me-raster ulang. Tab
                   non-aktif lainnya .tab-cold (display:none seperti dulu)
                   supaya tidak membebani CPU/GPU tab aktif. */
                className={
                  tab.id === activeTab.id
                    ? undefined
                    : tab.id === warmId
                      ? "tab-inactive"
                      : "tab-cold"
                }
                aria-hidden={tab.id === activeTab.id ? undefined : true}
              />
            ))}
            {/* INSTANT-PAINT: bentuk halaman langsung tampil tanpa
                spinner selagi iframe memuat — kartu login Pijar untuk
                tab Pijar, kolom artikel generik untuk tab web. Statis
                (tanpa animasi), pointer-events:none, dilepas begitu
                konten nyata terkonfirmasi (lihat checkContentReady). */}
            {!activeReady && (
              <div
                className="instant-skeleton"
                aria-hidden="true"
                data-testid="instant-skeleton"
              >
                {activeTab.kind === "web" ? (
                  <div className="sk-web">
                    <div className="sk-web-title" />
                    <div className="sk-line" />
                    <div className="sk-line" />
                    <div className="sk-line short" />
                    <div className="sk-line" />
                    <div className="sk-line short" />
                  </div>
                ) : (
                  <div className="sk-login">
                    <div className="sk-card">
                      <div className="sk-title" />
                      <div className="sk-field" />
                      <div className="sk-field" />
                      <div className="sk-row">
                        <div className="sk-mini" />
                        <div className="sk-mini" />
                      </div>
                      <div className="sk-btn" />
                      <div className="sk-div" />
                      <div className="sk-btn sk-btn-sso" />
                      <div className="sk-btn sk-btn-sso" />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {switcherOpen && (
        <div className="overlay" onClick={() => setSwitcherOpen(false)}>
          <div className="panel" onClick={(e) => e.stopPropagation()}>
            <h2>{visibleTabs.length} Tab</h2>
            {visibleTabs.map((tab) => (
              <div
                key={tab.id}
                className={`panel-row${tab.id === activeTab.id ? " active" : ""}`}
                role="button"
                tabIndex={0}
                // Instant prefetch: hovering / focusing a row warms that
                // tab immediately (deferred restored tabs).
                onMouseEnter={() => warmTab(tab.id)}
                onFocus={() => warmTab(tab.id)}
                onClick={() => {
                  setWarmId(activeId);
                  activateTab(tab.id);
                  setSwitcherOpen(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    setWarmId(activeId);
                    activateTab(tab.id);
                    setSwitcherOpen(false);
                  }
                }}
              >
                <div className="row-main">
                  <div className="row-title">{titleFor(tab)}</div>
                  <div className="row-sub">{displayAddress(tab)}</div>
                </div>
                <button
                  className="row-close"
                  type="button"
                  aria-label={`Tutup tab ${titleFor(tab)}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                >
                  ×
                </button>
              </div>
            ))}
            <button className="menu-item" type="button" onClick={openNewTab}>
              <IconPlus /> Tab baru
            </button>
          </div>
        </div>
      )}

      {menuOpen && (
        <div className="overlay" onClick={() => setMenuOpen(false)}>
          <div className="panel" onClick={(e) => e.stopPropagation()}>
            <button className="menu-item" type="button" onClick={openNewTab}>
              <IconPlus /> Tab baru
              <span className="fv-menu-hint">Ctrl+Alt+N</span>
            </button>
            <button
              className="menu-item"
              type="button"
              onClick={() => {
                reloadActive();
                setMenuOpen(false);
              }}
            >
              <IconReload /> Muat ulang
              <span className="fv-menu-hint">Ctrl+Alt+R</span>
            </button>
            <button
              className="menu-item"
              type="button"
              aria-pressed={desktopMode}
              data-testid="desktop-mode-toggle"
              onClick={() => {
                // SHORTCUT-MAP: logika toggle dipindah ke useCallback
                // toggleDesktopMode (di atas) supaya shortcut Ctrl+Alt+D
                // memanggil fungsi yang sama persis.
                toggleDesktopMode();
                setMenuOpen(false);
              }}
            >
              <IconDesktop /> Situs desktop
              <span
                className={`menu-check${desktopMode ? " checked" : ""}`}
                aria-hidden="true"
              >
                {desktopMode ? "✓" : ""}
              </span>
              <span className="fv-menu-hint">Ctrl+Alt+D</span>
            </button>
            <button
              className="menu-item"
              type="button"
              aria-pressed={trPage[activeTab.id]?.enabled === true}
              data-testid="translate-page-toggle"
              onClick={() => {
                togglePageTranslate();
                setMenuOpen(false);
              }}
            >
              <IconTranslate /> Terjemah halaman
              <span
                className={`menu-check${trPage[activeTab.id]?.enabled ? " checked" : ""}`}
                aria-hidden="true"
              >
                {trPage[activeTab.id]?.enabled ? "✓" : ""}
              </span>
              <span className="fv-menu-hint">Ctrl+Alt+T</span>
            </button>
            <button
              className="menu-item"
              type="button"
              aria-pressed={
                trOcr[activeTab.id]?.suppressed !== true &&
                (trOcr[activeTab.id]?.enabled === true ||
                  trPage[activeTab.id]?.enabled === true)
              }
              data-testid="translate-ocr-toggle"
              onClick={() => {
                toggleOcrTranslate();
                setMenuOpen(false);
              }}
            >
              <IconTranslate /> Terjemah gambar (OCR)
              <span
                className={`menu-check${
                  trOcr[activeTab.id]?.suppressed !== true &&
                  (trOcr[activeTab.id]?.enabled === true ||
                    trPage[activeTab.id]?.enabled === true)
                    ? " checked"
                    : ""
                }`}
                aria-hidden="true"
              >
                {trOcr[activeTab.id]?.suppressed !== true &&
                (trOcr[activeTab.id]?.enabled === true ||
                  trPage[activeTab.id]?.enabled === true)
                  ? "✓"
                  : ""}
              </span>
              <span className="fv-menu-hint">Ctrl+Alt+G</span>
            </button>
            <div className="menu-sep" />
            {/* FILE-VAULT: awal — item menu "File Saya" (sesudah separator
                item "Terjemah halaman", tidak menyentuh item/logika OCR) */}
            <button
              className="menu-item"
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setVaultOpen(true);
              }}
            >
              <IconFolder /> File Saya
              <span className="fv-menu-hint">Ctrl+Shift+F</span>
            </button>
            {/* FILE-VAULT: akhir */}
            <button className="menu-item" type="button" onClick={copyAddress}>
              <IconCopy /> Salin alamat
              <span className="fv-menu-hint">Ctrl+Alt+C</span>
            </button>
            <button
              className="menu-item"
              type="button"
              onClick={() => {
                window.open(realUrl, "_blank", "noopener");
                setMenuOpen(false);
              }}
            >
              <IconOpen /> Buka di browser
              <span className="fv-menu-hint">Ctrl+Alt+O</span>
            </button>
            <button
              className="menu-item"
              type="button"
              data-testid="chrome-hide-toggle"
              onClick={hideChrome}
            >
              <IconExpand /> Sembunyikan tampilan Chrome
              <span className="fv-menu-hint">Ctrl+Alt+H</span>
            </button>
            <button
              className="menu-item"
              type="button"
              aria-pressed={isFullscreen}
              data-testid="fullscreen-toggle"
              onClick={toggleFullscreen}
            >
              <IconExpand /> Layar penuh
              <span
                className={`menu-check${isFullscreen ? " checked" : ""}`}
                aria-hidden="true"
              >
                {isFullscreen ? "✓" : ""}
              </span>
            </button>
            {/* SHORTCUT-MAP: awal — item menu "Pintasan keyboard": membuka
                panel daftar lengkap semua shortcut (ditutup dengan Esc /
                tombol Tutup di panel). */}
            <button
              className="menu-item"
              type="button"
              data-testid="shortcuts-menu-item"
              onClick={() => {
                setMenuOpen(false);
                setShortcutsOpen(true);
              }}
            >
              <IconKeyboard /> Pintasan keyboard
            </button>
            {/* SHORTCUT-MAP: akhir */}
            <div className="menu-sep" />
            <div className="menu-note">
              Halaman apa pun dibuka lewat server aplikasi ini agar bisa tampil
              di dalam halaman. Ketik alamat apa pun di tab baru untuk
              membukanya di sini.
            </div>
          </div>
        </div>
      )}

      {/* SHORTCUT-MAP: awal — panel daftar lengkap pintasan keyboard.
          Dibuka dari item menu "Pintasan keyboard". Ditutup dengan Esc
          (rantai prioritas di listener SHORTCUT-MAP), klik di luar panel,
          atau tombol Tutup. Panel memakai .overlay/.panel yang sama
          seperti menu ⋮ — tanpa CSS baru kecuali baris daftar (.sc-*)
          di app/globals.css. */}
      {shortcutsOpen && (
        <div className="overlay" onClick={() => setShortcutsOpen(false)}>
          <div
            className="panel"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Pintasan keyboard"
            data-testid="shortcuts-modal"
          >
            <h2>Pintasan keyboard</h2>
            <div className="sc-list">
              {[
                ["Ctrl+Alt+N", "Tab baru"],
                ["Ctrl+Alt+R", "Muat ulang tab aktif"],
                ["Ctrl+Alt+D", "Situs desktop (nyala/mati)"],
                ["Ctrl+Alt+T", "Terjemah halaman (nyala/mati)"],
                ["Ctrl+Alt+G", "Terjemah gambar / OCR (nyala/mati)"],
                ["Ctrl+Alt+H", "Sembunyikan / tampilkan Chrome"],
                ["Ctrl+Alt+C", "Salin alamat tab aktif"],
                ["Ctrl+Alt+O", "Buka alamat di browser"],
                ["Ctrl+Alt+B", "Beranda (kembali ke login)"],
                ["Ctrl+Alt+L", "Fokus address bar"],
                ["Ctrl+Alt+P", "Pengalih tab"],
                ["Ctrl+Alt+W", "Tutup tab aktif"],
                ["Ctrl+Alt+M", "Buka / tutup menu ini"],
                ["Ctrl+Shift+F", "File Saya (buka / tutup)"],
                ["Esc", "Tutup sheet / panel ini, tampilkan Chrome"],
              ].map(([keys, label]) => (
                <div className="sc-row" key={keys}>
                  <span className="sc-key">{keys}</span>
                  <span className="sc-desc">{label}</span>
                </div>
              ))}
            </div>
            <button
              className="menu-item"
              type="button"
              data-testid="shortcuts-close"
              onClick={() => setShortcutsOpen(false)}
            >
              Tutup
              <span className="fv-menu-hint">Esc</span>
            </button>
          </div>
        </div>
      )}
      {/* SHORTCUT-MAP: akhir */}

      {/* FILE-VAULT: awal — popup Simpanan File & Foto (komponen
          mengembalikan null saat tertutup, jadi aman dirender di sini) */}
      <FileVault open={vaultOpen} onClose={() => setVaultOpen(false)} />
      {/* FILE-VAULT: akhir */}

      {/* GOOGLE SELECTION-SEARCH — gelembung di dekat seleksi (seperti
          long-press di Chrome asli, lihat video referensi): "G Cari di
          Google" membuka bottom sheet, "Salin" menyalin teks terseleksi,
          "Terjemah" membuka sheet yang sama dalam mode terjemahan
          (POST /api/translate), "ChatGPT" menyalin soal lalu membuka
          ChatGPT sebagai jendela popup (bukan tab baru — lihat
          openChatGPT; tab-dalam-web terbukti tidak bisa kirim pesan).
          Diposisikan fixed dari
          placeSelBubble (sudah di-clamp). */}
      {selBubble && !gsheet && (
        <div
          className="gsel-bubble"
          ref={bubbleElRef}
          data-gsel
          data-testid="gsel-bubble"
          role="dialog"
          aria-label="Tindakan untuk teks yang dipilih"
          style={{ left: selBubble.x, top: selBubble.y }}
        >
          <button
            type="button"
            className="gsel-btn gsel-btn-google"
            data-testid="gsel-google"
            onClick={() => openGsheet(selBubble.text)}
          >
            <span className="gsel-g" aria-hidden="true">
              G
            </span>
            Cari di Google
          </button>
          <span className="gsel-sep" aria-hidden="true" />
          <button
            type="button"
            className="gsel-btn"
            data-testid="gsel-copy"
            onClick={copySelection}
          >
            Salin
          </button>
          <span className="gsel-sep" aria-hidden="true" />
          <button
            type="button"
            className="gsel-btn"
            data-testid="gsel-translate"
            onClick={() => openTranslateSelection(selBubble.text)}
          >
            Terjemah
          </button>
          <span className="gsel-sep" aria-hidden="true" />
          <button
            type="button"
            className="gsel-btn"
            data-testid="gsel-chatgpt"
            onClick={openChatGPT}
          >
            ChatGPT
          </button>
        </div>
      )}

      {/* GOOGLE SELECTION-SEARCH — bottom sheet hasil pencarian dari
          /api/gsearch (daftar hasil UI kita sendiri, BUKAN iframe
          Google — Google diblokir IP server). Keadaan peek seperti di
          video ("Ketuk untuk melihat hasil penelusuran"); ketuk bilah
          peek membuka lagi; X menutup penuh. Klik kartu hasil membuka
          URL-nya sebagai tab biasa di dalam web. */}
      {gsheet && (
        <div
          className={`gsheet${gsheet.state === "peek" ? " gsheet-peek" : ""}`}
          data-gsel
          data-testid="gsel-sheet"
          role="dialog"
          aria-label={
            gsheet.mode === "translate"
              ? "Terjemahan"
              : gsheet.mode === "ocr"
                ? "Hasil OCR"
                : "Hasil penelusuran"
          }
        >
          <span className="gsheet-grip" aria-hidden="true" />
          <div
            className="gsheet-bar"
            onClick={
              gsheet.state === "peek"
                ? () =>
                    setGsheet((g) => (g ? { ...g, state: "open" } : g))
                : undefined
            }
          >
            <span className="gsel-g gsel-g-lg" aria-hidden="true">
              {gsheet.mode === "translate"
                ? "A"
                : gsheet.mode === "ocr"
                  ? "OCR"
                  : "G"}
            </span>
            <span className="gsheet-query" title={gsheet.query}>
              {gsheet.query}
            </span>
            {gsheet.state === "open" && (
              <button
                type="button"
                className="gsheet-icon-btn"
                data-testid="gsel-collapse"
                aria-label="Ciutkan hasil penelusuran"
                title="Ciutkan"
                onClick={(e) => {
                  e.stopPropagation();
                  setGsheet((g) => (g ? { ...g, state: "peek" } : g));
                }}
              >
                ⌄
              </button>
            )}
            {gsheet.mode === "search" && (
              <button
                type="button"
                className="gsheet-icon-btn"
                data-testid="gsel-open-tab"
                aria-label="Buka hasil penelusuran di tab baru"
                title="Buka di tab baru"
                onClick={(e) => {
                  e.stopPropagation();
                  openBingSearchInNewTab(gsheet.query);
                }}
              >
                ↗
              </button>
            )}
            <button
              type="button"
              className="gsheet-icon-btn"
              data-testid="gsel-close"
              aria-label="Tutup hasil penelusuran"
              title="Tutup"
              onClick={(e) => {
                e.stopPropagation();
                setGsheet(null);
              }}
            >
              ×
            </button>
          </div>
          {gsheet.state === "peek" ? (
            <button
              type="button"
              className="gsheet-peek-hint"
              data-testid="gsel-peek"
              onClick={() =>
                setGsheet((g) => (g ? { ...g, state: "open" } : g))
              }
            >
              Ketuk untuk melihat{" "}
              {gsheet.mode === "translate"
                ? "terjemahan"
                : gsheet.mode === "ocr"
                  ? "hasil OCR"
                  : "hasil penelusuran"}
            </button>
          ) : gsheet.mode === "translate" ? (
            <div
              className="gsheet-body gsheet-body-clear"
              data-testid="gsel-translate-body"
            >
              {(!tsel || tsel.status === "loading") && (
                <div
                  className="gsheet-results"
                  data-testid="gsel-translate-loading"
                  aria-busy="true"
                >
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="gsheet-skeleton" aria-hidden="true">
                      <span className="gsheet-skeleton-line gsheet-skeleton-title" />
                      <span className="gsheet-skeleton-line gsheet-skeleton-url" />
                      <span className="gsheet-skeleton-line" />
                      <span className="gsheet-skeleton-line gsheet-skeleton-short" />
                    </div>
                  ))}
                </div>
              )}
              {tsel && tsel.status === "ok" && (
                <>
                  {tsel.skipped ? (
                    <div
                      className="gsheet-translation"
                      data-testid="gsel-translate-skipped"
                    >
                      <div className="gsheet-tr-original">{tsel.original}</div>
                      <div className="gsheet-tr-text">
                        Teks sudah dalam Bahasa Indonesia.
                      </div>
                    </div>
                  ) : (
                    <div
                      className="gsheet-translation"
                      data-testid="gsel-translation"
                    >
                      <div className="gsheet-tr-original">{tsel.original}</div>
                      <div className="gsheet-tr-text">{tsel.translated}</div>
                      <button
                        type="button"
                        className="gsheet-tr-copy"
                        data-testid="gsel-translate-copy"
                        onClick={copyTranslation}
                      >
                        Salin terjemahan
                      </button>
                    </div>
                  )}
                  {/* Footer atribusi: jujur soal mesin. Bila teks sudah
                      Bahasa Indonesia (skipped server — tidak ada mesin
                      yang menerjemahkan), JANGAN klaim "Diterjemahkan
                      oleh Google Translate": API mengembalikan source
                      google-gtx untuk skipped padahal tidak ada yang
                      diterjemahkan (temuan 4, Des 2026). */}
                  <div className="gsheet-source">
                    {tsel.skipped
                      ? "Tidak perlu diterjemahkan."
                      : `Diterjemahkan oleh ${translateSourceLabel(tsel.source)}`}
                  </div>
                </>
              )}
              {tsel && tsel.status === "error" && (
                <div
                  className="gsheet-blocked gsheet-blocked-clear"
                  data-testid="gsel-translate-error"
                >
                  <div className="gsheet-blocked-title">Terjemahan gagal</div>
                  <p>
                    {tsel.message ??
                      "Terjemahan tidak bisa dimuat. Coba lagi."}
                  </p>
                  <div className="gsheet-blocked-actions">
                    <button
                      type="button"
                      data-testid="gsel-translate-retry"
                      onClick={() => setGsheetKey((k) => k + 1)}
                    >
                      Coba lagi
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : gsheet.mode === "ocr" ? (
            /* PANEL HASIL OCR (item 5): daftar baris OCR (teks asli +
               terjemahan bila ada) + tombol salin. Badan memakai
               .gsheet-body-clear yang sama seperti popup terjemahan
               (semi-transparan + blur, bukan putih solid). */
            <div
              className="gsheet-body gsheet-body-clear"
              data-testid="gsel-ocr-body"
            >
              {ocrLines.length === 0 ? (
                <div
                  className="gsheet-blocked gsheet-blocked-clear"
                  data-testid="gsel-ocr-empty"
                >
                  <div className="gsheet-blocked-title">
                    Tidak ada teks terdeteksi
                  </div>
                  <p>Tidak ada teks yang bisa dibaca dari gambar di halaman ini.</p>
                </div>
              ) : (
                <>
                  <div
                    className="gsheet-results"
                    data-testid="gsel-ocr-results"
                  >
                    {ocrLines.map((l, i) => (
                      <div
                        key={`${l.original}-${i}`}
                        className="gsheet-ocr-line"
                        data-testid="gsel-ocr-line"
                      >
                        <span className="gsheet-ocr-original">
                          {l.original}
                        </span>
                        {l.translated ? (
                          <span className="gsheet-ocr-translated">
                            {l.translated}
                          </span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                  <div className="gsheet-ocr-actions">
                    <button
                      type="button"
                      className="gsheet-tr-copy"
                      data-testid="gsel-ocr-copy"
                      onClick={copyOcrResults}
                    >
                      Salin teks OCR
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="gsheet-body" data-testid="gsel-body">
              {(!gsearch || gsearch.status === "loading") && (
                <div
                  className="gsheet-results"
                  data-testid="gsel-loading"
                  aria-busy="true"
                >
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="gsheet-skeleton" aria-hidden="true">
                      <span className="gsheet-skeleton-line gsheet-skeleton-title" />
                      <span className="gsheet-skeleton-line gsheet-skeleton-url" />
                      <span className="gsheet-skeleton-line" />
                      <span className="gsheet-skeleton-line gsheet-skeleton-short" />
                    </div>
                  ))}
                </div>
              )}
              {gsearch && gsearch.status === "ok" && (
                <>
                  <div className="gsheet-results" data-testid="gsel-results">
                    {gsearch.results.map((r) => (
                      <button
                        key={r.url}
                        type="button"
                        className="gsheet-result"
                        data-testid="gsel-result"
                        onClick={() => openGsheetResult(r.url)}
                      >
                        <span className="gsheet-result-title">{r.title}</span>
                        <span className="gsheet-result-url">{r.displayUrl}</span>
                        {r.snippet ? (
                          <span className="gsheet-result-snippet">{r.snippet}</span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                  <div className="gsheet-source">
                    Hasil dari{" "}
                    {gsearch.source === "brave"
                      ? "Brave"
                      : gsearch.source === "wikipedia"
                        ? "Wikipedia"
                        : gsearch.source === "mixed"
                          ? "Wikipedia dan Bing"
                          : "Bing"}
                  </div>
                </>
              )}
              {gsearch &&
                (gsearch.status === "empty" ||
                  gsearch.status === "blocked" ||
                  gsearch.status === "error") && (
                  <div
                    className="gsheet-blocked"
                    data-testid={
                      gsearch.status === "empty" ? "gsel-empty" : "gsel-blocked"
                    }
                  >
                    <div className="gsheet-blocked-title">
                      {gsearch.status === "empty"
                        ? "Tidak ada hasil"
                        : gsearch.status === "blocked"
                          ? "Pencarian diblokir"
                          : "Pencarian gagal"}
                    </div>
                    <p>
                      {gsearch.message ??
                        "Pencarian tidak bisa menampilkan hasil. Coba lagi, atau buka hasilnya sebagai tab biasa di dalam web."}
                    </p>
                    <div className="gsheet-blocked-actions">
                      <button
                        type="button"
                        data-testid="gsel-retry"
                        onClick={() => setGsheetKey((k) => k + 1)}
                      >
                        Coba lagi
                      </button>
                      <button
                        type="button"
                        data-testid="gsel-open-tab-blocked"
                        onClick={() => openBingSearchInNewTab(gsheet.query)}
                      >
                        Buka di tab baru
                      </button>
                    </div>
                  </div>
                )}
            </div>
          )}
        </div>
      )}

      {toast && <div className="copied-toast">{toast}</div>}

      {chromeHidden && (
        <button
          className="chrome-fab"
          type="button"
          data-testid="chrome-restore-fab"
          aria-label="Tampilkan tampilan Chrome"
          title="Tampilkan tampilan Chrome (Esc)"
          onClick={restoreChrome}
        >
          <IconExpand />
        </button>
      )}
    </div>
  );
}

