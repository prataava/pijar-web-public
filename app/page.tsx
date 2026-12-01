"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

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
};

type Target = { kind: TabKind; host: string; path: string };

const DESKTOP_WIDTH = 1280;
const MOBILE_WIDTH = 390;

let tabSeq = 0;
function newTab(path: string, kind: TabKind = "pijar", host = ""): Tab {
  tabSeq += 1;
  return { id: `tab-${Date.now()}-${tabSeq}`, kind, path, host, reloadKey: 0 };
}

function searchTarget(query: string): Target {
  return {
    kind: "web",
    host: SEARCH_HOST,
    path: `/search?q=${encodeURIComponent(query)}`,
  };
}

/** Resolve whatever the user typed in the address bar into a tab target:
 *  - a leading "/" -> Pijar path (existing behaviour)
 *  - the Pijar host -> Pijar tab (existing behaviour)
 *  - domain-like input, with or without scheme -> web tab via the generic relay
 *  - plain words -> Google search (also via the relay) */
function resolveAddress(raw: string): Target {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: "pijar", host: "", path: LOGIN_PATH };
  if (trimmed.startsWith("/")) {
    const p = trimmed.split("#")[0] || "/";
    return { kind: "pijar", host: "", path: p };
  }
  let s = trimmed;
  const scheme = s.match(/^([a-z][a-z0-9+.-]*):\/\//i);
  if (scheme) {
    const name = (scheme[1] ?? "").toLowerCase();
    if (name !== "http" && name !== "https") return searchTarget(trimmed);
    s = s.slice(scheme[0].length);
  }
  s = s.replace(/^\/+/, "");
  const slash = s.indexOf("/");
  const first = slash === -1 ? s : s.slice(0, slash);
  const rest = slash === -1 ? "" : s.slice(slash);
  const lowerFirst = first.toLowerCase();
  if (lowerFirst === REAL_HOST || lowerFirst.startsWith(`${REAL_HOST}:`)) {
    const p = (rest || "/").split("#")[0] || "/";
    return { kind: "pijar", host: "", path: p };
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
    const p = (`/pijar-api/${label}${rest || "/"}`).split("#")[0] || "/";
    return { kind: "pijar", host: "", path: p };
  }
  if (first.includes(".")) {
    const p = (rest || "/").split("#")[0] || "/";
    return { kind: "web", host: lowerFirst, path: p };
  }
  return searchTarget(trimmed);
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
  const segs = tab.path.split("/").filter(Boolean);
  const last = segs.length > 0 ? segs[segs.length - 1] : "";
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
    const tabs = data.tabs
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
      .slice(0, 20);
    if (tabs.length === 0) return null;
    const activeId =
      typeof data.activeId === "string" &&
      tabs.some((t) => t.id === data.activeId)
        ? data.activeId
        : tabs[0].id;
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

/** Iframe URL for a tab: the parent's desktop-mode choice travels as a
 * query param the proxy strips before forwarding upstream (see lib/proxy.ts);
 * the bridge shim reads it before the SPA bundle runs. Changing the param
 * reloads the iframe (same path, session kept via first-party cookies). */
function iframeSrc(tab: Tab, desktop: boolean): string {
  // Exam/API relay tabs keep their relay path verbatim; portal tabs get
  // the /pijar/portal prefix; web tabs go through /web/<host>.
  const base =
    tab.kind === "web"
      ? `${WEB_PREFIX}/${tab.host}${tab.path}`
      : tab.path.startsWith("/pijar-api/")
        ? tab.path
        : `${PORTAL_PREFIX}${tab.path}`;
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}__pijar_desktop=${desktop ? "1" : "0"}`;
}

export default function Page() {
  // P1-6: initializer SELALU default — restore tab tersimpan dilakukan di
  // effect setelah mount (lihat di bawah). Membaca sessionStorage di
  // initializer membuat render klien pertama berbeda dari SSR → React
  // hydration error #418 dan seluruh pohon di-render ulang.
  const [tabs, setTabs] = useState<Tab[]>(() => [newTab(LOGIN_PATH)]);
  const [activeId, setActiveId] = useState<string>(() => tabs[0].id);
  const [desktopMode, setDesktopMode] = useState(true);
  const [chromeHidden, setChromeHidden] = useState(false);
  /** Ukuran area konten (px) — dasar faktor scale mode desktop. */
  const [viewportWidth, setViewportWidth] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  /** P1-5: navigasi terakhir yang dipicu user per tab (address bar / Home).
   * Pesan pijar-nav yang datang sesudahnya dengan path berbeda dan masih
   * dalam 5 detik dianggap basi (dokumen lama yang belum mati) dan diabaikan,
   * supaya tidak menimpa navigasi user — penyebab flaky 48/51 yang diduga.
   * Guard terhapus saat pesan yang cocok tiba atau setelah 5 detik. */
  const pendingNavRef = useRef<
    Record<string, { kind: TabKind; host: string; path: string; at: number }>
  >({});
  const [addrDraft, setAddrDraft] = useState(`${REAL_HOST}${LOGIN_PATH}`);
  const addrFocused = useRef(false);
  const addrInputRef = useRef<HTMLInputElement | null>(null);
  const iframeRefs = useRef<Record<string, HTMLIFrameElement | null>>({});

  const activeTab = tabs.find((t) => t.id === activeId) ?? tabs[0];

  // P1-6: pulihkan tab tersimpan sekali setelah mount (di effect, bukan di
  // initializer — lihat catatan di atas soal hidrasi). Dideklarasikan SEBELUM
  // effect penyimpan supaya restore membaca state tersimpan yang utuh.
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    const saved = readPersistedState();
    if (!saved) return;
    setTabs(saved.tabs);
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
      window.sessionStorage.setItem(
        PERSIST_KEY,
        JSON.stringify({ tabs, activeId, desktopMode }),
      );
    } catch {
      // Storage penuh / mode privat — aplikasi tetap jalan tanpa persistensi.
    }
  }, [tabs, activeId, desktopMode]);

  // Toast singkat (salin alamat, toggle mode desktop, ...).
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 1800);
  }, []);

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
      setViewportWidth(el.clientWidth);
      setViewportHeight(el.clientHeight);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the address pill in sync with the active tab (unless the user is typing).
  useEffect(() => {
    if (!addrFocused.current) {
      setAddrDraft(displayAddress(activeTab));
    }
  }, [activeTab]);

  // The bridge shim inside the iframe postMessages its path on every
  // History API navigation; match the message to its tab via event.source.
  // Pijar pages report a virtual Pijar path; generic pages report /web/<host>/...
  // P1-5: pesan dari dokumen LAMA yang belum mati (tiba sesaat setelah
  // navigasi address bar) diabaikan bila path-nya tidak cocok dengan yang
  // diminta user dan masih dalam 5 detik — supaya navigasi tidak dibatalkan
  // oleh pesan basi.
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      const data = e.data as { type?: unknown; path?: unknown } | null;
      if (!data || data.type !== "pijar-nav" || typeof data.path !== "string") return;
      const rawPath = data.path;
      for (const [id, frame] of Object.entries(iframeRefs.current)) {
        if (frame && frame.contentWindow === e.source) {
          // Normalisasi dulu: satu bentuk {kind, host, path} untuk guard + update.
          let reported: { kind: TabKind; host: string; path: string };
          if (rawPath.startsWith(`${WEB_PREFIX}/`)) {
            const rest = rawPath.slice(WEB_PREFIX.length + 1);
            const slash = rest.indexOf("/");
            const host = slash === -1 ? rest : rest.slice(0, slash);
            const path = slash === -1 ? "/" : rest.slice(slash);
            reported = { kind: "web", host, path };
          } else {
            reported = { kind: "pijar", host: "", path: normalisePijarPath(rawPath) };
          }
          const pending = pendingNavRef.current[id];
          if (pending) {
            const matches =
              pending.kind === reported.kind &&
              pending.host === reported.host &&
              samePath(pending.path, reported.path);
            if (matches) {
              delete pendingNavRef.current[id];
            } else if (Date.now() - pending.at < 5000) {
              break; // Pesan basi dari dokumen lama — abaikan.
            } else {
              delete pendingNavRef.current[id];
            }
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
          break;
        }
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const navigateActive = useCallback(
    (raw: string) => {
      const target = resolveAddress(raw);
      // P1-5: tandai navigasi yang diminta user — pesan pijar-nav dari
      // dokumen lama yang tidak cocok akan diabaikan selama 5 detik.
      pendingNavRef.current[activeId] = { ...target, at: Date.now() };
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeId
            ? { ...t, kind: target.kind, host: target.host, path: target.path }
            : t,
        ),
      );
      setAddrDraft(
        target.kind === "web"
          ? `${target.host}${target.path}`
          : `${REAL_HOST}${target.path}`,
      );
    },
    [activeId],
  );

  const reloadActive = useCallback(() => {
    setTabs((prev) =>
      prev.map((t) => (t.id === activeId ? { ...t, reloadKey: t.reloadKey + 1 } : t)),
    );
  }, [activeId]);

  // Hide / restore the whole Chrome-like UI. The iframes stay mounted (and
  // their sessions alive) — only the toolbar collapses via CSS and a small
  // floating button appears to bring it back. Escape restores it too.
  const hideChrome = useCallback(() => {
    setMenuOpen(false);
    setSwitcherOpen(false);
    setChromeHidden(true);
  }, []);
  const restoreChrome = useCallback(() => setChromeHidden(false), []);

  useEffect(() => {
    if (!chromeHidden) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setChromeHidden(false);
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
          "*",
        );
      } catch {
        // postMessage to the same-origin iframe does not throw usefully.
      }
    },
    [desktopMode],
  );

  const openNewTab = useCallback(() => {
    const tab = newTab(LOGIN_PATH);
    setTabs((prev) => [...prev, tab]);
    setActiveId(tab.id);
    setMenuOpen(false);
    setSwitcherOpen(false);
    // The new tab is for typing any link: focus the address bar right away.
    // Synchronous (inside the click handler, not a timer): iOS Safari only
    // shows the keyboard for a focus() that runs in the user gesture. The
    // input element itself is shared across tabs, so it already exists.
    addrInputRef.current?.focus();
    addrInputRef.current?.select();
  }, []);

  const closeTab = useCallback(
    (id: string) => {
      if (tabs.length <= 1) {
        const fresh = newTab(LOGIN_PATH);
        setTabs([fresh]);
        setActiveId(fresh.id);
        return;
      }
      const idx = tabs.findIndex((t) => t.id === id);
      const next = tabs.filter((t) => t.id !== id);
      setTabs(next);
      if (id === activeId) {
        const fallback = next[Math.max(0, idx - 1)] ?? next[0];
        setActiveId(fallback.id);
      }
    },
    [tabs, activeId],
  );

  // "Real" URL for copy / open-in-browser: displayAddress already maps
  // relay paths back to their upstream host (exam.pijarsekolah.id, ...).
  const realUrl = `https://${displayAddress(activeTab)}`;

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

  return (
    <div
      className={`chrome${chromeHidden ? " chrome-hidden" : ""}${desktopMode ? " desktop-scaled" : ""}`}
    >
      <div className="toolbar">
        <button
          className="icon-btn"
          type="button"
          aria-label="Beranda — kembali ke halaman login"
          title="Beranda"
          onClick={() => navigateActive(LOGIN_PATH)}
        >
          <IconHome />
        </button>

        <div className="addr-pill">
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
            ref={addrInputRef}
            onFocus={(e) => {
              addrFocused.current = true;
              e.target.select();
            }}
            onBlur={() => {
              addrFocused.current = false;
              setAddrDraft(displayAddress(activeTab));
            }}
            onChange={(e) => setAddrDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                (e.target as HTMLInputElement).blur();
                navigateActive(addrDraft);
              }
              if (e.key === "Escape") {
                (e.target as HTMLInputElement).blur();
              }
            }}
          />
          {desktopMode && <span className="desktop-badge">DESKTOP</span>}
        </div>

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
          aria-label={`Pengalih tab — ${tabs.length} tab terbuka`}
          title={`${tabs.length} tab`}
          onClick={() => setSwitcherOpen(true)}
        >
          <IconTabs />
          <span className="badge-num">{tabs.length}</span>
        </button>

        <button
          className="icon-btn"
          type="button"
          aria-label="Menu"
          title="Menu"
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
            desktopMode
              ? {
                  width: Math.round(desktopLayoutWidth * desktopScale) || undefined,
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
              height: desktopLayoutHeight,
              transform:
                desktopMode && desktopScale < 1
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
                src={iframeSrc(tab, desktopMode)}
                title={titleFor(tab)}
                onLoad={(e) => notifyDesktopMode(e.currentTarget)}
                style={{ display: tab.id === activeTab.id ? "block" : "none" }}
              />
            ))}
          </div>
        </div>
      </div>

      {switcherOpen && (
        <div className="overlay" onClick={() => setSwitcherOpen(false)}>
          <div className="panel" onClick={(e) => e.stopPropagation()}>
            <h2>{tabs.length} Tab</h2>
            {tabs.map((tab) => (
              <div
                key={tab.id}
                className={`panel-row${tab.id === activeTab.id ? " active" : ""}`}
                role="button"
                tabIndex={0}
                onClick={() => {
                  setActiveId(tab.id);
                  setSwitcherOpen(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    setActiveId(tab.id);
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
            <div className="menu-sep" />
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
            </button>
            <button
              className="menu-item"
              type="button"
              aria-pressed={desktopMode}
              data-testid="desktop-mode-toggle"
              onClick={() => {
                // P1-7: menu tetap menutup (ala Chrome), tapi status toggle
                // langsung terlihat lewat toast + badge DESKTOP persisten.
                const next = !desktopMode;
                setDesktopMode(next);
                showToast(next ? "Mode desktop aktif" : "Mode desktop nonaktif");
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
            </button>
            <div className="menu-sep" />
            <button className="menu-item" type="button" onClick={copyAddress}>
              <IconCopy /> Salin alamat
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
            </button>
            <button
              className="menu-item"
              type="button"
              data-testid="chrome-hide-toggle"
              onClick={hideChrome}
            >
              <IconExpand /> Sembunyikan tampilan Chrome
            </button>
            <div className="menu-sep" />
            <div className="menu-note">
              Halaman apa pun dibuka lewat server aplikasi ini agar bisa tampil
              di dalam halaman. Ketik alamat apa pun di tab baru untuk
              membukanya di sini.
            </div>
          </div>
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
