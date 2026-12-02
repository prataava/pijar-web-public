/**
 * Instant prefetch + optimistic navigation (client-side only).
 *
 * Mechanism — staged background tabs, NOT fetch() prefetch:
 * The app shows every page inside a same-origin iframe whose document is
 * fetched through this app's reverse proxy. A `fetch()` prefetch cannot
 * make that iframe load instant, because the proxy's HTML responses are
 * `cache-control: no-cache, must-revalidate, max-age=0` (upstream Pijar
 * shell, verified 1 Des 2026) and generic pages usually carry no cache
 * validators at all — the iframe would still re-fetch upstream on
 * navigation. So instead, a likely-next page is loaded EARLY in a real
 * background tab (a hidden, already-mounted iframe — the same machinery
 * that makes tab switching instant). When the user confirms the
 * navigation, the staged tab is simply ACTIVATED: its document is already
 * there (or well on its way), so content appears with no reload and no
 * spinner. A staged tab that is never used is dropped, never shown.
 *
 * What is prefetched:
 * - The address-bar target, debounced 400 ms while the user types (and
 *   only once the draft resolves to a real URL, not a search query).
 * - Restored background tabs (from sessionStorage): their iframes start
 *   without `src` and are warmed when the app is idle (staggered), so a
 *   reload with many tabs does not make them all boot at once and the
 *   active tab keeps full bandwidth. Hover/focus on a tab-switcher row
 *   warms that tab immediately.
 *
 * What is NEVER prefetched (deny-list, `isPrefetchable`):
 * - Exam / assessment URLs (exam.pijarsekolah.id, /pijar-api/exam,
 *   /cbt/, asesmen-super-ketat) — no speculative traffic near an exam.
 * - Auth flows (/login, /auth/*, /logout, /password, /reset, ...) — the
 *   login page is already the default tab content anyway.
 * - URLs carrying one-time / action query params (?token=, ?code=,
 *   ?action=, ...) — prefetching could consume a single-use token or
 *   trigger a state-changing GET.
 * - Search-result pages (the query is still changing while typing).
 * - Private / local hosts (localhost, *.local, RFC-1918, ...).
 * - Anything but a GET page load: prefetch only ever creates a tab whose
 *   iframe does a plain GET, exactly like a user navigation.
 *
 * Session + desktop mode: a staged iframe is a same-origin iframe, so the
 * browser sends the app's first-party session cookies on its request
 * exactly as a real navigation would — no credential is ever copied or
 * replayed by this code. The desktop-mode choice travels in the relay URL
 * (`__pijar_desktop`), so a staged tab is built for the current mode; a
 * mode toggle drops any staged tab.
 */

export type PrefetchKind = "pijar" | "web";
export type PrefetchTarget = { kind: PrefetchKind; host: string; path: string };

/** Debounce after the last address-bar keystroke before staging. */
export const STAGE_DEBOUNCE_MS = 400;
/** Idle delay after mount before warming restored background tabs. */
export const IDLE_WARM_DELAY_MS = 1500;
/** Stagger between restored-tab warm-ups (avoids an upstream burst). */
export const IDLE_WARM_STAGGER_MS = 400;

const EXAM_PATH_MARKERS = ["/pijar-api/exam", "/cbt/", "asesmen-super-ketat"];
const AUTH_PATH_MARKERS = [
  "/login",
  "/auth/",
  "/logout",
  "/register",
  "/password",
  "/reset",
  "/verify",
  "/activate",
  "/confirm",
];
/** Query params that can make a GET single-use or state-changing. */
const ACTION_PARAMS = new Set([
  "token",
  "code",
  "signature",
  "action",
  "verify",
  "confirm",
  "activate",
  "reset",
  "password",
  "logout",
  "delete",
  "submit",
  "nonce",
  "state",
]);
const PRIVATE_HOST_SUFFIXES = [".local", ".internal", ".localhost"];
const SEARCH_HOST = "www.google.com";

/** True for exam / assessment targets — never prefetched, never warmed. */
export function isExamTarget(t: PrefetchTarget): boolean {
  const p = t.path.toLowerCase();
  const h = t.host.toLowerCase();
  if (h.includes("exam.") || h.includes("asesmen-super-ketat")) return true;
  return EXAM_PATH_MARKERS.some((m) => p.includes(m));
}

function isPrivateHost(host: string): boolean {
  const h = (host.toLowerCase().split(":")[0] ?? "").replace(/^\[|\]$/g, "");
  if (h === "localhost" || h === "metadata.google.internal") return true;
  if (PRIVATE_HOST_SUFFIXES.some((s) => h.endsWith(s))) return true;
  const parts = h.split(".");
  if (parts.length === 4 && parts.every((x) => /^\d+$/.test(x))) {
    const nums = parts.map(Number);
    const a = nums[0] ?? 0;
    const b = nums[1] ?? 0;
    if (nums.every((n) => n >= 0 && n <= 255)) {
      if (a === 10 || a === 127) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 169 && b === 254) return true;
    }
  }
  return false;
}

/** Allow/deny for speculative prefetch. `reason` is human-readable for logs. */
export function isPrefetchable(
  t: PrefetchTarget,
): { ok: boolean; reason: string } {
  if (isExamTarget(t)) {
    return { ok: false, reason: "exam/cbt/asesmen — never speculatively fetched" };
  }
  const p = t.path.toLowerCase();
  if (AUTH_PATH_MARKERS.some((m) => p.includes(m))) {
    return { ok: false, reason: "auth flow — never speculatively fetched" };
  }
  const q = p.split("?")[1] ?? "";
  if (q) {
    try {
      const params = new URLSearchParams(q);
      for (const key of params.keys()) {
        if (ACTION_PARAMS.has(key.toLowerCase())) {
          return {
            ok: false,
            reason: `action query param ?${key.toLowerCase()}= — never speculatively fetched`,
          };
        }
      }
    } catch {
      return { ok: false, reason: "unparseable query — never speculatively fetched" };
    }
  }
  if (t.kind === "web") {
    if (isPrivateHost(t.host)) {
      return { ok: false, reason: "private/local host" };
    }
    if (t.host === SEARCH_HOST && p.startsWith("/search")) {
      return { ok: false, reason: "search results — query still changing" };
    }
  }
  return { ok: true, reason: "ok" };
}

/** Same tolerant path compare as the tab sync (raw vs encoded forms). */
export function sameTargetPath(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return decodeURIComponent(a) === decodeURIComponent(b);
  } catch {
    return false;
  }
}

export function targetsEqual(a: PrefetchTarget, b: PrefetchTarget): boolean {
  return (
    a.kind === b.kind && a.host === b.host && sameTargetPath(a.path, b.path)
  );
}

/** A tab that still shows the untouched login page (safe to close on adopt). */
export function isPristineLoginTab(t: PrefetchTarget, loginPath: string): boolean {
  return t.kind === "pijar" && t.host === "" && sameTargetPath(t.path, loginPath);
}

/** Relay URL for a tab — the exact URL its iframe loads.
 *  INSTANT-REBASE: kept in lock-step with the old `iframeSrc` in
 *  app/page.tsx (which now delegates here) — two behaviours the
 *  prefetch patch did not know about are preserved:
 *  - a tab whose path is already a /pijar/<relay-tetap> path (opened
 *    from the shim via `pijar-open-tab`) is used verbatim, not prefixed
 *    with /pijar/portal;
 *  - B2.3: a fragment MUST stay at the END — the __pijar_desktop query
 *    is inserted before "#", otherwise it becomes part of the fragment
 *    (never sent to the server, shim never reads it) and the page loses
 *    desktop mode. */
export function relayUrlForTab(t: PrefetchTarget, desktop: boolean): string {
  const base =
    t.kind === "web"
      ? `/web/${t.host}${t.path}`
      : t.path.startsWith("/pijar-api/") || t.path.startsWith("/pijar/")
        ? t.path
        : `/pijar/portal${t.path}`;
  const hashIdx = base.indexOf("#");
  const beforeHash = hashIdx === -1 ? base : base.slice(0, hashIdx);
  const hash = hashIdx === -1 ? "" : base.slice(hashIdx);
  const sep = beforeHash.includes("?") ? "&" : "?";
  return `${beforeHash}${sep}__pijar_desktop=${desktop ? "1" : "0"}${hash}`;
}

/* ---------------- Debug stats (window.__prefetch) ---------------- */

export type PrefetchEventType = "staged" | "ready" | "adopted" | "dropped";
export type PrefetchEvent = {
  type: PrefetchEventType;
  key: string;
  at: number;
  detail?: string;
};

const MAX_EVENTS = 20;
const events: PrefetchEvent[] = [];
let stagedCount = 0;
let adoptedCount = 0;
let droppedCount = 0;
/** Staging start per relay URL, for the adopt head-start measurement. */
const stagedAtByKey = new Map<string, number>();

function publishPrefetchStats(): void {
  try {
    if (typeof window === "undefined") return;
    (window as unknown as { __prefetch?: unknown }).__prefetch =
      getPrefetchStats();
  } catch {
    // Debug hook only — never break navigation.
  }
}

export function getPrefetchStats(): {
  events: PrefetchEvent[];
  staged: number;
  adopted: number;
  dropped: number;
} {
  return {
    events: [...events],
    staged: stagedCount,
    adopted: adoptedCount,
    dropped: droppedCount,
  };
}

export function recordPrefetchEvent(
  type: PrefetchEventType,
  key: string,
  detail?: string,
): void {
  events.push({ type, key, at: Date.now(), detail });
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
  if (type === "staged") stagedCount += 1;
  if (type === "adopted") adoptedCount += 1;
  if (type === "dropped") droppedCount += 1;
  publishPrefetchStats();
}

export function markStaged(key: string): void {
  stagedAtByKey.set(key, Date.now());
}

export function isStagedKey(key: string): boolean {
  return stagedAtByKey.has(key);
}

/** ms between staging and adoption; null when never staged. Clears the key. */
export function takeStagedAt(key: string): number | null {
  const at = stagedAtByKey.get(key);
  if (at === undefined) return null;
  stagedAtByKey.delete(key);
  return Date.now() - at;
}

export function clearStagedAt(key: string): void {
  stagedAtByKey.delete(key);
}
