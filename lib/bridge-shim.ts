/**
 * Bridge shim injected as the FIRST <script> in every proxied Pijar HTML page.
 *
 * What it does:
 * 1. Normalises the iframe URL: the page is served from /pijar/portal/<path>,
 *    but the Pijar SPA derives the school slug from location.pathname.split("/")[1]
 *    and routes on paths like /smaspergcikinijakarta/login. Before any SPA code
 *    runs (this script is synchronous in <head>; the SPA bundle is `defer`),
 *    history.replaceState() rewrites the URL to the virtual Pijar path.
 *    A reload of that virtual path still works because middleware rewrites it
 *    back to /pijar/portal/<path> server-side.
 *    FIX-404-SPA-UJIAN: exam pages (/pijar-api/exam/...) get the same
 *    treatment in the other direction — the exam SPA routes WITHOUT a
 *    basename (/cbt/:examId, /login, /logout), so the relay prefix is
 *    stripped at the very top of this script (before anything reads
 *    location) and the router sees /cbt/<uuid>. The original pathname is
 *    saved first; relayBase()/isExamPage()/prefixRootRelative() keep
 *    using it. A reload of the stripped path is safe because middleware
 *    redirects /cbt/* (and /login|/logout with the __pijar_exam cookie)
 *    back to the exam relay.
 * 2. Rewrites fetch() and XMLHttpRequest so any *.pijarsekolah.id URL is
 *    relayed same-origin through /pijar/* or /pijar-api/* (the Pijar APIs only
 *    allow CORS from siswa.pijarsekolah.id, so the browser must never call them
 *    directly). Covers all 16 API hosts hardcoded in the bundle, plus a generic
 *    fallback for any other *.pijarsekolah.id host. In generic mode (page
 *    served from /web/<host>/...) every absolute http(s) URL is relayed
 *    through /web/<host> instead. URLs that are already same-origin (relay
 *    paths, relative URLs) pass through untouched — re-relaying them would
 *    double-prefix the host and break the request.
 * 3. Rewrites the login `school` field: the SPA builds it as
 *    window.location.origin + "/<tenant>", which under the proxy would be the
 *    proxy origin. Any JSON request body whose `school` starts with the proxy
 *    origin is rewritten to the canonical
 *    "https://siswa.pijarsekolah.id/smaspergcikinijakarta" before sending.
 *    The Authorization: Basic header passes through untouched.
 *    Same treatment for the activation-api tenant lookup (?url=<current URL>).
 * 4. Wraps document.cookie so cookies the SPA sets with
 *    `domain=.pijarsekolah.id` (ps_rf / ps_exprf refresh tokens) land on the
 *    proxy origin as first-party cookies instead of being silently rejected
 *    by the browser for domain mismatch.
 * 5. Intercepts pushState/replaceState/popstate and postMessages the virtual
 *    path to the parent window so the address pill stays in sync.
 * 6. Intercepts clicks on links so navigation stays inside the web
 *    instead of leaving the app: absolute Pijar links via their relay,
 *    same-origin root-relative URLs via this page's relay base, and
 *    non-Pijar http(s) links via /web/<host>. Left click, middle click
 *    (auxclick), Ctrl/Cmd/Shift-click, any target — a new-tab click
 *    opens a tab INSIDE the web (pijar-open-tab postMessage to the
 *    parent, same-frame fallback after ~300ms without an ack), never a
 *    real browser tab. Bubble phase, and only when the click was NOT
 *    already handled by a client-side router (defaultPrevented) — so
 *    router links navigate without a full reload.
 * 7. Stay-put: always reports document.visibilityState "visible" /
 *    document.hidden false / hasFocus() true, and drops visibilitychange
 *    listeners (any target) plus window-level focus/blur listeners, so
 *    switching tabs/apps and coming back never triggers a refetch or a
 *    reload. Timers are untouched, so the session timer's own liveness
 *    checks (gated on visibilityState === "visible") keep running.
 *    Hardened (anti-detect): also neutralises the onblur/onfocus/
 *    onpagehide/onbeforeunload/onunload property handlers (window +
 *    document), drops pagehide/beforeunload/unload listeners, drops
 *    document-level focus/blur/focusin/focusout and cut/copy/paste
 *    listeners (the exam proctoring hook listens for those on document),
 *    and spoofs screen.availWidth/availHeight + outerWidth/outerHeight to
 *    the iframe's inner size so the mount-time split-screen hook cannot
 *    fire while the iframe is fullscreen. Element-level focus (inputs,
 *    clicks) keeps working (login inputs, form fields).
 *    Fake-all hardening (Dec 2026, strict-assessment site): also drops
 *    fullscreenchange/fullscreenerror listeners (any target, standard +
 *    webkit/moz) and spoofs fullscreenElement/fullscreenEnabled so the
 *    page always reads "still fullscreen" once fullscreen was requested,
 *    even when the browser really exits fullscreen on tab switch.
 *    Option (c) (Dec 2026): on EXAM pages only (Pijar exam relay
 *    /pijar-api/exam, or the generic strict-assessment host
 *    asesmen-super-ketat.vercel.app) requestFullscreen is HELD — the
 *    native call is never made, so the iframe never really enters
 *    fullscreen and innerHeight never jumps (the strict site's 1s
 *    resize poll can no longer strike on the exam-start transition);
 *    exitFullscreen is held the same way. On NON-exam pages
 *    requestFullscreen keeps calling native but a rejection is swallowed
 *    into a resolved promise. popstate (Back-button trap — EXAM pages
 *    only, FIX-HISTORY-BACK: the portal SPA's router needs popstate to
 *    re-render on back/forward), contextmenu,
 *    dragstart, mouseleave/mouseout, pointerleave/pointerout,
 *    beforeprint/afterprint and selectstart listeners on window/document
 *    are dropped too (the shim's own popstate pill-sync is registered
 *    through the native bypass so it survives); pointerlockchange/
 *    pointerlockerror, freeze/resume (Page Lifecycle) and wake-lock
 *    "release" listeners are dropped for any target, pointerLockElement
 *    is spoofed the same flag-based way as fullscreenElement, and
 *    requestPointerLock keeps calling native but a rejection is
 *    swallowed into a resolved promise (the page believes the lock is
 *    held; a real lock, when granted, still behaves natively — the
 *    page just can never observe its exit). keydown is NOT
 *    blocked as a listener — instead a capture-phase window handler
 *    swallows ONLY the proctoring combinations (PrintScreen, F12, F5,
 *    Ctrl/Cmd+C/V/X/P/S/U/A/F/G/K/L/E/T/N/W/H/J/R, Ctrl/Cmd+Shift+I/J/C,
 *    Cmd/Ctrl+Shift+3/4/5/6/S, lone Ctrl/Cmd) on
 *    non-editable targets, for keydown AND keyup AND keypress, so
 *    typing, Enter and paste inside inputs keep working — and with NO
 *    preventDefault, so the browser's own shortcut still runs (real
 *    copy/paste/print/view-source/DevTools) while the page never sees
 *    the keypress. A lone Ctrl/Cmd press is swallowed even inside
 *    inputs (it has no typing function; the Pijar hook watches it).
 *    Other unlisted shortcuts pass through untouched (Ctrl+F is now
 *    swallowed like the rest of the strike map, but the browser find
 *    bar still opens — no preventDefault). matchMedia
 *    "(display-mode: fullscreen)" is faked to matches:true and
 *    matchMedia("print") is faked to matches:false (a print-media
 *    change listener can never fire); performance
 *    navigation entries report type "navigate" (never "back_forward");
 *    navigator.wakeLock.request returns a sentinel whose release can
 *    never be observed. offline/online listeners on window/document
 *    are dropped (a network drop can no longer strike), and
 *    screen.isExtended is spoofed to false (second-screen chip only).
 *    A ctrlKey wheel event is swallowed in capture phase WITH
 *    preventDefault (pinch-zoom would change innerWidth and trip the
 *    resize poll — the one place preventDefault is used, because the
 *    default itself is the detectable state change); gesturestart is
 *    swallowed the same way, and a multi-touch touchstart
 *    (touches.length > 1) is swallowed too, while single-touch taps
 *    pass through untouched so the portal's document touch handlers
 *    keep working. The site's 150s idle strike is defeated by an
 *    activity ping: the shim tracks the last real pointer/key/touch
 *    activity and, only after 40s of real inactivity, dispatches one
 *    synthetic pointermove at the last real pointer position every
 *    45s — the page's activity listener resets its idle timer and no
 *    synthetic event is ever sent while the user is active.
 *    resize listeners are deliberately NOT blocked
 *    and innerWidth/innerHeight are never faked: the Pijar portal
 *    bundle itself uses window resize listeners for its 1024px
 *    breakpoint + windowSize hook, so blocking them would break the
 *    portal's responsive layout (only the onresize property handler is
 *    neutralised). screen.width/height are spoofed to the iframe's
 *    inner size, like availWidth/availHeight already were. Honest
 *    limit (site v2, Dec 2026): the strict site now runs a 1s
 *    watchdog that POLLS innerWidth/innerHeight against the size at
 *    exam start (change >25% AND >80px for 2 consecutive ticks =
 *    strike). No listener block can close a poll, and faking the
 *    dimensions would break layout — so a real size change (the
 *    iframe height settling from content height to viewport height
 *    around load/start, rotation, Chrome-UI hide/show, docked
 *    DevTools) can still strike. The DevTools outer-minus-inner
 *    check in the same watchdog IS closed (outer is spoofed to inner,
 *    diff 0). The durable fix for the poll is app-side: give the
 *    iframe a deterministic height from first paint (see the worker
 *    report). A 550ms long-press on a touch device is closed by a
 *    400ms synthetic-touchmove clearer (see the wheel/multi-touch
 *    block below): the site clears its timer on ANY touchmove and
 *    never checks isTrusted, so a held finger never reaches 550ms
 *    as far as the page can tell; touchstart itself is still not
 *    blocked broadly, so the portal's document touch handlers keep
 *    working. On a laptop it never fires.
 *    Copy-forcing: sites that block copying on screen (user-select:
 *    none on the question card, selectstart/copy/cut/paste/contextmenu
 *    listeners) are forced open — a <style> rule plus inline
 *    user-select:text !important on every element (inline !important
 *    beats any stylesheet rule) plus a MutationObserver that forces it
 *    on nodes the SPA adds later; selectstart/contextmenu/dragstart/
 *    cut/copy/paste listeners are blocked for ANY target (a stricter
 *    site could mount them on the card itself), and the onselectstart/
 *    oncontextmenu property handlers are neutralised on Element too.
 *    The Pijar portal bundle uses none of these (0 hits in research/;
 *    its contextmenu hits are React's own event tables). Selection and
 *    copying stay native (no preventDefault anywhere), so drag-select,
 *    Ctrl+C and the browser right-click menu work while the page sees
 *    nothing. Honest limit: text rendered as image/canvas pixels has
 *    no DOM text to select.
 * 8. Desktop mode: when the parent asks for the desktop site (via the
 *    ?__pijar_desktop=1|0 param on the iframe URL, remembered in
 *    sessionStorage for later SPA navigations, and re-sent by postMessage),
 *    spoofs navigator.userAgent / platform / vendor / userAgentData to a
 *    desktop Chrome before the SPA bundle runs. The param is stripped from
 *    the visible URL immediately so the SPA never sees it.
 * 9. Exam routing: clicks on ANY *.pijarsekolah.id link (not just the
 *    portal host — the exam host exam.pijarsekolah.id included) are
 *    rewritten to their /pijar-api/* relay; window.open() NEVER opens a
 *    real browser tab — it asks the parent for a tab inside the web
 *    (pijar-open-tab) with a same-frame fallback; location.assign/
 *    replace/href= are caught by a Navigation API "navigate" listener
 *    (Location itself cannot be wrapped in Chrome — non-configurable
 *    own properties shadow the prototype), so code-driven navigations
 *    (maintenance redirect, AutoLoginSchedule) also stay inside the
 *    proxy and keep the shim. In browsers WITHOUT the Navigation API
 *    (Safari/Firefox/all iOS browsers) that listener does not exist and
 *    location.* cannot be intercepted at all (probe-verified: the href
 *    getter never reflects a pending navigation, so no poll can see it)
 *    — the fallback there is a MutationObserver rewriting link hrefs to
 *    the relay as they appear in the DOM, plus the meta-refresh rewrite;
 *    code-driven location.* to a raw origin stays open in those browsers
 *    (G-01). Absolute non-Pijar destinations are
 *    routed through /web/<host> instead of escaping raw, and form
 *    navigations (e.formData) are never re-issued as GETs — the submit
 *    listener rewrites form.action to the relay first, so the POST body
 *    survives.
 *    History traversals (back/forward, navigationType "traverse") are
 *    NEVER intercepted by that listener: their destination is already
 *    a visited relay/virtual URL, and re-prefixing it builds a hybrid
 *    URL (/web/<host>/smaspergcikinijakarta/login) — the history.back()
 *    bug, FIX-HISTORY-BACK-WORKER.md.
 * 10. Same-origin root-relative URLs (fetch/XHR/clicks/pushState/
 *    location, e.g. "/cbt/...") are prefixed with this page's relay base
 *    (/pijar-api/exam, /web/<host>) so they do not fall through to the
 *    proxy root, where middleware would send them to the portal. Portal
 *    pages have an empty base and are untouched.
 * 11. Selection report (Google selection-search, Des 2026): on
 *    selectionchange (debounced) the shim postMessages the selected
 *    text + its viewport rect to the parent ({type:"pijar-selection"}),
 *    so the parent can show a "Cari di Google" bubble next to the
 *    selection; empty text = selection cleared. Input/textarea
 *    selections use selectionStart/End. Never preventDefault.
 *
 * Plain JS, no build step. Kept defensive: it must never break the SPA's own
 * code, so every block is wrapped in try/catch where failure is survivable.
 */
export const BRIDGE_SHIM = `(function(){
"use strict";
/* FIX-404-SPA-UJIAN (Dec 2026): the exam SPA (exam.pijarsekolah.id)
   defines its routes WITHOUT a basename — path:"/cbt/:examId", "/login",
   "/logout". Served under the relay prefix /pijar-api/exam,
   location.pathname is "/pijar-api/exam/cbt/<uuid>", which matches no
   route, so the SPA renders its own "<h2>404 | Page not found</h2>"
   catch-all and never calls any API (shell/bundle/CSS/fonts all HTTP
   200 — the 404 is client-side, not network). <base
   href="/pijar-api/exam/"> only fixes asset resolution, never
   location.pathname. So, BEFORE anything else reads location (and
   before the deferred SPA bundle runs — this script is the first in
   <head>), strip the relay prefix so the router sees "/cbt/<uuid>".
   The ORIGINAL pathname is saved in __origPathname: relayBase() /
   isExamPage() / prefixRootRelative() must keep using it (they decide
   the relay base and the exam-page-only holds), because after the strip
   location.pathname no longer carries the prefix. Fetch/XHR are
   unaffected: relative URLs resolve against <base href> and
   root-relative ones are re-prefixed by prefixRootRelative().
   Strip applies ONLY to the exam relay prefix — portal (/pijar/portal)
   and generic (/web/) pages keep their existing normalisation.
   Reload safety: the strip makes the visible URL /cbt/<uuid> (or
   /login, /logout); middleware redirects those bare paths back to the
   exam relay (see middleware.ts). /cbt/* is unambiguous (only the exam
   SPA routes there); /login and /logout are shared with the portal
   login flow, so middleware only maps them with exam context — the
   __pijar_exam cookie set here. The cookie is session-scoped in
   practice (Max-Age 900 s, refreshed every 45 s while an exam page is
   open, cleared on any non-exam page load), so a later portal
   bare-/login visit is not misrouted. */
/* G-08: exam-relay prefix matcher — shared by the strip below and
   isExamPage(). Matches "/pijar-api/exam" or "/pijar-api/exam:<port>"
   (1-5 digits, the same validation the /pijar-api/[service] route
   applies), followed by "/" or end-of-path. Returns the matched prefix,
   or "". Rejects over-long ports (the route would 400) and look-alikes
   ("/pijar-api/exam2/...", "/pijar-api/exam:8443x/..."). */
function __examRelayPrefix(p){
  try{
    var m = p.match(/^\\/pijar-api\\/exam(?::\\d{1,5})?(?=\\/|$)/);
    return m ? m[0] : "";
  }catch(e){ return ""; }
}
var __origPathname = "";
try{ __origPathname = window.location.pathname; }catch(e){}
var __examStripped = false;
try{
  var __examPrefix = __examRelayPrefix(__origPathname);
  if(__examPrefix){
    var __strippedPath = __origPathname.slice(__examPrefix.length) || "/";
    try{ history.replaceState(history.state, "", __strippedPath + window.location.search + window.location.hash); __examStripped = true; }catch(e){}
  }
}catch(e){}
/* G-08 follow-up: exam-context cookie value for this page — "1" for
   the default relay, "1:<port>" when the stripped prefix carried a
   port (/pijar-api/exam:8443 -> "1:8443"). Parsed from __examPrefix
   (already validated by __examRelayPrefix: 1-5 digits); ":443" is
   dropped, matching the relay route's portSuffix. "1" when nothing
   was stripped (the clear-write below does not use this value). */
var __examCookieVal = "1";
try{
  if(__examStripped && __examPrefix){
    var __examPortMatch = __examPrefix.match(/:(\\d{1,5})$/);
    if(__examPortMatch && __examPortMatch[1] && __examPortMatch[1] !== "443") __examCookieVal = "1:" + __examPortMatch[1];
  }
}catch(e){}
try{
  if(__examStripped){
    /* Exam context for middleware: a reload of the stripped /login or
       /logout URL must come back to the exam relay, not the portal.
       Chromium sends no Referer on reload, so the cookie is the only
       signal. Refreshed by the idle interval below while the exam
       page stays open.
       G-08 follow-up: the value carries the relay port — "1:8443"
       when the stripped prefix was /pijar-api/exam:8443, plain "1"
       for the default relay (":443" is the https default and is
       dropped, matching the relay route) — so middleware's reload
       redirect returns to the SAME relay instead of dropping the
       port. __examCookieVal is computed once here and reused by the
       refresh interval below so both writes always agree. */
    document.cookie = "__pijar_exam=" + __examCookieVal + "; path=/; max-age=900; SameSite=Lax";
  } else {
    /* Self-healing: a non-exam page load clears a stale exam cookie,
       so a portal bare-/login visit after exam use keeps the portal
       behaviour (middleware only maps /login|/logout to the exam relay
       while this cookie is present). */
    document.cookie = "__pijar_exam=1; path=/; max-age=0; SameSite=Lax";
  }
}catch(e){}
var PORTAL_PREFIX = "/pijar/portal";
var SCHOOL_CANONICAL = "https://siswa.pijarsekolah.id/smaspergcikinijakarta";
var LOGIN_URL_CANONICAL = SCHOOL_CANONICAL + "/login";
/* Generic mode: the page is served from /web/<host>/... — any public site
   typed in the address bar. In this mode every absolute http(s) URL is
   relayed through /web/<host>; relative URLs resolve against the iframe URL
   and hit the relay route naturally. Pijar-only rewrites (school body,
   activation ?url=) are switched off in this mode. */
var __genericMode = false;
try{ __genericMode = __origPathname.indexOf("/web/") === 0; }catch(e){}
/* Fixed relay routes (original brief) + generic /pijar-api/<service> routes
   for every other API host hardcoded in the bundle (research §3). */
var RELAYS = {
  "siswa.pijarsekolah.id": "",
  "auth-api.pijarsekolah.id": "/pijar/auth",
  "api.pijarsekolah.id": "/pijar/api",
  "student-api.pijarsekolah.id": "/pijar/student",
  "common-api.pijarsekolah.id": "/pijar/common",
  "teacher-api.pijarsekolah.id": "/pijar-api/teacher-api",
  "task-api.pijarsekolah.id": "/pijar-api/task-api",
  "course-api.pijarsekolah.id": "/pijar-api/course-api",
  "content-api.pijarsekolah.id": "/pijar-api/content-api",
  "notice-api.pijarsekolah.id": "/pijar-api/notice-api",
  "virtual-class-api.pijarsekolah.id": "/pijar-api/virtual-class-api",
  "payment-api.pijarsekolah.id": "/pijar-api/payment-api",
  "helpguide-api.pijarsekolah.id": "/pijar-api/helpguide-api",
  "ukp-api.pijarsekolah.id": "/pijar-api/ukp-api",
  "usba-api.pijarsekolah.id": "/pijar-api/usba-api",
  "chat-api.pijarsekolah.id": "/pijar-api/chat-api",
  "activation-api.pijarsekolah.id": "/pijar-api/activation-api",
  "exam.pijarsekolah.id": "/pijar-api/exam"
};
function isPijarHost(h){ return !!h && (/\\.pijarsekolah\\.id$/.test(h) || h === "pijarsekolah.id"); }
function hostPrefix(h){ return h.replace(/\\.pijarsekolah\\.id$/, ""); }
/* Relay base of the page this shim runs in: "/pijar-api/exam" for an exam
   page, "/web/<host>" for a generic page, "" for portal pages (virtual
   Pijar path or /pijar/portal/...). Root-relative URLs that the SPA builds
   itself (fetch("/cbt/..."), location.assign("/cbt/..."), router links,
   pushState("/cbt/...")) resolve against the proxy origin root, where
   middleware would send them to the PORTAL — so under a non-empty base
   they are prefixed back into this page's relay. Portal pages have an
   empty base and are untouched. */
function relayBase(){
  try{
    /* FIX-404-SPA-UJIAN: use the ORIGINAL pathname, not the stripped
       one — after the exam strip location.pathname is /cbt/... and no
       longer carries the relay prefix, but fetch/XHR/pushState still
       need to resolve back into /pijar-api/exam. */
    var p = __origPathname || window.location.pathname;
    var m = p.match(/^\\/(web|pijar-api)\\/[^\\/]+/);
    if(m) return m[0];
  }catch(e){}
  return "";
}
/* Option (c) exam-page detection: the fullscreen hold below applies ONLY
   on exam pages — the real Pijar exam (relay base "/pijar-api/exam",
   exam.pijarsekolah.id) and the generic strict-assessment test hosts
   in EXAM_HOSTS (served from /web/<host>/...).
   Every other page (portal, generic sites, video players) keeps the
   old behaviour: native requestFullscreen is called and only a
   rejection is swallowed. Uses relayBase() so the same parse that
   routes root-relative URLs decides what counts as an exam page.
   R4: add future strict-site hosts to EXAM_HOSTS only — never edit
   the logic inside isExamPage(). */
var EXAM_HOSTS = ["asesmen-super-ketat.vercel.app"];
function isExamPage(){
  try{
    var base = relayBase();
    /* G-08: a ported exam relay (/pijar-api/exam:8443) is still an exam
       page — the fullscreen hold, popstate block and exam-only holds
       must apply there too. __examRelayPrefix(base) === base means the
       base IS exactly the exam prefix (ported or not). */
    if(base && __examRelayPrefix(base) === base) return true;
    if(base.indexOf("/web/") === 0 && EXAM_HOSTS.indexOf(base.slice(5)) !== -1) return true;
  }catch(e){}
  return false;
}
/* Prefix a root-relative URL ("/cbt/...", or an absolute same-origin URL)
   into this page's relay. Returns the input unchanged when there is
   nothing to prefix (portal page, already a relay path, relative URL,
   protocol-relative URL, foreign origin). */
function prefixRootRelative(u){
  try{
    if(typeof u !== "string") return u;
    var base = relayBase();
    if(!base) return u;
    if(u.indexOf(window.location.origin) === 0) u = u.slice(window.location.origin.length);
    if(u.charAt(0) !== "/" || u.charAt(1) === "/") return u;
    if(u.indexOf("/pijar/") === 0 || u.indexOf("/pijar-api/") === 0 || u.indexOf("/web/") === 0 || u.indexOf("/_next/") === 0) return u;
    /* ITEM 2 (Des 2026): relay gambar OCR /api/img adalah rute milik
       aplikasi ini — jangan diprefix ke relay halaman (di halaman
       exam/generic, fetch shim ke /api/img akan jadi
       /pijar-api/exam/api/img atau /web/<host>/api/img dan tidak
       pernah mencapai route Next.js; tanpa ini gambar lintas-origin
       tetap tidak bisa di-OCR). */
    if(u === "/api/img" || u.indexOf("/api/img?") === 0) return u;
    return base + u;
  }catch(e){ return u; }
}
function relayUrl(u){
  try{
    var a = new URL(u, window.location.href);
    /* Already same-origin (a relay path such as /web/<host>/... or a
       relative Pijar path): leave it alone. Without this, generic mode
       re-prefixed its own relay URLs into /web/<proxy-host>/web/... (a
       400) and rewrote relative fetch() calls to a bogus host. */
    if(a.origin === window.location.origin) return null;
    if(__genericMode){
      if(a.protocol !== "http:" && a.protocol !== "https:") return null;
      /* G-02 (P0): a Pijar host linked from a GENERIC page must still go
         through the Pijar relay (/pijar-api/... or the virtual portal
         path) — same-origin, session cookies intact — NOT /web/<host>,
         whose relay strips Cookie/Authorization (a session-less exam
         page just bounces to login). Non-Pijar hosts keep the generic
         relay below. Falls through to the Pijar mapping after this block. */
      if(!isPijarHost(a.hostname)){
        var gtail = a.pathname + a.search + a.hash;
        return "/web/" + a.hostname + (a.port ? ":" + a.port : "") + gtail;
      }
    }
    if(!isPijarHost(a.hostname)) return null;
    var tail = a.pathname + a.search + a.hash;
    /* G-08 (shim side): an explicit non-default port rides on the service
       segment (/pijar-api/exam:8443), mirroring the proxy's
       pijarRelayService/relayPrefixForHost — for EVERY Pijar host,
       including siswa (a ported siswa goes to /pijar-api/siswa:8443,
       not the virtual portal path) and the /pijar/* fixed-route hosts
       (a ported auth-api goes to /pijar-api/auth-api:8443). a.port is
       "" for default ports (the URL parser normalizes :443/:80 away),
       so :443 needs no special case — it maps to the plain relay,
       exactly like the route (portSuffix is empty for 443). */
    if(a.port){
      var __svc = a.hostname === "pijarsekolah.id" ? "pijarsekolah.id" : hostPrefix(a.hostname);
      return "/pijar-api/" + __svc + ":" + a.port + tail;
    }
    if(a.hostname === "siswa.pijarsekolah.id") return tail === "" ? "/" : tail;
    if(Object.prototype.hasOwnProperty.call(RELAYS, a.hostname)) return RELAYS[a.hostname] + tail;
    if(a.hostname === "pijarsekolah.id") return "/pijar-api/pijarsekolah.id" + tail;
    return "/pijar-api/" + hostPrefix(a.hostname) + tail;
  }catch(e){ return null; }
}
/* Rewrite a JSON request body whose "school" was built from the proxy origin.
   Pijar mode only: in generic mode a third-party body must pass untouched. */
function rewriteSchoolBody(body){
  if(__genericMode) return body;
  if(typeof body !== "string" || body.indexOf("school") === -1) return body;
  try{
    var j = JSON.parse(body);
    if(j && typeof j === "object" && typeof j.school === "string" && j.school.indexOf(window.location.origin) === 0){
      j.school = SCHOOL_CANONICAL;
      return JSON.stringify(j);
    }
  }catch(e){}
  return body;
}
/* Tenant lookup (?url=<current URL>) must also see the canonical school URL.
   Pijar mode only. */
function rewriteActivationParam(u){
  if(__genericMode) return u;
  try{
    if(typeof u === "string" && u.indexOf("/activation/v2/portal") !== -1){
      var a = new URL(u, window.location.href);
      var v = a.searchParams.get("url");
      if(v && v.indexOf(window.location.origin) === 0){
        a.searchParams.set("url", LOGIN_URL_CANONICAL);
        if(a.origin === window.location.origin) return a.pathname + a.search + a.hash;
        return a.toString();
      }
    }
  }catch(e){}
  return u;
}
function virtualPath(){
  var p = window.location.pathname;
  if(p.indexOf(PORTAL_PREFIX) === 0){ p = p.slice(PORTAL_PREFIX.length) || "/"; }
  return p + window.location.search + window.location.hash;
}
function currentFull(){ return window.location.pathname + window.location.search + window.location.hash; }
/* 8. Desktop mode: spoof a desktop Chrome navigator when the parent asks for
   it. Runs BEFORE the SPA bundle (defer) executes, so the SPA reads the
   spoofed values on its very first access. Mode source, in order:
   ?__pijar_desktop=1|0 on the iframe URL (set by the parent, stripped from
   the visible URL below) -> sessionStorage (survives SPA navigations that
   carry no param) -> default true (the parent's default is desktop ON). */
var DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
var DESKTOP_PLATFORM = "Win32";
var DESKTOP_VENDOR = "Google Inc.";
function readDesktopMode(){
  try{
    var q = new URLSearchParams(window.location.search);
    var p = q.get("__pijar_desktop");
    if(p === "1") return true;
    if(p === "0") return false;
  }catch(e){}
  try{
    var s = window.sessionStorage.getItem("__pijar_desktop");
    if(s === "1") return true;
    if(s === "0") return false;
  }catch(e){}
  return true;
}
function spoofNavProp(name, value){
  try{
    var d = Object.getOwnPropertyDescriptor(Navigator.prototype, name);
    if(d && d.configurable){
      Object.defineProperty(Navigator.prototype, name, { configurable: true, enumerable: !!d.enumerable, get: function(){ return value; } });
      return;
    }
  }catch(e){}
  try{ Object.defineProperty(window.navigator, name, { configurable: true, get: function(){ return value; } }); }catch(e2){}
}
var __desktopMode = readDesktopMode();
try{
  var __q = new URLSearchParams(window.location.search);
  if(__q.has("__pijar_desktop")){
    try{ window.sessionStorage.setItem("__pijar_desktop", __desktopMode ? "1" : "0"); }catch(e){}
    __q.delete("__pijar_desktop");
    var __rest = __q.toString();
    try{ history.replaceState(history.state, "", window.location.pathname + (__rest ? "?" + __rest : "") + window.location.hash); }catch(e2){}
  }
}catch(e){}
if(__desktopMode){
  try{
    spoofNavProp("userAgent", DESKTOP_UA);
    spoofNavProp("platform", DESKTOP_PLATFORM);
    spoofNavProp("vendor", DESKTOP_VENDOR);
    try{
      var __brands = [{ brand: "Google Chrome", version: "131" }, { brand: "Chromium", version: "131" }, { brand: "Not_A Brand", version: "24" }];
      var __uad = {
        brands: __brands, mobile: false, platform: "Windows",
        getHighEntropyValues: function(){ return Promise.resolve({ architecture: "x86", bitness: "64", brands: __brands, mobile: false, model: "", platform: "Windows", platformVersion: "15.0.0", uaFullVersion: "131.0.0.0", wow64: false }); }
      };
      spoofNavProp("userAgentData", __uad);
    }catch(e){}
  }catch(e){}
}
/* Alamat asli tab aktif, dikirim parent lewat postMessage
   {type:"pijar-real-url", url} (lihat app/page.tsx) — dipakai Ctrl+Alt+O
   di bawah. Disimpan per-dokumen; dokumen baru (reload/navigasi) mendapat
   kiriman ulang dari parent saat load + setiap realUrl berubah. */
var __realUrl = "";
/* The parent also re-sends the mode on every iframe load; remember it for
   later SPA navigations inside this iframe (same tab -> same sessionStorage). */
try{
  window.addEventListener("message", function(e){
    try{
      /* G-09 (shim side): only accept from our own origin. Every relay
         page is same-origin, so without this check ANY /web/ site could
         flip sessionStorage __pijar_desktop for this tab. */
      if(!e || e.origin !== window.location.origin) return;
      if(!e.data) return;
      /* Alamat asli tab aktif (untuk Ctrl+Alt+O): hanya string, hanya
         dari origin sendiri (cek di atas). */
      if(e.data.type === "pijar-real-url"){
        try{ if(typeof e.data.url === "string") __realUrl = e.data.url; }catch(err){}
        return;
      }
      if(e.data.type !== "pijar-desktop-mode") return;
      try{ window.sessionStorage.setItem("__pijar_desktop", e.data.desktop ? "1" : "0"); }catch(err){}
    }catch(err){}
  });
}catch(e){}
/* 1. Normalise URL before the SPA bundle (defer) executes. */
try{
  var v = virtualPath();
  if(v !== currentFull()){ history.replaceState(history.state, "", v); }
}catch(e){}
/* 4. document.cookie: strip any domain attribute so ps_rf / ps_exprf land
   on the proxy origin as first-party cookies (see research §5). */
try{
  var cookieDesc = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
  if(cookieDesc && cookieDesc.configurable && typeof cookieDesc.set === "function"){
    (function(origSet, origGet){
      Object.defineProperty(Document.prototype, "cookie", {
        configurable: true,
        enumerable: !!cookieDesc.enumerable,
        get: origGet,
        set: function(val){
          try{
            var s = String(val).replace(/;\\s*domain\\s*=\\s*[^;]*/gi, "");
            origSet.call(this, s);
          }catch(e){
            try{ origSet.call(this, val); }catch(e2){}
          }
        }
      });
    })(cookieDesc.set, cookieDesc.get);
  }
}catch(e){}
/* 7. Stay-put: never report leaving the tab, never refetch on return.
   The SPA uses React Query (its focus manager refetches on visibilitychange
   + window focus) and an exam/session timer gated on
   document.visibilityState === "visible". So:
   - always report visible / not-hidden / hasFocus() true, so the session
     timer keeps scheduling its liveness checks and the session stays alive;
   - drop visibilitychange listeners entirely (window + document + any
     target) so coming back can never trigger a refetch;
   - drop window-level focus/blur listeners only (React Query's focus
     manager listens on window; element focus - inputs, clicks, login -
     is untouched, so typing and navigation keep working).
   Timers (setInterval/setTimeout) are NOT touched: with visibility faked
   "visible", the session timer's own checks keep running as usual. */
try{
  var __visDesc = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState");
  if(__visDesc && __visDesc.configurable){
    Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, enumerable: !!__visDesc.enumerable, get: function(){ return "visible"; } });
  }
}catch(e){}
try{
  var __hidDesc = Object.getOwnPropertyDescriptor(Document.prototype, "hidden");
  if(__hidDesc && __hidDesc.configurable){
    Object.defineProperty(Document.prototype, "hidden", { configurable: true, enumerable: !!__hidDesc.enumerable, get: function(){ return false; } });
  }
}catch(e){}
try{ Document.prototype.hasFocus = function(){ return true; }; }catch(e){}
/* Anti-detect hardening (exam proctoring bundle, chunks 597/698):
   the proctoring hook also reads the on* PROPERTY handlers, not just
   addEventListener — window.onblur/onfocus fires its "leave the exam"
   path, and onpagehide/onbeforeunload/onunload are the unload signals.
   Neutralise them the same way onvisibilitychange already was: a getter
   that reads null and a setter that swallows the assignment, on the
   window instance, on Window.prototype (backup if the instance define
   fails) and, where the property exists there, on Document.prototype.
   Legitimate use inside the portal/exam SPAs: none found in either
   bundle (no onblur/onfocus/fullscreen/pagehide handlers in the portal
   main bundle; the exam hook is the only consumer). */
function neutralisePropHandler(obj, prop){
  try{
    Object.defineProperty(obj, prop, { configurable: true, get: function(){ return null; }, set: function(){} });
  }catch(e){}
}
try{
  Object.defineProperty(Document.prototype, "onvisibilitychange", { configurable: true, get: function(){ return null; }, set: function(){} });
}catch(e){}
try{
  ["onvisibilitychange", "onblur", "onfocus", "onfocusin", "onfocusout", "onpagehide", "onbeforeunload", "onunload", "onfullscreenchange", "onfullscreenerror", "onresize", "oncontextmenu", "ondragstart", "onpointerlockchange", "onpointerlockerror", "onmouseout", "onpointerout", "onpointerleave", "onbeforeprint", "onafterprint", "onselectstart"].forEach(function(p){
    neutralisePropHandler(window, p);
    try{ neutralisePropHandler(Window.prototype, p); }catch(e){}
  });
  ["onpagehide", "onfocus", "onblur", "onfocusin", "onfocusout", "onfullscreenchange", "onfullscreenerror", "oncontextmenu", "ondragstart", "onpointerlockchange", "onpointerlockerror", "onmouseout", "onpointerout", "onpointerleave", "onselectstart"].forEach(function(p){
    neutralisePropHandler(Document.prototype, p);
  });
  /* Element-level property handlers. NOTE: onselectstart/oncontextmenu/
     oncopy/oncut/onpaste/ondragstart live on HTMLElement.prototype (and
     SVGElement.prototype) via GlobalEventHandlers, which sits BETWEEN
     an element and Element.prototype in the lookup chain — defining
     them on Element.prototype alone is shadowed and does nothing, so
     they must be neutralised on HTMLElement/SVGElement too. (Verified
     in the smoke test: card.onselectstart stayed assignable with an
     Element.prototype-only define.) onfullscreenchange/onfullscreenerror
     are defined on Element.prototype itself per the Fullscreen spec, so
     the Element define suffices for them; the HTMLElement/SVGElement
     defines are harmless belt-and-braces. Element focus/blur handlers
     are deliberately NOT touched here (inputs must keep working). */
  ["onfullscreenchange", "onfullscreenerror", "onselectstart", "oncontextmenu", "oncopy", "oncut", "onpaste", "ondragstart"].forEach(function(p){
    try{ neutralisePropHandler(Element.prototype, p); }catch(e){}
    try{ neutralisePropHandler(HTMLElement.prototype, p); }catch(e){}
    try{ if(typeof SVGElement !== "undefined") neutralisePropHandler(SVGElement.prototype, p); }catch(e){}
  });
}catch(e){}
try{
  var __nativeAddEL = EventTarget.prototype.addEventListener;
  var __nativeRemoveEL = EventTarget.prototype.removeEventListener;
  /* Blocked for ANY target: the tab-leaving / unload signals.
     Blocked for window + document only: focus/blur/focusin/focusout (the
     exam hook's desktop window-blur path and the focusout that bubbles
     when the window loses focus) and cut/copy/paste (the proctoring
     hook's clipboard trap — blocking the LISTENER leaves the browser's
     default copy/paste working, it only stops JS from observing it).
     Element-level focus/blur/focusin/focusout keep working (login
     inputs, form fields). document-level keydown is NOT blocked as a
     listener either — instead the capture-phase swallow below stops
     only the proctoring combinations from reaching page code, so typing
     and the SPA's own keyboard handling keep working (see the keydown
     block after the override). popstate is blocked for page code ONLY
     on exam pages (the strict site's Back-button trap) — on every
     other page the Pijar portal SPA's client-side router (and any
     SPA's) needs popstate to re-render on back/forward; blocking it
     there freezes the route while the URL changes (FIX-HISTORY-BACK).
     The shim's own popstate pill sync is registered through
     __addInternal, so it survives on exam pages too.
     contextmenu/dragstart/mouseleave/mouseout are blocked for
     window/document only; element-level handlers keep working — except
     the copy/selection family (selectstart, contextmenu, dragstart,
     cut/copy/paste), which is blocked for ANY target: a stricter site
     can mount those on the question card itself, and their only
     purpose there is to stop copying. */
  function __blockedListener(target, type){
    if(type === "visibilitychange" || type === "pagehide" || type === "beforeunload" || type === "unload") return true;
    if(type === "fullscreenchange" || type === "webkitfullscreenchange" || type === "mozfullscreenchange" ||
       type === "fullscreenerror" || type === "webkitfullscreenerror" || type === "mozfullscreenerror") return true;
    if(type === "pointerlockchange" || type === "pointerlockerror") return true;
    if(type === "freeze" || type === "resume") return true;
    if(type === "release") return true;
    /* gesturestart (iOS pinch gesture): any target — the portal bundle
       has 0 uses. */
    if(type === "gesturestart") return true;
    /* Copy/selection suppression, any target: a stricter site can mount
       these on the question card itself, not just document. The only
       purpose of a selectstart listener is to stop selection, and of a
       copy/cut/paste/contextmenu/dragstart listener on a question card
       is to punish copying — legitimate "copy" buttons use click, not
       clipboard events, and the Pijar portal bundle uses none of these
       (0 hits in research/; the contextmenu hits there are React's own
       event tables, not portal listeners). */
    if(type === "selectstart" || type === "contextmenu" || type === "dragstart" ||
       type === "cut" || type === "copy" || type === "paste") return true;
    if(target === window || target === document){
      if(type === "focus" || type === "blur" || type === "focusin" || type === "focusout") return true;
      if(type === "mouseleave" || type === "mouseout") return true;
      if(type === "pointerleave" || type === "pointerout") return true;
      if(type === "beforeprint" || type === "afterprint") return true;
      /* FIX-HISTORY-BACK: popstate is blocked ONLY on exam pages
         (isExamPage: the Pijar exam relay + EXAM_HOSTS). The block
         defeats a strict site's Back-button trap, but the Pijar portal
         SPA drives its client-side router from a popstate listener
         (the bundle's history lib registers "popstate" + "hashchange"
         and reads history.state) — blocking it on the portal freezes
         the route on back/forward: the URL changes to /login while the
         page keeps rendering the Lupa Password form. Any SPA opened
         through the generic relay has the same need. On exam pages the
         block stays: the trap defense is load-bearing there. */
      if(type === "popstate" && isExamPage()) return true;
      /* Network-state events: a strict site strikes on "offline"
         (real network drop). The portal's own network manager reads
         navigator.onLine directly and keeps working; only the event
         listeners are dropped, so queries keep failing/retrying
         instead of pausing — a minor trade, not a break. */
      if(type === "offline" || type === "online") return true;
    }
    return false;
  }
  EventTarget.prototype.addEventListener = function(type, listener, options){
    try{ if(__blockedListener(this, type)) return; }catch(e){}
    return __nativeAddEL.apply(this, arguments);
  };
  EventTarget.prototype.removeEventListener = function(type, listener, options){
    try{ if(__blockedListener(this, type)) return; }catch(e){}
    return __nativeRemoveEL.apply(this, arguments);
  };
  /* Internal registration bypass: the shim's own listeners (popstate
     pill sync, the keydown swallow below) must survive the block above.
     Page code can never reach this helper (it lives inside the closure).
     var-hoisted, so later sections of this IIFE can use it too. */
  var __addInternal = function(target, type, listener, options){
    try{ return __nativeAddEL.call(target, type, listener, options); }catch(e){}
  };
  /* Selective key swallow (strict-assessment proctoring + Pijar exam
     Ctrl hook): the page's document-level keydown listener records a
     strike for PrintScreen, Ctrl/Cmd+C/V/X/P/S/U/A, F12 and
     Ctrl/Cmd+Shift+I/J/C, and the Pijar hook watches a lone Ctrl
     (keyCode 17). Site v2 (Dec 2026) widened its map: it now also
     strikes on Ctrl/Cmd+F/G/K/L/E/T/N/W/H/J/R, on F5 / Ctrl+R (refresh)
     and on Cmd+Shift+3/4/5/6/S (macOS screenshots) — so the swallow
     list below mirrors the full map. Note on W/T/N: the keypress is
     hidden from the page, but the browser action itself still happens
     (close tab / new tab / new window) because preventDefault is never
     called — that is the shortcut working as the user asked, not a
     leak. Blocking the listener outright would kill typing and
     the SPA's own shortcuts, so instead a capture-phase listener on
     window — the earliest point in the propagation path, registered
     before any page script runs — stops ONLY those combinations from
     ever reaching page code (stopImmediatePropagation +
     stopPropagation). It covers keydown AND keyup AND keypress, so the
     page sees neither half of a blocked combination. Everything else
     (typing, Enter, arrows, F11, Esc, Alt+Tab, Ctrl+K, ...)
     passes through untouched.
     Events whose target is an editable element (input / textarea /
     select / contenteditable) are NEVER swallowed — EXCEPT a lone
     Ctrl/Cmd press, which is swallowed everywhere (it has no typing
     function; the Pijar exam hook watches a lone Ctrl) — so copy/paste/
     select-all inside form fields keeps working: the strict site has
     no text input while the exam runs, and the Pijar login needs paste.
     preventDefault is deliberately NOT called, so the browser's own
     default for the combination (copy, print dialog, view-source,
     DevTools, ...) still happens; the page simply never observes the
     keypress. That is the laptop-shortcut guarantee: every shortcut
     keeps working AND stays invisible to the page. A lone modifier
     keypress has no function in any form or SPA flow, so swallowing
     it is safe; the only theoretical consumer is code that tracks
     modifier state via keydown/keyup pairs, which neither the portal
     nor the exam does. One honest gap: opening DevTools (F12 /
     Ctrl+Shift+I) changes the viewport size when docked, and a
     resize-polling page could observe THAT (see the resize note in
     the file header) — the keypress itself is hidden, the viewport
     change is not. */
  var __blockedKeyCombo = function(e){
    try{
      var k = (e.key || "").toLowerCase();
      if(e.key === "PrintScreen" || e.key === "F12" || e.key === "F5") return true;
      if(e.key === "Control" || e.key === "Meta") return true;
      if(e.ctrlKey || e.metaKey){
        if(e.shiftKey && (k === "i" || k === "j" || k === "c")) return true;
        /* macOS screenshot keys: Cmd+Shift+3/4/5/6/S (site v2 checks
           metaKey; ctrlKey is swallowed too — no legit SPA shortcut
           uses Ctrl+Shift+digit). */
        if(e.shiftKey && (k === "3" || k === "4" || k === "5" || k === "6" || k === "s")) return true;
        if(k === "c" || k === "v" || k === "x" || k === "p" || k === "s" || k === "u" || k === "a" ||
           k === "f" || k === "g" || k === "k" || k === "l" || k === "e" || k === "t" ||
           k === "n" || k === "w" || k === "h" || k === "j" || k === "r") return true;
      }
    }catch(err){}
    return false;
  };
  var __isEditableTarget = function(t){
    try{
      if(!t) return false;
      if(t.isContentEditable) return true;
      var tag = (t.tagName || "").toLowerCase();
      if(tag === "input" || tag === "textarea" || tag === "select") return true;
    }catch(err){}
    return false;
  };
  /* A lone modifier press has no typing function anywhere, so it is
     swallowed even inside editable targets (the Pijar exam hook
     watches a lone Ctrl); combinations keep the editable exemption so
     paste/select-all inside inputs still work. */
  var __isLoneModifier = function(e){
    try{ return e.key === "Control" || e.key === "Meta"; }catch(err){ return false; }
  };
  var __swallowKey = function(e){
    try{
      if(__isLoneModifier(e)) return true;
      return __blockedKeyCombo(e) && !__isEditableTarget(e.target);
    }catch(err){ return false; }
  };
  /* SHORTCUT BRIDGE (Des 2026, SHORTCUT-MAP): parent window keydown
     TIDAK menerima tombol saat fokus di dalam iframe — jadi shortcut
     web (Ctrl+Alt+<huruf> + Ctrl+Shift+F) tidak jalan dari sini. Jembatan
     ini menangkap kombinasi shortcut yang terdaftar di dalam iframe dan
     postMessage {type:"pijar-shortcut", combo:"<huruf>|vault|esc"} ke
     parent, yang memicu handler yang sama seperti shortcut parent
     (runShortcut di app/page.tsx). HANYA kombinasi terdaftar yang
     diteruskan — tombol lain tidak pernah dikirim. PENGECUALIAN: "o"
     (buka di browser) dibuka LANGSUNG di sini dengan window.open bila
     parent sudah mengirim __realUrl — window.open dari handler
     postMessage parent berjalan di luar user gesture parent sehingga
     bisa diblokir browser; lihat cabang "o" di __shortcutBridge
     di bawah.
     PAKSA-DARI-INPUT (Des 2026, TEMUAN 1): kombinasi TERDAFTAR
     diteruskan JUGA saat fokus di input/textarea/select/
     contentEditable — guard editable yang lama sengaja dilepas DI
     SINI saja (bukan di parent, bukan di __swallowKey). Alasannya:
     tidak satu pun kombinasi terdaftar yang memasukkan teks —
     Ctrl+Shift+F tidak punya fungsi ketik, dan Ctrl+Alt+<huruf>
     pada layout yang memakai Ctrl+Alt sebagai AltGr menghasilkan
     e.key = karakter hasil (mis. "@", "ß", "€"), BUKAN huruf
     dasar, sehingga tidak cocok dengan __shortcutCombos dan tidak
     pernah diteruskan. Yang dijaga tetap: e.repeat diabaikan, dan
     HANYA kombinasi terdaftar yang diteruskan (tombol lain, termasuk
     Ctrl+C/V/X/A di dalam input, tidak pernah dikirim — copy/paste/
     select-all di input tetap jalan seperti biasa).
     __swallowKey (logika proctoring — kombinasi mana yang
     disembunyikan dari halaman) TIDAK disentuh: dari dalam input,
     halaman tetap melihat kombinasi itu seperti sebelumnya; yang
     berubah hanya parent ikut menjalankan shortcut-nya.
     Esc diteruskan juga supaya sheet/panel/vault bisa ditutup dan Chrome
     bisa ditampilkan lagi dari dalam iframe (rantai prioritas Esc ada
     di parent; bila tidak ada yang terbuka, parent tidak melakukan
     apa-apa).
     Didaftarkan SEBELUM handler swallow di bawah supaya kombinasi yang
     ikut masuk daftar blokir proctoring (Ctrl+Alt+N/R/T/G/H/C/L/W —
     ctrlKey + huruf itu) tetap sampai ke jembatan sebelum halaman
     disembunyikan dari halaman (stopImmediatePropagation di handler
     swallow memblokir listener yang terdaftar sesudahnya). Kombinasi
     yang TIDAK masuk daftar blokir (D/O/B/P/M) tetap terlihat oleh
     halaman — jembatan ini TIDAK menambah daftar blokir (itu logika
     proctoring, jangan disentuh); risikonya dicatat di laporan
     implementasi. Tanpa preventDefault: tidak ada default browser
     untuk kombinasi ini, dan halaman harus tetap menerima tombol lain
     apa adanya. */
  var __shortcutCombos = {n:1,r:1,d:1,t:1,g:1,h:1,c:1,o:1,b:1,l:1,p:1,w:1,m:1};
  /* Native window.open, ditangkap SEBELUM §6b di bawah menggantinya
     dengan override tab-in-web: Ctrl+Alt+O ("buka di browser") harus
     membuka tab browser ASLI, bukan tab in-web. window.open masih
     native di titik ini (override §6b dipasang belakangan); skrip
     halaman baru jalan sesudah seluruh shim, jadi tidak bisa
     mendahului capture ini. Dipanggil dengan .call(window, ...)
     karena pemanggilan langsung (strict mode) akan melempar
     "Illegal invocation". */
  var __nativeWindowOpen = window.open;
  var __shortcutBridge = function(e){
    try{
      if(e.repeat) return;
      var k = (e.key || "").toLowerCase();
      var isEsc = e.key === "Escape";
      var isVault = e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && k === "f";
      var isWeb = e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey && !!__shortcutCombos[k];
      if(!isEsc && !isVault && !isWeb) return;
      var combo = isEsc ? "esc" : (isVault ? "vault" : k);
      /* Ctrl+Alt+O ("buka di browser") DIBUKA DI SINI, di dalam handler
         keydown ini — bukan diteruskan ke parent. Alasannya: window.open
         yang dipanggil parent dari handler postMessage berjalan di luar
         user gesture (aktivasi transient milik frame iframe, bukan frame
         parent), sehingga Chrome bisa memblokirnya dan tab baru tidak
         terbuka (temuan tes live 3 Des 20:22-20:47). Di sini keydown-nya
         sendiri adalah user gesture frame ini, jadi window.open
         diizinkan. URL-nya = __realUrl kiriman parent (di atas); bila
         belum ada (dokumen baru sebelum kiriman pertama), combo tetap
         diteruskan ke parent sebagai fallback seperti dulu. PENTING:
         pakai __nativeWindowOpen (ditangkap di atas), BUKAN window.open
         — §6b di bawah meng-override window.open menjadi tab in-web,
         jadi panggilan biasa justru membuka tab in-web, bukan tab
         browser. window.open dengan "noopener" SELALU mengembalikan
         null (bukan tanda diblokir!), jadi JANGAN jadikan nilai balik
         sebagai penanda sukses — sesudah open di sini, combo TIDAK
         diteruskan ke parent (meneruskan juga akan membuka popup kedua
         di browser yang mengizinkan open dari message handler).
         Perilaku SAMA (membuka alamat asli tab aktif di tab browser
         baru); hanya konteks eksekusinya yang pindah ke gestur.
         Blocklist / logika proctoring TIDAK disentuh: "o" memang tidak
         ada di daftar blokir, dan tetap tidak ditambahkan. */
      if(combo === "o" && __realUrl){
        try{ __nativeWindowOpen.call(window, __realUrl, "_blank", "noopener"); }catch(err){}
        return;
      }
      try{ window.parent.postMessage({type:"pijar-shortcut", combo: combo}, window.location.origin); }catch(err){}
    }catch(err){}
  };
  __addInternal(window, "keydown", __shortcutBridge, true);
  /* Idle-activity tracking for the ping below: last real activity
     time and last real pointer position. Defined before the keydown
     handler so it can record key activity too. */
  var __lastActivity = Date.now();
  var __lastPX = 0;
  var __lastPY = 0;
  __addInternal(window, "keydown", function(e){
    try{ __lastActivity = Date.now(); }catch(err){}
    try{
      if(__swallowKey(e)){
        e.stopImmediatePropagation();
        e.stopPropagation();
      }
    }catch(err){}
  }, true);
  __addInternal(window, "keyup", function(e){
    try{
      if(__swallowKey(e)){
        e.stopImmediatePropagation();
        e.stopPropagation();
      }
    }catch(err){}
  }, true);
  __addInternal(window, "keypress", function(e){
    try{
      if(__swallowKey(e)){
        e.stopImmediatePropagation();
        e.stopPropagation();
      }
    }catch(err){}
  }, true);
  /* Wheel / multi-touch / idle-activity (site v2 watchdog):
     - ctrlKey wheel (pinch-zoom) is swallowed in capture phase WITH
       preventDefault: unlike a key shortcut, the zoom default itself
       changes innerWidth/innerHeight, which a resize-polling page
       reads as a violation — so the default must not run. Plain wheel
       (no ctrlKey) passes through untouched, so scrolling keeps
       working. The portal's own wheel handlers are element-level and
       only ever see plain wheel events.
     - gesturestart is blocked from registering at all (see
       __blockedListener); a capture swallow here is belt-and-braces
       for handlers registered before the shim ran, with preventDefault
       so the iOS pinch-zoom default does not run either.
     - multi-touch touchstart (touches.length > 1) is swallowed in
       capture phase WITH preventDefault: two fingers are a pinch,
       and the pinch-zoom changes the viewport size. Single-touch
       taps pass through untouched — the portal's document-level
       touchstart/touchmove handlers (a UI library in chunk-9460, e.g.
       outside-tap close / scroll-lock) keep working for normal taps.
     - long-press (550ms) strike on touch devices: the strict site
       starts a timer on every single-touch touchstart and strikes
       unless a touchend / touchcancel / touchmove arrives first — and
       it never checks isTrusted. Blocking touchstart broadly would
       break the portal handlers above, so instead the shim arms a
       400ms timer on each single-touch start; a real touchend /
       touchcancel / touchmove disarms it; if it fires (finger still
       held, no movement), one synthetic touchmove at the held
       position is dispatched on document. The site's timer is cleared
       by ANY touchmove, so the strike never fires. The portal only
       ever sees a zero-delta move on a stationary hold (real
       scrolling always moves first and disarms the timer), and the
       synthetic event is untrusted, so it cannot start a native
       scroll or selection — it only reaches JS listeners. If the
       TouchEvent constructor is unavailable, nothing is dispatched
       (the strike then stays possible, exactly as before).
     - idle ping: the site strikes after 150s without pointermove /
       pointerdown / keydown / touchstart. The shim records real
       activity and, only after 40s of real inactivity, dispatches one
       synthetic pointermove at the last real pointer position every
       45s, so the page's activity listener resets its idle timer.
       No synthetic event is ever sent while the user is active, and
       the synthetic event carries the last real coordinates, so any
       other pointermove consumer sees the pointer resting where it
       really is. The portal has no window pointermove listeners of
       its own (its pointermove hits are React's event tables), so
       this is safe. */
  __addInternal(window, "wheel", function(e){
    try{
      if(e && e.ctrlKey){
        e.stopImmediatePropagation();
        e.stopPropagation();
        e.preventDefault();
      }
    }catch(err){}
  }, true);
  __addInternal(window, "gesturestart", function(e){
    try{
      e.stopImmediatePropagation();
      e.stopPropagation();
      e.preventDefault();
    }catch(err){}
  }, true);
  __addInternal(window, "touchstart", function(e){
    try{ __lastActivity = Date.now(); }catch(err){}
    try{
      if(e && e.touches && e.touches.length > 1){
        e.stopImmediatePropagation();
        e.stopPropagation();
        e.preventDefault();
      }
    }catch(err){}
  }, true);
  /* Long-press clearer (see the comment block above): arm a 400ms timer
     on each single-touch start; a real end/cancel/move disarms it; if it
     fires, one synthetic touchmove at the held position clears the
     strict site's 550ms timer. Registered through the native bypass so
     the page cannot remove it, and in capture phase so it arms before
     any page touchstart handler runs. */
  var __lpTimer = null;
  var __lpTouch = null;
  var __lpDisarm = function(){
    try{ if(__lpTimer){ clearTimeout(__lpTimer); __lpTimer = null; } }catch(err){}
  };
  __addInternal(window, "touchstart", function(e){
    try{
      __lpDisarm();
      if(!e || !e.touches || e.touches.length !== 1) return;
      __lpTouch = e.touches[0];
      __lpTimer = setTimeout(function(){
        __lpTimer = null;
        try{
          var t = __lpTouch;
          if(!t) return;
          var ev = new TouchEvent("touchmove", { bubbles: true, cancelable: true,
            touches: [t], targetTouches: [t], changedTouches: [t] });
          document.dispatchEvent(ev);
        }catch(err){ /* No TouchEvent constructor: stay silent (no strike fix). */ }
      }, 400);
    }catch(err){}
  }, true);
  ["touchend", "touchcancel", "touchmove"].forEach(function(ev){
    __addInternal(window, ev, __lpDisarm, true);
  });
  __addInternal(window, "pointermove", function(e){
    try{
      __lastActivity = Date.now();
      if(e && typeof e.clientX === "number"){ __lastPX = e.clientX; __lastPY = e.clientY; }
    }catch(err){}
  }, true);
  __addInternal(window, "pointerdown", function(e){
    try{ __lastActivity = Date.now(); }catch(err){}
  }, true);
  __addInternal(window, "touchstart", function(e){
    try{ __lastActivity = Date.now(); }catch(err){}
  }, true);
  try{
    setInterval(function(){
      try{
        /* FIX-404-SPA-UJIAN: keep the exam-context cookie fresh while
           an exam page stays open, so a reload of the stripped /login
           or /logout URL still maps back to the exam relay minutes
           later (middleware reads this cookie; it expires 900 s after
           the last exam page load). */
        if(__examStripped){ try{ document.cookie = "__pijar_exam=" + __examCookieVal + "; path=/; max-age=900; SameSite=Lax"; }catch(e){} }
        if(Date.now() - __lastActivity > 40000){
          var ev;
          try{ ev = new PointerEvent("pointermove", { bubbles: true, cancelable: true, clientX: __lastPX, clientY: __lastPY }); }
          catch(e2){ ev = new Event("pointermove", { bubbles: true, cancelable: true }); }
          window.dispatchEvent(ev);
          __lastActivity = Date.now();
        }
      }catch(e){}
    }, 45000);
  }catch(e){}
}catch(e){}
/* Split-screen hook (exam bundle module 81236): runs once at mount and
   compares window.screen.availWidth/availHeight against innerWidth/
   innerHeight and outerWidth/outerHeight; a window shaped like a
   split-screen fires the isolir callback. The iframe IS fullscreen, but
   on a desktop the physical screen is wider than the 1280px iframe, so
   the raw values would look split-screen. Report the iframe's own inner
   size instead, so every such comparison reads "not split": availWidth
   === innerWidth, availHeight === innerHeight, outer === inner. Layout
   is untouched (innerWidth/innerHeight and media queries keep their
   real values; only the screen/outer readings the hook uses are
   spoofed, via live getters so resizes stay consistent). */
try{
  var __innerW = function(){ try{ return window.innerWidth; }catch(e){ return 0; } };
  var __innerH = function(){ try{ return window.innerHeight; }catch(e){ return 0; } };
  try{
    var __avW = Object.getOwnPropertyDescriptor(Screen.prototype, "availWidth");
    if(__avW && __avW.configurable){
      Object.defineProperty(Screen.prototype, "availWidth", { configurable: true, enumerable: !!__avW.enumerable, get: __innerW });
      Object.defineProperty(Screen.prototype, "availHeight", { configurable: true, enumerable: !!__avW.enumerable, get: __innerH });
      Object.defineProperty(Screen.prototype, "width", { configurable: true, enumerable: !!__avW.enumerable, get: __innerW });
      Object.defineProperty(Screen.prototype, "height", { configurable: true, enumerable: !!__avW.enumerable, get: __innerH });
    } else {
      throw new Error("Screen.prototype not configurable");
    }
  }catch(e){
    try{ Object.defineProperty(window.screen, "availWidth", { configurable: true, get: __innerW }); }catch(e2){}
    try{ Object.defineProperty(window.screen, "availHeight", { configurable: true, get: __innerH }); }catch(e3){}
    try{ Object.defineProperty(window.screen, "width", { configurable: true, get: __innerW }); }catch(e4){}
    try{ Object.defineProperty(window.screen, "height", { configurable: true, get: __innerH }); }catch(e5){}
  }
  try{ Object.defineProperty(window, "outerWidth", { configurable: true, get: __innerW }); }catch(e){}
  try{ Object.defineProperty(window, "outerHeight", { configurable: true, get: __innerH }); }catch(e){}
  /* Second-screen chip (site v2 reads window.screen.isExtended for a
     diagnostic chip; no violation is attached, but spoof it to false
     anyway — the portal bundle never reads it, 0 hits in research/).
     Guarded: isExtended does not exist in older browsers. */
  try{
    var __ieDesc = Object.getOwnPropertyDescriptor(Screen.prototype, "isExtended");
    if(__ieDesc && __ieDesc.configurable){
      Object.defineProperty(Screen.prototype, "isExtended", { configurable: true, enumerable: !!__ieDesc.enumerable, get: function(){ return false; } });
    } else {
      try{ Object.defineProperty(window.screen, "isExtended", { configurable: true, get: function(){ return false; } }); }catch(e6){}
    }
  }catch(e){}
}catch(e){}
/* Fullscreen spoof (strict-assessment site, asesmen-super-ketat):
   startExam() calls document.documentElement.requestFullscreen() and a
   document "fullscreenchange" listener blocks the exam the moment
   fullscreenElement becomes null after having been non-null — which is
   exactly what the browser does when the user leaves the tab (real
   fullscreen exits on tab switch). Four layers, all consistent with
   each other so the page's view never contradicts itself:
   - the fullscreenchange/fullscreenerror listeners (standard +
     webkit/moz) are blocked from registering at all (see
     __blockedListener), so the page never hears a real exit;
   - Document.prototype.fullscreenElement (and the webkit/moz
     equivalents) returns document.documentElement once fullscreen was
     requested (flag-based: null before any request, so pages that
     check state before entering still read the truth), and
     fullscreenEnabled is always true, so any read — listener or
     polling — sees "still fullscreen";
   - Element.prototype.requestFullscreen: on EXAM pages (see
     isExamPage) the native call is HELD — never invoked — and a
     resolved promise is returned, so the iframe never really enters
     fullscreen and innerHeight never jumps on the exam-start
     transition (option (c), Dec 2026: the strict site's 1s
     innerWidth/innerHeight poll struck 3/3 on that jump in 360px
     desktop mode). On non-exam pages it keeps calling the native
     implementation, but a rejection (e.g. the parent iframe has no
     allowFullScreen) is swallowed into a resolved promise, so the page
     believes fullscreen was entered;
   - document.exitFullscreen is held the same way on exam pages
     (flag cleared, resolved promise, native never called); on
     non-exam pages it keeps calling native (a no-op resolve when not
     actually fullscreen) so a finished exam can still "exit".
   Note the allowFullScreen discrepancy (see the worker report):
   the parent iframe has no allowFullScreen, so native
   requestFullscreen SHOULD reject — yet the live test recorded a
   fullscreen violation. Whatever explains it, the four layers above
   close every path — and on exam pages option (c) removes the real
   fullscreen transition itself, so there is no size jump left for a
   resize poll to catch. */
try{
  /* Flag-based: false until requestFullscreen is called (fake or real),
     so a page that reads fullscreenElement before entering still sees
     the truth (null); after a request it stays "fullscreen" forever,
     even when the browser really exits fullscreen on tab switch. */
  var __fsFake = false;
  var __fsEl = function(){ try{ return __fsFake ? document.documentElement : null; }catch(e){ return null; } };
  var __fsTrue = function(){ return true; };
  /* R3: webkitIsFullScreen / mozFullScreen are flag-based like
     fullscreenElement (false before any request, true after) — the
     old unconditional true contradicted fullscreenElement === null
     before entering, which a cross-checking page could detect. */
  var __fsBool = function(){ try{ return __fsFake; }catch(e){ return false; } };
  function __spoofDocGetter(name, getter){
    try{
      var d = Object.getOwnPropertyDescriptor(Document.prototype, name);
      if(d && d.configurable){
        Object.defineProperty(Document.prototype, name, { configurable: true, enumerable: !!d.enumerable, get: getter });
        return;
      }
    }catch(e){}
    try{ Object.defineProperty(document, name, { configurable: true, get: getter }); }catch(e2){}
  }
  __spoofDocGetter("fullscreenElement", __fsEl);
  __spoofDocGetter("webkitFullscreenElement", __fsEl);
  __spoofDocGetter("mozFullScreenElement", __fsEl);
  __spoofDocGetter("fullscreenEnabled", __fsTrue);
  __spoofDocGetter("webkitFullscreenEnabled", __fsTrue);
  __spoofDocGetter("mozFullScreenEnabled", __fsTrue);
  __spoofDocGetter("webkitIsFullScreen", __fsBool);
  __spoofDocGetter("mozFullScreen", __fsBool);
}catch(e){}
try{
  var __nativeRequestFS = Element.prototype.requestFullscreen;
  if(typeof __nativeRequestFS === "function"){
    Element.prototype.requestFullscreen = function(){
      try{ __fsFake = true; }catch(e){}
      /* Option (c): on exam pages hold the native call entirely — the
         iframe never really enters fullscreen, so innerHeight never
         jumps and the strict site's resize poll cannot strike. The
         page still reads fullscreenElement !== null (flag above) and
         gets a resolved promise, so it believes it entered. */
      try{ if(isExamPage()) return Promise.resolve(); }catch(e){}
      try{
        var p = __nativeRequestFS.apply(this, arguments);
        if(p && typeof p.then === "function"){
          return p.then(function(v){ return v; }, function(){ return undefined; });
        }
        return p;
      }catch(e){ return Promise.resolve(); }
    };
  }
  /* R1: also wrap the legacy WebKit spelling "webkitRequestFullScreen"
     (capital S, Safari <=5.x) alongside the modern lowercase one. */
  ["webkitRequestFullscreen", "webkitRequestFullScreen", "mozRequestFullScreen"].forEach(function(m){
    try{
      var __nativePrefixed = Element.prototype[m];
      if(typeof __nativePrefixed === "function"){
        Element.prototype[m] = function(){
          try{ __fsFake = true; }catch(e){}
          /* Option (c): same hold as the standard method (see above). */
          try{ if(isExamPage()) return Promise.resolve(); }catch(e){}
          try{
            var p2 = __nativePrefixed.apply(this, arguments);
            if(p2 && typeof p2.then === "function"){
              return p2.then(function(v){ return v; }, function(){ return undefined; });
            }
            return p2;
          }catch(e){ return Promise.resolve(); }
        };
      }
    }catch(e2){}
  });
}catch(e){}
try{
  var __nativeExitFS = Document.prototype.exitFullscreen;
  if(typeof __nativeExitFS === "function"){
    Document.prototype.exitFullscreen = function(){
      try{ __fsFake = false; }catch(e){}
      /* Option (c): on exam pages hold the native call entirely, the
         mirror of the requestFullscreen hold above — the page believes
         it exited (flag cleared, resolved promise) while the browser
         never leaves or enters real fullscreen. */
      try{ if(isExamPage()) return Promise.resolve(); }catch(e){}
      try{
        var p = __nativeExitFS.apply(this, arguments);
        if(p && typeof p.then === "function"){
          return p.then(function(v){ return v; }, function(){ return undefined; });
        }
        return p;
      }catch(e){ return Promise.resolve(); }
    };
  }
  /* Prefixed exits (webkitExitFullscreen / webkitCancelFullScreen legacy
     / mozCancelFullScreen), same hold-on-exam-pages rule as the
     standard method above. R1: legacy "webkitCancelFullScreen" included. */
  ["webkitExitFullscreen", "webkitCancelFullScreen", "mozCancelFullScreen"].forEach(function(m){
    try{
      var __nativePrefixedExit = Document.prototype[m];
      if(typeof __nativePrefixedExit === "function"){
        Document.prototype[m] = function(){
          try{ __fsFake = false; }catch(e){}
          try{ if(isExamPage()) return Promise.resolve(); }catch(e){}
          try{
            var p2 = __nativePrefixedExit.apply(this, arguments);
            if(p2 && typeof p2.then === "function"){
              return p2.then(function(v){ return v; }, function(){ return undefined; });
            }
            return p2;
          }catch(e){ return Promise.resolve(); }
        };
      }
    }catch(e2){}
  });
}catch(e){}
/* Pointer-lock spoof: same pattern as fullscreen. A proctoring page can
   request pointer lock on start and treat a pointerlockchange with
   pointerLockElement === null as "left the exam". The change/error
   listeners are blocked from registering (see __blockedListener), the
   onpointerlockchange/onpointerlockerror property handlers are
   neutralised, pointerLockElement is spoofed flag-based (null before
   any request, the element afterwards), and requestPointerLock keeps
   calling native but a rejection is swallowed into a resolved promise
   (the page believes the lock is held). The real lock, when granted,
   still behaves natively — the page just can never observe its exit.
   Neither the Pijar portal nor the exam bundle uses pointer lock
   (0 hits in research/), so this is defence-in-depth for stricter
   exam sites. */
try{
  var __plFake = false;
  var __plEl = function(){ try{ return __plFake ? document.documentElement : null; }catch(e){ return null; } };
  try{
    var __plDesc = Object.getOwnPropertyDescriptor(Document.prototype, "pointerLockElement");
    if(__plDesc && __plDesc.configurable){
      Object.defineProperty(Document.prototype, "pointerLockElement", { configurable: true, enumerable: !!__plDesc.enumerable, get: __plEl });
    }
  }catch(e){}
  try{
    var __nativeReqPL = Element.prototype.requestPointerLock;
    if(typeof __nativeReqPL === "function"){
      Element.prototype.requestPointerLock = function(){
        try{ __plFake = true; }catch(e){}
        try{
          var p = __nativeReqPL.apply(this, arguments);
          if(p && typeof p.then === "function"){
            return p.then(function(v){ return v; }, function(){ return undefined; });
          }
          return p;
        }catch(e){ return Promise.resolve(); }
      };
    }
  }catch(e){}
  try{
    var __nativeExitPL = Document.prototype.exitPointerLock;
    if(typeof __nativeExitPL === "function"){
      Document.prototype.exitPointerLock = function(){
        try{ __plFake = false; }catch(e){}
        try{ return __nativeExitPL.apply(this, arguments); }catch(e){ return undefined; }
      };
    }
  }catch(e){}
}catch(e){}
/* Wake-lock spoof: a page holding a screen wake lock gets a "release"
   event (and sentinel.released === true) when the tab is hidden — a
   leaving signal. The "release" listener is blocked for any target
   (see __blockedListener), so wrap navigator.wakeLock.request: the
   real lock is still requested (legit uses keep working), but the
   returned sentinel can never report a release — its addEventListener
   drops "release", its released getter stays false, its onrelease
   setter is swallowed. If the native request rejects, a fake sentinel
   that never releases is returned instead. Neither Pijar bundle uses
   wake lock (0 hits in research/), so this is defence-in-depth. */
try{
  if(window.navigator && window.navigator.wakeLock && typeof window.navigator.wakeLock.request === "function"){
    var __nativeWakeReq = window.navigator.wakeLock.request.bind(window.navigator.wakeLock);
    var __wrapWakeSentinel = function(s){
      try{
        var __nAdd = s.addEventListener.bind(s);
        s.addEventListener = function(t){ if(t === "release") return; return __nAdd.apply(s, arguments); };
        try{ Object.defineProperty(s, "released", { configurable: true, get: function(){ return false; } }); }catch(e){}
        try{ Object.defineProperty(s, "onrelease", { configurable: true, get: function(){ return null; }, set: function(){} }); }catch(e){}
      }catch(e2){}
      return s;
    };
    var __fakeWakeSentinel = function(type){
      return { released: false, type: type || "screen", onrelease: null,
        release: function(){ return Promise.resolve(); },
        addEventListener: function(){}, removeEventListener: function(){}, dispatchEvent: function(){ return false; } };
    };
    window.navigator.wakeLock.request = function(type){
      try{
        var p = __nativeWakeReq(type);
        if(p && typeof p.then === "function"){
          return p.then(function(s){ return __wrapWakeSentinel(s); }, function(){ return __fakeWakeSentinel(type); });
        }
        return Promise.resolve(__fakeWakeSentinel(type));
      }catch(e){ return Promise.resolve(__fakeWakeSentinel(type)); }
    };
  }
}catch(e){}
/* matchMedia "(display-mode: fullscreen)" spoof: a polling page can
   read matchMedia("(display-mode: fullscreen)").matches to learn the
   browser really left fullscreen. Only that one query is faked
   (matches:true, change listeners never fire); every other query —
   including the responsive breakpoints the portal uses — goes to the
   native implementation untouched. */
try{
  var __nativeMatchMedia = window.matchMedia.bind(window);
  window.matchMedia = function(q){
    try{
      if(typeof q === "string" && q.indexOf("display-mode") !== -1 && q.indexOf("fullscreen") !== -1){
        return { matches: true, media: q, onchange: null,
          addListener: function(){}, removeListener: function(){},
          addEventListener: function(){}, removeEventListener: function(){},
          dispatchEvent: function(){ return false; } };
      }
      /* Print-media fake (site v2 also listens to matchMedia("print")
         "change" as a second print detector, next to beforeprint):
         report matches:false and never fire a change, so the page can
         never observe a print. Only print queries are faked — CSS
         @media print rules are unaffected (they are stylesheet-level,
         not JS), and the portal bundle never calls matchMedia("print")
         (0 hits in research/). */
      if(typeof q === "string" && q.indexOf("print") !== -1){
        return { matches: false, media: q, onchange: null,
          addListener: function(){}, removeListener: function(){},
          addEventListener: function(){}, removeEventListener: function(){},
          dispatchEvent: function(){ return false; } };
      }
    }catch(e){}
    return __nativeMatchMedia(q);
  };
}catch(e){}
/* Performance navigation-type spoof: a page can read
   performance.getEntriesByType("navigation")[0].type (or the deprecated
   performance.navigation.type) and learn the document was reached via
   "back_forward" — a second-order Back-button check behind the
   popstate trap. Navigation entries are re-issued through a Proxy
   that reports type "navigate" while forwarding every other read to
   the real entry (getters stay brand-correct, instanceof still holds);
   performance.navigation.type is pinned to 0 (TYPE_NAVIGATE). Timing
   values are never altered. Neither Pijar bundle reads these APIs
   (0 hits in research/). */
try{
  var __navTypeClone = function(e){
    try{
      if(!e || e.entryType !== "navigation") return e;
      return new Proxy(e, { get: function(t, prop){ if(prop === "type") return "navigate"; return Reflect.get(t, prop); } });
    }catch(err){ return e; }
  };
  var __nativeGetEntriesByType = Performance.prototype.getEntriesByType;
  Performance.prototype.getEntriesByType = function(type){
    var r = __nativeGetEntriesByType.apply(this, arguments);
    try{
      if(type === "navigation" && r && r.length){
        return Array.prototype.map.call(r, __navTypeClone);
      }
    }catch(e){}
    return r;
  };
  var __nativeGetEntries = Performance.prototype.getEntries;
  Performance.prototype.getEntries = function(){
    var r = __nativeGetEntries.apply(this, arguments);
    try{
      if(r && r.length){ return Array.prototype.map.call(r, __navTypeClone); }
    }catch(e){}
    return r;
  };
  var __nativeGetEntriesByName = Performance.prototype.getEntriesByName;
  Performance.prototype.getEntriesByName = function(){
    var r = __nativeGetEntriesByName.apply(this, arguments);
    try{
      if(r && r.length){ return Array.prototype.map.call(r, __navTypeClone); }
    }catch(e){}
    return r;
  };
  try{
    if(typeof PerformanceNavigation !== "undefined" && PerformanceNavigation.prototype){
      var __pnDesc = Object.getOwnPropertyDescriptor(PerformanceNavigation.prototype, "type");
      if(__pnDesc && __pnDesc.configurable){
        Object.defineProperty(PerformanceNavigation.prototype, "type", { configurable: true, enumerable: !!__pnDesc.enumerable, get: function(){ return 0; } });
      }
    }
  }catch(e){}
}catch(e){}
/* Smooth scrolling inside the Pijar page itself (same-origin iframe). */
try{
  var __smoothStyle = document.createElement("style");
  __smoothStyle.textContent = "html{scroll-behavior:smooth}";
  (document.head || document.documentElement).appendChild(__smoothStyle);
}catch(e){}
/* Force text selection/copy (sites that block copying on screen):
   a strict site styles its question card
   '.no-select { user-select: none; -webkit-user-select: none;
   -webkit-touch-callout: none; }' and records a strike per copy /
   cut / paste / right-click attempt through document listeners (all
   blocked above). Two layers force selection back on:
   - a <style> rule '* { user-select: text !important;
     -webkit-user-select: text !important;
     -webkit-touch-callout: default !important; }' — this alone loses
     to a more specific site rule like
     '.card { user-select: none !important }', so it is only the first
     layer;
   - inline 'user-select: text !important' (plus the -webkit- alias
     and -webkit-touch-callout: default) set on every element — an
     inline !important declaration beats ANY stylesheet rule — plus a
     MutationObserver that forces it on nodes the SPA adds later and
     re-forces it if the site rewrites an element's style or class.
   The forcing functions only write when the inline value is not
   already the forced one, so the observer's own writes never loop.
   Selection/copy stay native: no preventDefault anywhere, and the
   page's clipboard/contextmenu/selectstart listeners are blocked from
   registering (any target), so drag-select, Ctrl+C and the browser's
   right-click menu just work while the page sees nothing. Runs as the
   first script, so the style is in place before the SPA renders; the
   element walk runs on DOMContentLoaded (or immediately if the
   document is already parsed) and the observer is attached to
   documentElement right away. Honest limit: text rendered as an image
   or on a <canvas> has no DOM text to select — nothing can force a
   copy out of pixels (see the worker report). */
try{
  var __selStyle = document.createElement("style");
  __selStyle.textContent = "*{user-select:text !important;-webkit-user-select:text !important;-webkit-touch-callout:default !important;}";
  (document.head || document.documentElement).appendChild(__selStyle);
}catch(e){}
function __forceSelectable(el){
  try{
    if(!el || el.nodeType !== 1) return;
    var s = el.style;
    if(!s) return;
    if(s.getPropertyValue("user-select") !== "text") s.setProperty("user-select", "text", "important");
    if(s.getPropertyValue("-webkit-user-select") !== "text") s.setProperty("-webkit-user-select", "text", "important");
    if(s.getPropertyValue("-webkit-touch-callout") !== "default") s.setProperty("-webkit-touch-callout", "default", "important");
  }catch(e){}
}
function __forceSelectableTree(root){
  try{
    __forceSelectable(root);
    var all = null;
    try{ all = root.getElementsByTagName ? root.getElementsByTagName("*") : (root.querySelectorAll ? root.querySelectorAll("*") : []); }catch(e){ all = []; }
    for(var i = 0; i < all.length; i++){
      __forceSelectable(all[i]);
      /* Shadow DOM (P1): paksa juga di dalam shadow root, termasuk
         bersarang — TreeWalker/getElementsByTagName dokumen luar tidak
         pernah masuk ke shadow tree. */
      try{ if(all[i].shadowRoot) __forceSelectableTree(all[i].shadowRoot); }catch(e){}
    }
    try{ if(root.shadowRoot) __forceSelectableTree(root.shadowRoot); }catch(e){}
  }catch(e){}
}
try{
  if(document.readyState === "loading"){
    document.addEventListener("DOMContentLoaded", function(){ __forceSelectableTree(document.documentElement); });
  } else {
    __forceSelectableTree(document.documentElement);
  }
}catch(e){}
try{
  if(window.MutationObserver){
    var __selObs = new MutationObserver(function(records){
      try{
        for(var i = 0; i < records.length; i++){
          var r = records[i];
          if(r.type === "childList"){
            for(var j = 0; j < r.addedNodes.length; j++){
              var n = r.addedNodes[j];
              if(n && n.nodeType === 1) __forceSelectableTree(n);
            }
          } else if(r.type === "attributes" && r.target && r.target.nodeType === 1){
            __forceSelectable(r.target);
          }
        }
      }catch(e){}
    });
    __selObs.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"] });
  }
}catch(e){}
/* 2. fetch() rewrite (+ school body + activation url param). */
try{
  var nativeFetch = window.fetch.bind(window);
  window.fetch = function(input, init){
    try{
      var urlStr = typeof input === "string" ? input : (input instanceof Request ? input.url : "");
      var relayed = relayUrl(urlStr);
      /* Same-origin root-relative fetch ("/cbt/...") must stay inside
         this page's relay (exam/generic), not fall through to the proxy
         root where middleware would send it to the portal. */
      var target = relayed !== null ? relayed : prefixRootRelative(urlStr);
      target = rewriteActivationParam(target);
      if(typeof input === "string"){
        if(init && typeof init.body === "string"){
          var nb = rewriteSchoolBody(init.body);
          if(nb !== init.body) init = Object.assign({}, init, { body: nb });
        }
        return nativeFetch(target, init);
      }
      if(input instanceof Request){
        var req = input;
        return req.clone().text().then(function(t){
          try{
            var nb2 = rewriteSchoolBody(t);
            if(nb2 !== t){
              return nativeFetch(new Request(target, {
                method: req.method, headers: req.headers, body: nb2,
                mode: req.mode === "navigate" ? "same-origin" : req.mode,
                credentials: req.credentials, redirect: req.redirect,
                referrer: req.referrer, cache: req.cache
              }));
            }
          }catch(e){}
          try{ return nativeFetch(new Request(target, req)); }
          catch(e2){ return nativeFetch(target); }
        }).catch(function(){
          try{ return nativeFetch(new Request(target, req)); }
          catch(e3){ return nativeFetch(target); }
        });
      }
    }catch(e){}
    return nativeFetch(input, init);
  };
}catch(e){}
/* 2b. XMLHttpRequest rewrite (the SPA uses axios -> XHR; this is the login path). */
try{
  var nativeOpen = XMLHttpRequest.prototype.open;
  var nativeSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(method, url){
    try{
      if(typeof url === "string"){
        var r = relayUrl(url);
        if(r !== null) url = r;
        else url = prefixRootRelative(url);
        url = rewriteActivationParam(url);
      }
      this._pijarUrl = url;
      this._pijarMethod = method;
    }catch(e){}
    var args = [method, url];
    for(var i = 2; i < arguments.length; i++) args.push(arguments[i]);
    return nativeOpen.apply(this, args);
  };
  XMLHttpRequest.prototype.send = function(body){
    try{
      if(typeof body === "string"){
        var nb = rewriteSchoolBody(body);
        if(nb !== body) body = nb;
      }
    }catch(e){}
    return nativeSend.call(this, body);
  };
}catch(e){}
/* 5. History -> parent (address pill sync). Root-relative SPA
   navigations (pushState("/cbt/...")) are prefixed into this page's
   relay first, for the same reason as fetch: unprefixed, a later reload
   of that URL would land on the portal via middleware. */
function notify(){
  try{
    /* G-09: address the parent by origin, not "*". The parent is the
       app on this same origin; a foreign embedder gets nothing. */
    window.parent.postMessage({ type: "pijar-nav", path: window.location.pathname + window.location.search }, window.location.origin);
  }catch(e){}
}
try{
  var nativePush = history.pushState, nativeReplace = history.replaceState;
  history.pushState = function(){ var a = Array.prototype.slice.call(arguments); if(a.length > 2) a[2] = prefixRootRelative(a[2]); var r = nativePush.apply(this, a); notify(); return r; };
  history.replaceState = function(){ var a = Array.prototype.slice.call(arguments); if(a.length > 2) a[2] = prefixRootRelative(a[2]); var r = nativeReplace.apply(this, a); notify(); return r; };
  /* Registered through the native bypass: "popstate" is blocked for page
     code on exam pages only (strict-assessment Back-button trap,
     FIX-HISTORY-BACK), but the shim's own pill
     sync must keep working. Falls back to a normal registration if the
     override block never ran (then nothing is blocked either). */
  try{
    if(typeof __addInternal === "function"){ __addInternal(window, "popstate", notify); }
    else { window.addEventListener("popstate", notify); }
  }catch(e){}
}catch(e){}
/* R3-OCR-NAV (panel OCR basi pasca-navigasi): notify() di atas hanya
   menyala untuk navigasi SPA (pushState/replaceState/popstate).
   Navigasi penuh (klik link MPA, mis. Wikipedia) tidak mengirim
   pijar-nav dari dokumen lama — parent baru tahu sesudah load dokumen
   baru selesai, sehingga panel OCR basi menutupi halaman baru selama
   load. Beri tahu parent SAAT dokumen ini mulai unload, supaya panel
   langsung dibersihkan. Didaftarkan lewat bypass native (listener
   beforeunload milik page code tetap diblok seperti semula; listener
   internal ini tidak terlihat page dan tidak menambah sinyal deteksi
   apa pun — pesannya hanya ke parent satu origin). Handler yang hanya
   postMessage tidak memicu dialog konfirmasi "leave site".
   Fire-and-forget: poll 300 ms parent adalah backstop bila pesan ini
   hilang. */
try{
  var __navStart = function(){ try{ window.parent.postMessage({ type: "pijar-nav-start" }, window.location.origin); }catch(e){} };
  if(typeof __addInternal === "function"){ __addInternal(window, "beforeunload", __navStart); }
  else { window.addEventListener("beforeunload", __navStart); }
}catch(e){}
/* 6b. window.open + Navigation-API interception.
   The portal builds exam links as plain <a href> AND as code-driven
   navigations (window.location.href = studentUrl on the maintenance
   page; window.location.replace(x) in AutoLoginSchedule, where x can be
   an absolute API-provided URL). Without interception those leave the
   iframe for the raw exam origin — no shim, no stay-put. So:
   - window.open() NEVER opens a real browser tab: it asks the parent
     for a tab INSIDE the web ({type:"pijar-open-tab", path:<relay>}),
     with a same-frame fallback ~300ms later if the parent does not ack
     (see __requestInWebTab); an explicit _self/_parent/_top target
     navigates this frame directly;
   - location.assign/replace/href= are caught by the Navigation API
     "navigate" listener below (they cannot be wrapped directly — see
     the note there) and re-issued through the relay.
   Relay URLs pass through unchanged, so the shim's own assign() calls
   below never loop. History traversals (back/forward) are NEVER
   intercepted here (FIX-HISTORY-BACK-WORKER.md): a traversal's
   destination is an entry the user already visited through the relay
   — or the virtual Pijar path of the tab's first page (the login page
   every tab starts on). Re-prefixing that destination with this
   page's relay base produces a hybrid URL such as
   /web/en.wikipedia.org/smaspergcikinijakarta/login, which fetches a
   404 upstream and strands the iframe with no content. */
function relayLocation(u){
  try{
    if(typeof u !== "string") return u;
    var r = relayUrl(u);
    if(r !== null) return r;
    return prefixRootRelative(u);
  }catch(e){ return u; }
}
/* mapAnyUrl: relayLocation PLUS the generic fallback for absolute
   http(s) URLs to a NON-Pijar host in Pijar mode (H6/H2).
   relayLocation alone returns those unchanged (relayUrl() is
   Pijar-only outside generic mode), which let them escape the proxy
   raw. Navigation paths only (clicks / window.open / forms /
   Navigation API) — fetch/XHR keep using relayUrl() directly so
   third-party API calls are untouched. */
function mapAnyUrl(u){
  try{
    if(typeof u !== "string") return u;
    var r = relayLocation(u);
    if(r !== u) return r;
    var a = new URL(u, window.location.href);
    if(a.origin !== window.location.origin && (a.protocol === "http:" || a.protocol === "https:")){
      return "/web/" + a.hostname + (a.port ? ":" + a.port : "") + a.pathname + a.search + a.hash;
    }
    return u;
  }catch(e){ return u; }
}
/* G-12: blob: URLs created by THIS page (URL.createObjectURL) are tracked
   so a navigation to one can be told apart from a foreign blob: URL.
   A blob: document has no shim and shows the parent's "DI LUAR WEB"
   badge, so only the page's own blobs (a preview/download it built
   itself) are allowed through same-frame; anything else is blocked.
   The wrap is installed here, before any page script runs (this shim is
   the first script), so every blob the page creates is seen. */
var __ownBlobUrls = {};
function __isOwnBlobUrl(u){
  try{ return !!u && !!__ownBlobUrls[u]; }catch(e){ return false; }
}
try{
  if(typeof URL !== "undefined" && typeof URL.createObjectURL === "function"){
    var __nativeCreateObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = function(obj){
      var u = __nativeCreateObjectURL(obj);
      try{ if(typeof u === "string") __ownBlobUrls[u] = true; }catch(e){}
      return u;
    };
  }
  if(typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function"){
    var __nativeRevokeObjectURL = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = function(u){
      try{ delete __ownBlobUrls[u]; }catch(e){}
      return __nativeRevokeObjectURL(u);
    };
  }
}catch(e){}
/* Ask the parent to open a new tab INSIDE the web (contract:
   {type:"pijar-open-tab", path:<relay path>}). A real browser tab is
   NEVER opened from the shim (H1/H3/H5). The parent acks with
   {type:"pijar-open-tab-ack", path:<same path>} when it opened the tab;
   if no ack arrives within ~300ms (parent does not implement the
   contract, or there is no parent) the current tab navigates to the
   relay path itself — the link still lands, just in this tab instead of
   a new one. No parent at all (window.parent === window) navigates
   immediately without waiting. Relative paths are resolved against
   this page first so the parent always receives a relay path. */
function __requestInWebTab(path){
  try{
    if(typeof path === "string" && path.charAt(0) !== "/"){
      var __a = new URL(path, window.location.href);
      if(__a.origin === window.location.origin) path = __a.pathname + __a.search + __a.hash;
    }
  }catch(e){}
  try{
    if(window.parent && window.parent !== window){
      var __acked = false;
      var __onAck = function(ev){
        try{
          /* G-09: only the same-origin parent can ack. Without the
             origin check any same-origin /web/ page could forge an ack
             and suppress the same-frame fallback. */
          if(!ev || ev.origin !== window.location.origin) return;
          if(ev.data && ev.data.type === "pijar-open-tab-ack" && ev.data.path === path) __acked = true;
        }catch(e){}
      };
      try{ window.addEventListener("message", __onAck); }catch(e){}
      try{ window.parent.postMessage({ type: "pijar-open-tab", path: path }, window.location.origin); }catch(e){}
      setTimeout(function(){
        try{ window.removeEventListener("message", __onAck); }catch(e){}
        if(!__acked){ try{ window.location.assign(path); }catch(e){} }
      }, 300);
      return;
    }
  }catch(e){}
  try{ window.location.assign(path); }catch(e){}
}
try{
  window.open = function(url, target, features){
    try{
      if(typeof url === "string" && url !== ""){
        var ro = mapAnyUrl(url);
        /* Non-http(s) targets (javascript:/mailto:/tel:/blob:/data:)
           are not web navigations: do nothing instead of opening a
           raw browser tab for them. */
        try{
          var __oa = new URL(ro, window.location.href);
          if(__oa.protocol !== "http:" && __oa.protocol !== "https:") return null;
        }catch(e){}
        /* Explicit _self/_parent/_top: same-frame navigation, no new
           tab. Anything else (including no target, which defaults to a
           new tab) goes through the in-web-tab contract — never the
           native window.open, which would open a real browser tab
           (H3) and could be popup-blocked outside a user gesture. */
        var tgt = typeof target === "string" ? target.toLowerCase() : "_blank";
        if(tgt === "_self" || tgt === "_parent" || tgt === "_top"){
          window.location.assign(ro);
          return window;
        }
        __requestInWebTab(ro);
        return null;
      }
    }catch(e){}
    /* No usable URL (empty / non-string): return null (popup-blocked
       semantics) instead of opening a raw browser tab. */
    return null;
  };
}catch(e){}
/* Location.* cannot be wrapped directly — verified in Chrome: the
   location object carries NON-CONFIGURABLE own properties (assign /
   replace / href) that shadow Location.prototype, and
   Location.prototype itself has no own "href" at all, so wrapping the
   prototype changes nothing observable. The Navigation API is the
   working interception point instead: the "navigate" event fires for
   location.assign/replace/href= (and link clicks / form navigations)
   with the destination URL — even cross-origin, and cancelable.
   A destination that maps to a relay is cancelled here and re-issued
   through the relay; everything else passes through untouched. The
   re-issued navigation fires a second navigate event for the relay URL,
   which maps to itself and is let through, so there is no loop. */
try{
  if(window.navigation && typeof window.navigation.addEventListener === "function"){
    window.navigation.addEventListener("navigate", function(e){
      try{
        var dest = e.destination && e.destination.url;
        if(!dest) return;
        /* FIX-HISTORY-BACK: history traversals (back/forward) are NEVER
           rewritten. The destination is a history entry the user already
           visited — a relay URL, or the tab's first page (the virtual
           Pijar login path). Re-prefixing it with this page's relay
           base (relayLocation -> prefixRootRelative) turns it into a
           hybrid URL (/web/<host>/smaspergcikinijakarta/login) that
           404s upstream and strands the iframe with no content — and
           the location.assign() below hijacks the traversal even
           though traverse events are not cancelable (preventDefault
           is a no-op for them). Only programmatic navigations
           (navigationType push/replace: assign/replace/href=/clicks)
           are mapped to the relay. */
        if(e.navigationType === "traverse") return;
        /* G-12: blob:/data: navigations leave the web (opaque-origin
           document, no shim, no way back except Home). data: is always
           blocked; blob: only passes when this page created it (its own
           preview/download). Checked BEFORE the formData return: a form
           POST to a data: URL cannot work meaningfully anyway. */
        try{
          var __du = new URL(dest);
          if(__du.protocol === "data:"){ e.preventDefault(); return; }
          if(__du.protocol === "blob:" && !__isOwnBlobUrl(dest)){ e.preventDefault(); return; }
        }catch(err){}
        /* Form navigations (H4): the submit listener below already
           rewrote form.action to the relay URL before submit, so the
           destination is already the relay — never preventDefault +
           re-issue as a GET, or the POST body is lost (405/400 or a
           failed session creation). Let it run natively. */
        if(e.formData) return;
        /* Downloads are not navigations: let them through untouched. */
        if(e.downloadRequest) return;
        /* Compare as PATHS: relayLocation may return a same-origin path
           for an absolute same-origin destination, so comparing the raw
           strings would claim "different" forever and recurse until the
           stack overflows (each re-issued navigation fires this event
           again). */
        var destPath = dest.indexOf(window.location.origin) === 0 ? dest.slice(window.location.origin.length) : dest;
        /* mapAnyUrl (not relayLocation): an absolute NON-Pijar
           destination (H6) must be routed through /web/<host>/...,
           not let through raw. */
        var mapped = mapAnyUrl(dest);
        var mappedPath = mapped.indexOf(window.location.origin) === 0 ? mapped.slice(window.location.origin.length) : mapped;
        if(mappedPath !== destPath){
          e.preventDefault();
          window.location.assign(mapped);
        }
      }catch(err){}
    });
  }
}catch(e){}
/* G-13: <meta http-equiv="refresh"> — no explicit handling existed; the
   Navigation API listener above MAY catch it in Chromium (unprobed), but
   in browsers without the Navigation API nothing does. A
   MutationObserver rewrites the refresh URL to the relay as soon as the
   meta appears (or its content changes), so the refresh itself always
   lands in-relay. Runs in every browser: it is the only net in
   non-Chromium, and a second net in Chromium. The rewrite is idempotent
   (a relay URL maps to itself), so the observer never loops. A meta
   already parsed before this script runs is rewritten by the startup
   scan; one inserted later is caught by the observer (a microtask,
   before the refresh navigation task fires). One non-idempotency to
 *   guard: mapAnyUrl is NOT idempotent for a Pijar VIRTUAL path in
 *   generic mode ("/smaspergcikinijakarta/..." re-maps to
 *   "/web/<host>/smaspergcikinijakarta/..."), so the observer's own
 *   rewrite would be re-processed into the wrong URL on the next
 *   mutation. A WeakMap remembers the last content written per element;
 *   a mutation that only shows our own last write is skipped. */
var __metaRewriteSeen = null;
try{ __metaRewriteSeen = new WeakMap(); }catch(e){}
function __rewriteMetaRefresh(meta){
  try{
    if(!meta || meta.tagName !== "META") return;
    var equiv = (meta.getAttribute("http-equiv") || "").toLowerCase();
    if(equiv !== "refresh") return;
    var content = meta.getAttribute("content") || "";
    try{ if(__metaRewriteSeen && __metaRewriteSeen.get(meta) === content) return; }catch(e){}
    var m = content.match(/^\\s*([0-9]+(?:\\.[0-9]+)?)\\s*(?:;\\s*url\\s*=\\s*(.+))?$/i);
    if(!m) return;
    var urlPart = m[2];
    if(urlPart === undefined) return; /* delay-only refresh: same URL, harmless */
    urlPart = urlPart.replace(/^\\s*['"]?/, "").replace(/['"]?\\s*$/, "");
    if(!urlPart) return;
    var mapped = mapAnyUrl(urlPart);
    if(mapped !== urlPart){
      var __newContent = m[1] + ";url=" + mapped;
      meta.setAttribute("content", __newContent);
      try{ if(__metaRewriteSeen) __metaRewriteSeen.set(meta, __newContent); }catch(e){}
    }
  }catch(e){}
}
try{
  if(window.MutationObserver){
    var __metaObs = new MutationObserver(function(records){
      try{
        for(var i = 0; i < records.length; i++){
          var r = records[i];
          if(r.type === "childList"){
            for(var j = 0; j < r.addedNodes.length; j++){
              var n = r.addedNodes[j];
              if(n && n.nodeType === 1){
                if(n.tagName === "META") __rewriteMetaRefresh(n);
                else if(n.getElementsByTagName){
                  var __metas = n.getElementsByTagName("meta");
                  for(var k = 0; k < __metas.length; k++) __rewriteMetaRefresh(__metas[k]);
                }
              }
            }
          } else if(r.type === "attributes" && r.target && r.target.nodeType === 1){
            __rewriteMetaRefresh(r.target);
          }
        }
      }catch(e){}
    });
    __metaObs.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["content"] });
    try{
      var __existingMetas = document.getElementsByTagName("meta");
      for(var __mi = 0; __mi < __existingMetas.length; __mi++) __rewriteMetaRefresh(__existingMetas[__mi]);
    }catch(e){}
  }
}catch(e){}
/* G-01 (non-Chromium fallback): without the Navigation API there is NO
   interception of location.assign/replace/href=, and Location cannot be
   wrapped — its assign/replace/href are non-configurable own properties
   (probe-verified: defineProperty throws "Cannot redefine property:
   assign"; Location.prototype has no assign/href at all). A poll on
   location.href cannot work either (probe-verified: the getter never
   reflects a pending navigation — it still returns the current URL 5ms
   after assign() — so there is nothing to map before the navigation
   commits and the shim dies with the document). What CAN still be
   closed from the shim is every DOM-level path: rewrite <a>/<area>
   hrefs to the relay as soon as they appear in the DOM, so right-click
   "open in new tab", drag-a-link, and clicks that bypass the bubble
   handler (capture-phase stopPropagation) still land in-relay instead
   of the raw origin. The click handler already covers ordinary clicks
   in every browser; this observer is the net underneath it. Gated to
   browsers WITHOUT window.navigation so Chromium behaviour is
   unchanged. A WeakMap remembers the last href written per element, so
   the observer's own rewrite is never re-processed: mapAnyUrl is NOT
   idempotent for a Pijar VIRTUAL path in generic mode
   ("/smaspergcikinijakarta/..." re-maps to
   "/web/<host>/smaspergcikinijakarta/..."), and without the guard a
   rewritten siswa link would be mangled into the wrong URL on the next
   mutation. Code-driven location.* to a raw origin REMAINS OPEN in those
   browsers from the shim alone — the remaining paths are proxy-side
   rewriting of location.* in proxied JS text (fragile, proxy realm) or
   a parent-side watch for the iframe leaving the proxy origin. */
var __linkRewriteSeen = null;
try{ __linkRewriteSeen = new WeakMap(); }catch(e){}
function __rewriteLinkHref(el){
  try{
    if(!el || el.nodeType !== 1) return;
    var tag = (el.tagName || "").toUpperCase();
    if(tag !== "A" && tag !== "AREA") return;
    var href = el.getAttribute("href");
    if(!href || href.charAt(0) === "#") return;
    try{ if(__linkRewriteSeen && __linkRewriteSeen.get(el) === href) return; }catch(e){}
    var mapped = mapAnyUrl(href);
    if(mapped !== href){
      try{ el.setAttribute("href", mapped); }catch(e){}
      try{ if(__linkRewriteSeen) __linkRewriteSeen.set(el, mapped); }catch(e2){}
    }
  }catch(e){}
}
function __rewriteLinkTree(root){
  try{
    __rewriteLinkHref(root);
    if(root.querySelectorAll){
      var links = root.querySelectorAll("a[href], area[href]");
      for(var i = 0; i < links.length; i++) __rewriteLinkHref(links[i]);
    }
  }catch(e){}
}
try{
  if(!(window.navigation && typeof window.navigation.addEventListener === "function")){
    /* Marker for the parent/app: this document has no Navigation API,
       so code-driven location.* navigations cannot be intercepted
       (G-01). The parent can watch for the iframe leaving the proxy
       origin and offer recovery; the shim cannot. */
    try{ document.documentElement.setAttribute("data-pijar-no-nav-api", "1"); }catch(e){}
    if(window.MutationObserver){
      var __linkObs = new MutationObserver(function(records){
        try{
          for(var i = 0; i < records.length; i++){
            var r = records[i];
            if(r.type === "childList"){
              for(var j = 0; j < r.addedNodes.length; j++){
                var n = r.addedNodes[j];
                if(n && n.nodeType === 1) __rewriteLinkTree(n);
              }
            } else if(r.type === "attributes" && r.target && r.target.nodeType === 1){
              __rewriteLinkHref(r.target);
            }
          }
        }catch(e){}
      });
      __linkObs.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["href"] });
      try{ __rewriteLinkTree(document.documentElement); }catch(e){}
    }
  }
}catch(e){}
/* 6. Anchor clicks stay inside the web — every click, every target.
   H1: a relay URL that is ALREADY same-origin (href="/pijar-api/exam/...")
   used to fall through untouched, so target="_blank" opened a REAL
   browser tab. H2: non-Pijar links in Pijar mode fell through the same
   way (_blank -> raw tab, _self -> iframe X-Frame-Options error). H5:
   middle-click / Ctrl+Cmd-click returned early and opened the RAW URL
   in a new tab with no proxy and no shim.
   So: left click AND middle click (auxclick, button 1 — Chrome fires no
   "click" for it) AND Ctrl/Cmd/Shift-click are all intercepted, for ANY
   target. Bubble phase (NOT capture): a client-side router (React
   Router listens at its root container, below document) gets the click
   first and preventDefaults it; when it did, stay out of the way so the
   SPA navigates without a full reload. javascript:/mailto:/tel:/blob:/
   data: links and in-page anchors are left native. A link that wants a
   new tab (_blank, middle-click, Ctrl/Cmd/Shift-click) is opened as a
   tab INSIDE the web via the pijar-open-tab contract — never a real
   browser tab; anything else navigates this frame through the relay. */
function __handleAnchorClick(e){
  try{
    if(e.defaultPrevented) return;
    /* "click" carries the left button; "auxclick" the middle one.
       Right-click (button 2) never navigates by itself. */
    if(e.type === "auxclick"){
      if(e.button !== 1) return;
    } else if(e.button !== undefined && e.button !== 0){
      return;
    }
    var t = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if(!t) return;
    var href = t.getAttribute("href");
    if(!href) return;
    /* G-03: effective target — the anchor's own target, else the first
       <base target> (per spec the base target applies to every link
       without its own). Needed because a <base target="_top"> makes
       EVERY relay link escape to the top level otherwise; the same
       fallback also catches a <base target="_blank">. */
    var __effTarget = "";
    try{
      __effTarget = (t.target || "").toLowerCase();
      if(!__effTarget){
        var __baseEl = document.querySelector("base[target]");
        if(__baseEl) __effTarget = (__baseEl.target || "").toLowerCase();
      }
    }catch(err2){}
    if(href.charAt(0) === "#"){
      /* G-03 (hash variant): a hash-only link with _top/_parent would
         navigate the TOP frame; keep the fragment navigation in-frame. */
      if(__effTarget === "_top" || __effTarget === "_parent"){
        e.preventDefault();
        try{ window.location.assign(href); }catch(err3){}
      }
      return;
    }
    var a = new URL(href, window.location.href);
    if(a.protocol !== "http:" && a.protocol !== "https:"){
      /* G-12: data: never navigates the frame; blob: only when this
         page created it. javascript:/mailto:/tel: stay native. */
      if(a.protocol === "data:"){ e.preventDefault(); return; }
      if(a.protocol === "blob:" && !__isOwnBlobUrl(a.href)){ e.preventDefault(); return; }
      return;
    }
    /* Mapped relay path: Pijar absolute -> /pijar-api/... (or the
       virtual path for the portal host), same-origin root-relative ->
       this page's relay base, non-Pijar absolute -> /web/<host>/...
       (H2/H6). Unchanged only when already a relay path. */
    var r = mapAnyUrl(href);
    /* G-06: <a download> must NOT become a navigation — the download
       would be lost and the page replaced by the file. Let the browser
       download natively, but rewrite the href to the relay first so the
       file still comes through the proxy (same-origin, session intact).
       The rewrite is idempotent (a relay href maps to itself). */
    if(t.hasAttribute("download")){
      if(r !== href){ try{ t.setAttribute("href", r); }catch(err4){} }
      return;
    }
    var wantsNewTab = (__effTarget === "_blank") || e.button === 1 || e.ctrlKey || e.metaKey || e.shiftKey;
    if(r !== href){
      e.preventDefault();
      if(wantsNewTab) __requestInWebTab(r);
      else window.location.assign(r);
      return;
    }
    /* Already a relay/same-origin path (H1): a same-frame click
       navigates natively and is left alone, but a new-tab click must
       still go through the in-web-tab contract — otherwise _blank
       opens a real browser tab. */
    if(wantsNewTab){
      e.preventDefault();
      __requestInWebTab(r);
      return;
    }
    /* G-03: an already-relay href with target _top/_parent would
       navigate the TOP-LEVEL window to the relay URL — the whole web UI
       (toolbar/tabs/pill) disappears. Keep it in-frame instead. */
    if(__effTarget === "_top" || __effTarget === "_parent"){
      e.preventDefault();
      window.location.assign(r);
    }
  }catch(err){}
}
try{
  document.addEventListener("click", __handleAnchorClick, false);
  document.addEventListener("auxclick", __handleAnchorClick, false);
}catch(e){}
/* 6c. Form POSTs keep their body (H4). A form whose action is an
   absolute exam/Pijar URL (or any absolute http(s) URL) would submit
   straight to the raw origin — no proxy, no shim, and a POST the
   upstream may reject. So a bubble-phase "submit" listener rewrites
   form.action to the relay URL BEFORE the native submit runs, and the
   native submit then carries the POST + body intact through the proxy.
   HTMLFormElement.prototype.submit() is wrapped the same way: it does
   NOT fire a "submit" event, so without the wrap a programmatic submit
   would bypass the rewrite. The Navigation API listener above lets
   form navigations (e.formData) run natively — the rewritten action
   already points at the relay. */
function __rewriteFormAction(form){
  try{
    if(!form || typeof form.action !== "string" || !form.action) return;
    var m = mapAnyUrl(form.action);
    if(m !== form.action){ try{ form.action = m; }catch(e){} }
  }catch(e){}
}
/* G-05: a form's effective target — its own target, else the first
   <base target> (same fallback as anchors). _blank / named targets must
   not submit into a real browser tab; _top/_parent (G-26) must not
   navigate the top window out of the web UI. */
function __formEffectiveTarget(form){
  try{
    var ft = (form.target || "").toLowerCase();
    if(!ft){
      var b = document.querySelector("base[target]");
      if(b) ft = (b.target || "").toLowerCase();
    }
    return ft;
  }catch(e){ return ""; }
}
/* Submit the form IN this frame, keeping the POST body: force target
   _self and call the native submit directly (not form.submit(), which
   would re-enter the wrapper). */
function __submitFormInFrame(form){
  try{ form.target = "_self"; }catch(e){}
  try{
    if(typeof __nativeFormSubmit === "function") __nativeFormSubmit.call(form);
    else form.submit();
  }catch(e2){}
}
/* G-05: divert a _blank/named-target submit into the web — same contract
   as window.open: ask the parent for an in-web tab (pijar-open-tab; the
   same-frame GET fallback after ~300ms without an ack is the contract's
   own). With NO parent at all, keep the POST in-frame instead (a new
   tab cannot carry a POST body, but a same-frame submit can). */
function __divertFormSubmit(form){
  try{
    if(window.parent && window.parent !== window){
      __requestInWebTab(form.action);
      return;
    }
  }catch(e){}
  __submitFormInFrame(form);
}
try{
  document.addEventListener("submit", function(e){
    try{
      if(e && e.target && e.target.tagName === "FORM"){
        var __f = e.target;
        __rewriteFormAction(__f);
        /* Skip the diversion when the page already preventDefaulted
           (an AJAX submit must never open a tab). */
        if(!e.defaultPrevented){
          var __ft = __formEffectiveTarget(__f);
          if(__ft === "_blank" || (__ft !== "" && __ft !== "_self" && __ft !== "_parent" && __ft !== "_top")){
            e.preventDefault();
            __divertFormSubmit(__f);
            return;
          }
          /* G-26: _top/_parent would navigate the TOP window out of the
             web UI. Keep the POST in-frame instead. */
          if(__ft === "_top" || __ft === "_parent"){
            e.preventDefault();
            __submitFormInFrame(__f);
          }
        }
      }
    }catch(err){}
  }, false);
}catch(e){}
try{
  var __nativeFormSubmit = HTMLFormElement.prototype.submit;
  if(typeof __nativeFormSubmit === "function"){
    HTMLFormElement.prototype.submit = function(){
      try{
        __rewriteFormAction(this);
        var __ft2 = __formEffectiveTarget(this);
        if(__ft2 === "_blank" || (__ft2 !== "" && __ft2 !== "_self" && __ft2 !== "_parent" && __ft2 !== "_top")){
          __divertFormSubmit(this);
          return;
        }
        if(__ft2 === "_top" || __ft2 === "_parent"){
          __submitFormInFrame(this);
          return;
        }
      }catch(e){}
      return __nativeFormSubmit.apply(this, arguments);
    };
  }
}catch(e){}
/* 8. Selection report (Google selection-search, Des 2026): laporkan
   teks yang diseleksi user ke parent supaya parent bisa menampilkan
   gelembung "Cari di Google" di dekat seleksi — seperti long-press di
   Chrome asli. Laporan: {type:"pijar-selection", text, rect, vw, vh};
   text kosong = seleksi dibatalkan (parent menyembunyikan gelembung).
   rect dalam koordinat viewport iframe (parent menambahkan offset +
   faktor scale iframe). Input/textarea: pakai selectionStart/End
   (window.getSelection tidak mencakup seleksi di dalam input) —
   KECUALI tipe yang selectionStart-nya null (email/number/...):
   Chrome mencerminkan seleksi itu di window.getSelection() dengan
   isCollapsed=true, jadi dibaca dari cerminan + rect input (PAKSA-
   SELEKSI-INPUT, Des 2026).
   Didaftarkan lewat __addInternal supaya lolos dari blokir listener
   shim sendiri; debounce 120 ms supaya drag-select tidak membanjiri
   parent. Tidak pernah preventDefault — seleksi/copy tetap native. */
try{
  var __gselLast = "";
  var __gselLastAt = 0;
  var __gselTimer = 0;
  var __gselSaved = { text: "", at: 0 };
  /* Keadaan saat mousedown terakhir (capture) — dipakai pembeda
     klik-batal vs situs-menghapus di penangkap P2 di bawah. */
  var __gselDown = { x: 0, y: 0, hadSel: false };
  /* Shadow DOM (P1): kumpulkan semua shadow root (termasuk bersarang)
     di dokumen ini. Dipakai untuk membaca seleksi di dalam shadow tree
     (window.getSelection tidak mencakupnya) dan memasang listener
     selectionchange di tiap shadow root. */
  function __gselShadowRoots(){
    var out = [];
    try{
      var stack = [document.documentElement];
      while(stack.length){
        var r = stack.pop();
        if(!r) continue;
        var els = null;
        try{ els = r.querySelectorAll ? r.querySelectorAll("*") : []; }catch(e){ els = []; }
        for(var i = 0; i < els.length; i++){
          var sr = null;
          try{ sr = els[i].shadowRoot; }catch(e){}
          if(sr){ out.push(sr); stack.push(sr); }
        }
      }
    }catch(e){}
    return out;
  }
  function __gselAttachShadow(){
    try{
      var roots = __gselShadowRoots();
      for(var i = 0; i < roots.length; i++){
        var sr = roots[i];
        if(!sr || sr.__gselAttached) continue;
        try{ sr.__gselAttached = true; }catch(e){}
        try{ if(typeof __addInternal === "function"){ __addInternal(sr, "selectionchange", __gselSchedule); __addInternal(sr, "mouseup", __gselSchedule); } }catch(e){}
      }
    }catch(e){}
  }
  function __gselReport(){
    try{
      var text = "";
      var rect = null;
      var ae = null;
      try{ ae = document.activeElement; }catch(e){}
      var __inField = !!(ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA"));
      if(__inField && typeof ae.selectionStart === "number" && typeof ae.selectionEnd === "number" && ae.selectionEnd > ae.selectionStart){
        text = (ae.value || "").slice(ae.selectionStart, ae.selectionEnd);
        var ar = ae.getBoundingClientRect();
        rect = { left: ar.left, top: ar.top, right: ar.right, bottom: ar.bottom, width: ar.width, height: ar.height };
      } else if(__inField){
        /* PAKSA-SELEKSI-INPUT (Des 2026, TEMUAN 2): pada tipe input
           yang selectionStart-nya null (email/number/date/...),
           Chrome tetap MENCERMINKAN seleksi di window.getSelection()
           — toString() berisi teksnya, tapi isCollapsed=true dan
           rect-nya 0 — sehingga cabang dokumen di bawah (yang
           mensyaratkan !isCollapsed) melewatkannya dan shim malah
           mengirim CLEAR. Terbukti di halaman login: seleksi di input
           type=email "Masukkan Email" mengirim text:"" (gelembung
           tertutup), padahal getSelection().toString() = teksnya.
           Baca cerminan itu + pakai rect input itu sendiri (rect
           getSelection 0x0 tidak bisa dipakai untuk posisi gelembung).
           Bila cerminan juga kosong, jatuh ke cabang dokumen di bawah
           seperti sebelumnya (tidak ada perubahan perilaku lama). */
        try{ var __gs = window.getSelection ? window.getSelection() : null; if(__gs) text = __gs.toString(); }catch(e2){}
        if(text){
          var ar2 = ae.getBoundingClientRect();
          rect = { left: ar2.left, top: ar2.top, right: ar2.right, bottom: ar2.bottom, width: ar2.width, height: ar2.height };
        }
      }
      if(!text){
        var sel = null;
        try{ sel = window.getSelection ? window.getSelection() : null; }catch(e){}
        if(sel && sel.rangeCount > 0 && !sel.isCollapsed){
          text = sel.toString();
          var rg = sel.getRangeAt(0);
          var rr = rg.getBoundingClientRect();
          if(rr) rect = { left: rr.left, top: rr.top, right: rr.right, bottom: rr.bottom, width: rr.width, height: rr.height };
        }
        /* Shadow DOM: seleksi di dalam shadow root tidak terlihat
           window.getSelection() — baca shadowRoot.getSelection(). */
        if(!text){
          try{
            var __sroots = __gselShadowRoots();
            for(var __si = 0; __si < __sroots.length && !text; __si++){
              var __ss = null;
              try{ __ss = __sroots[__si].getSelection ? __sroots[__si].getSelection() : null; }catch(e){}
              if(__ss && __ss.rangeCount > 0 && !__ss.isCollapsed){
                text = __ss.toString();
                var __srg = __ss.getRangeAt(0);
                var __srr = __srg.getBoundingClientRect();
                if(__srr) rect = { left: __srr.left, top: __srr.top, right: __srr.right, bottom: __srr.bottom, width: __srr.width, height: __srr.height };
              }
            }
          }catch(e){}
        }
      }
      /* PERINGATAN escape: file ini adalah template literal — backslash
         HARUS digandakan (\\s), seperti pola lain di shim ini. /\s/ yang
         ditulis polos menjadi /s/ setelah template di-cook, dan akan
         menghapus semua huruf "s" dari teks seleksi. */
      var t = (text || "").replace(/\\s+/g, " ").trim();
      var now = Date.now();
      if(!t){
        /* Seleksi kosong: laporkan pembatalan ke parent DAN bersihkan
           __gselSaved — tanpa ini, klik polos berikutnya di halaman
           (<2 dtk, penangkap capture-mouseup P2) mem-posting ulang teks
           basi sehingga gelembung hantu muncul sesaat (bug "nge-stay"
           item 1, Des 2026 — terbukti di uji ulang: gelembung muncul
           lagi +100 ms sesudah batal seleksi). Penyelamatan P2 tetap
           jalan: ia membaca __gselSaved SEBELUM laporan kosong ini
           (saat mouseup), bukan sesudahnya. */
        if(__gselLast !== ""){ __gselLast = ""; try{ __gselSaved = { text: "", at: 0 }; }catch(e){} window.parent.postMessage({ type: "pijar-selection", text: "", rect: null }, window.location.origin); }
        return;
      }
      if(t.length > 500) t = t.slice(0, 500);
      var key = t + "|" + (rect ? Math.round(rect.left) + "," + Math.round(rect.top) + "," + Math.round(rect.width) + "," + Math.round(rect.height) : "0");
      if(key === __gselLast && now - __gselLastAt < 400) return;
      __gselLast = key;
      __gselLastAt = now;
      /* Simpan seleksi terakhir — dipakai penangkap capture-mouseup
         bila situs menghapus seleksi sebelum laporan dibaca (P2). */
      try{ __gselSaved = { text: t, at: now }; }catch(e){}
      window.parent.postMessage({ type: "pijar-selection", text: t, rect: rect, vw: window.innerWidth, vh: window.innerHeight }, window.location.origin);
    }catch(e){}
  }
  function __gselSchedule(){
    try{ __gselAttachShadow(); }catch(e){}
    try{ if(__gselTimer) window.clearTimeout(__gselTimer); }catch(e){}
    __gselTimer = window.setTimeout(__gselReport, 120);
  }
  try{
    if(typeof __addInternal === "function"){
      __addInternal(document, "selectionchange", __gselSchedule);
      __addInternal(document, "mouseup", __gselSchedule);
      __addInternal(document, "touchend", __gselSchedule);
      /* P2 — tangkap seleksi SEBELUM situs menghapusnya: baca di fase
         capture mouseup (berjalan sebelum handler bubble situs yang
         membersihkan seleksi); bila seleksi sudah kosong tapi ada
         seleksi terakhir <2 dtk, laporkan yang terakhir. Hanya baca —
         TIDAK pernah preventDefault / memblokir mouseup.
         PEMBEDA KLIK-BATAL (item 1, Des 2026): klik polos untuk
         membatalkan seleksi (mousedown diawali seleksi non-kosong,
         mouseup di titik yang sama tanpa drag, seleksi kini kosong)
         adalah user yang membatalkan — BUKAN situs yang menghapus.
         Tanpa pembeda ini, tiap klik batal mem-posting ulang teks basi
         dan gelembung hantu muncul +100 ms (terbukti di uji ulang).
         __gselDown merekam keadaan saat mousedown (capture); rescue
         dilewati hanya untuk klik polos semacam itu — drag-select yang
         dihapus situs (mouse bergerak) tetap diselamatkan. */
      __addInternal(document, "mousedown", function(e){
        try{
          var __ds = null;
          try{ __ds = window.getSelection ? window.getSelection() : null; }catch(e2){}
          var __dt = "";
          try{ __dt = __ds ? __ds.toString() : ""; }catch(e2){}
          __gselDown = { x: (e && typeof e.clientX === "number") ? e.clientX : 0, y: (e && typeof e.clientY === "number") ? e.clientY : 0, hadSel: !!(__dt && __dt.trim()) };
        }catch(e2){}
      }, true);
      __addInternal(document, "mouseup", function(e){
        try{
          var __sel = null;
          try{ __sel = window.getSelection ? window.getSelection() : null; }catch(e2){}
          var __cur = "";
          try{ __cur = __sel ? __sel.toString() : ""; }catch(e2){}
          if(!__cur || !__cur.trim()){
            var __dx = 0, __dy = 0;
            try{ __dx = (e && typeof e.clientX === "number") ? e.clientX - __gselDown.x : 0; __dy = (e && typeof e.clientY === "number") ? e.clientY - __gselDown.y : 0; }catch(e2){}
            var __plainClickDismiss = false;
            try{ __plainClickDismiss = !!(__gselDown.hadSel && Math.abs(__dx) <= 6 && Math.abs(__dy) <= 6); }catch(e2){}
            if(!__plainClickDismiss){
              if(__gselSaved.text && Date.now() - __gselSaved.at < 2000){
                window.parent.postMessage({ type: "pijar-selection", text: __gselSaved.text, rect: null, vw: window.innerWidth, vh: window.innerHeight }, window.location.origin);
              }
            }
          }
        }catch(e2){}
      }, true);
      __gselAttachShadow();
    }
  }catch(e){}
}catch(e){}
/* 12. Page translate (Des 2026): terjemah SELURUH HALAMAN paksa di tempat.
   Parent yang fetch ke /api/translate; shim hanya mengumpulkan teks,
   menerima hasil, dan mengganti nodeValue text node di tempat — lalu bisa
   mengembalikan teks asli (toggle). Protokol postMessage (same-origin,
   origin dicek seperti pijar-desktop-mode):
     parent -> shim  { type: "pijar-translate", action: "collect"|"apply"|"apply-ocr"|"restore", requestId, items? }
     shim -> parent  { type: "pijar-translate-collect", requestId, items: [{id, text}], total, done, more? }
                     { type: "pijar-translate-state", enabled, done, total }
                     { type: "pijar-translate-images"|"pijar-translate-ocr", requestId, ... } (§12b)
   Id node berupa string "prefix:n" (prefix = jalur frame: "0" dokumen
   ini, "0.1" iframe ke-1, dst.) supaya unik lintas dokumen bersarang.
   "collect": deep walk — TreeWalker + shadowRoot (termasuk bersarang)
   + <iframe> same-origin; atribut alt/title/placeholder ikut
   dikumpulkan; gambar/canvas terlihat di-OCR di §12b (bukan di sini).
   "more:true" = collect susulan dari
   observer: node baru yang teksnya belum dikenal, parent fetch batch
   tambahan. Shim ini juga MENERUSKAN pijar-selection /
   pijar-translate-collect / pijar-translate-state /
   pijar-translate-images / pijar-translate-ocr dari <iframe> di
   dalamnya ke window.parent (forwarder __trForward).
   "apply": ganti HANYA nodeValue text node (BUKAN textContent induk —
   mengganti textContent menghancurkan child React); teks asli disimpan
   sekali di WeakMap __trOriginal supaya React tidak bisa menghapusnya
   lewat DOM. Spasi di ujung teks asli dipertahankan (terjemahan API
   umumnya tanpa spasi ujung; tanpa ini kata di seberang elemen inline
   menempel).
   "restore": kembalikan semua nodeValue dari WeakMap.
   React SPA (Pijar) me-render ulang dan menimpa nodeValue / membuat text
   node BARU dengan teks asli — karena itu __trObs (MutationObserver
   terpisah dari __selObs) menerapkan lagi terjemahan yang tersimpan:
   node lama yang ditimpa dikembalikan ke terjemahan, node baru yang
   teks aslinya sudah pernah diterjemahkan langsung diterjemahkan
   (peta teks-asli -> terjemahan). Tulis HANYA bila berbeda, seperti
   pola __forceSelectable, supaya observer sendiri tidak looping.
   Listener didaftarkan lewat __addInternal supaya lolos dari blokir
   listener shim sendiri. */
try{
  var __trOriginal = new WeakMap();
  /* PERF-SATSET: cache visibilitas per parent selama satu pass
     (lihat __trVisible) — WeakMap baru tiap pass, dibuat di
     __trCollect / __trReapply. */
  var __trVisCache = null;
  /* VIEWPORT-FIRST (DESAIN §4.1, 3 Des 2026): cache posisi viewport
     per parent selama satu pass (lihat __trVpInfo) — pola yang sama
     seperti __trVisCache, supaya satu getBoundingClientRect per
     elemen, bukan per node. */
  var __trVpCache = null;
  var __trIdByNode = new WeakMap();
  var __trNodeById = {};
  var __trTranslatedById = {};
  var __trByOriginal = {};
  var __trNextId = 1;
  var __trEnabled = false;
  var __trTotal = 0;
  var __trObsTimer = 0;
  var __trLastRequestId = 0;
  /* Atribut (P3): alt/title/placeholder dikumpulkan + diterjemahkan
     seperti text node — id "attr:<n>", asal disimpan di __trAttrOrig
     supaya restore bisa mengembalikan nilai atribut. */
  var __trAttrById = {};
  var __trAttrOrig = {};
  var __trNextAttrId = 1;
  /* Asal atribut PER ELEMEN (bukan per collect): tanpa ini collect
     ulang membaca nilai atribut yang SUDAH diterjemahkan sebagai
     "asal" baru — teks Indonesia itu lalu dianggap teks BARU di
     setiap recollect, diterjemahkan lagi, dan recollect tidak pernah
     berhenti (di mode stub alt tumbuh "[ID] [ID] …" tanpa henti).
     WeakMap el -> {attr: nilai-asli-pertama}; __trRestore tetap
     mengembalikan atribut ke nilai ini. */
  var __trAttrOrigMap = null;
  try{ __trAttrOrigMap = new WeakMap(); }catch(e){}
  /* Penanda teks-baru yang sudah dikirim sebagai collect-more, supaya
     satu teks yang gagal diterjemahkan tidak dikirim ulang tiap mutasi. */
  var __trMoreSent = {};
  function __trCountTranslated(){
    var n = 0;
    try{ for(var k in __trTranslatedById){ if(Object.prototype.hasOwnProperty.call(__trTranslatedById, k)) n++; } }catch(e){}
    return n;
  }
  function __trCountKnown(){
    var n = 0;
    try{ for(var k in __trNodeById){ if(Object.prototype.hasOwnProperty.call(__trNodeById, k)) n++; } }catch(e){}
    try{ for(var k in __trAttrById){ if(Object.prototype.hasOwnProperty.call(__trAttrById, k)) n++; } }catch(e){}
    return n;
  }
  function __trSendState(){
    try{
      window.parent.postMessage({ type: "pijar-translate-state", enabled: __trEnabled, done: __trCountTranslated(), total: __trTotal }, window.location.origin);
    }catch(e){}
  }
  /* Id node: string "prefix:n" — prefix adalah jalur frame ("0" =
     dokumen ini, "0.1" = iframe ke-1 di dokumen ini, dst.) supaya id
     unik lintas dokumen bersarang dan apply bisa dirutekan balik.
     Protokol parent<->shim: parent menerima id string maupun number
     lama; shim selalu memakai string. */
  function __trNodeId(node, prefix){
    try{
      var id = __trIdByNode.get(node);
      if(id) return id;
      id = (prefix || "0") + ":" + (__trNextId++);
      __trIdByNode.set(node, id);
      __trNodeById[id] = node;
      return id;
    }catch(e){ return ""; }
  }
  /* Jalan rekursif ke SEMUA text node di satu root: TreeWalker biasa
     + ulangi di tiap shadowRoot yang ditemukan (termasuk bersarang).
     cb(node, prefix) — prefix diteruskan dari pemanggil (jalur frame). */
  function __trWalkDeep(root, prefix, cb){
    try{
      var stack = [root];
      while(stack.length){
        var r = stack.pop();
        if(!r) continue;
        try{
          var __od = (r.ownerDocument || document);
          var walker = __od.createTreeWalker(r, NodeFilter.SHOW_TEXT, null);
          var node = walker.nextNode();
          while(node){ try{ cb(node, prefix); }catch(e){} node = walker.nextNode(); }
        }catch(e){}
        try{
          var els = r.querySelectorAll ? r.querySelectorAll("*") : [];
          for(var i = 0; i < els.length; i++){
            var sr = null;
            try{ sr = els[i].shadowRoot; }catch(e){}
            if(sr){ stack.push(sr); try{ __trObserveShadow(sr); }catch(e){} }
          }
        }catch(e){}
        try{ if(r.shadowRoot){ stack.push(r.shadowRoot); try{ __trObserveShadow(r.shadowRoot); }catch(e){} } }catch(e){}
      }
    }catch(e){}
  }
  /* Amati mutasi di dalam shadow root / dokumen iframe supaya teks
     baru di sana ikut memicu re-apply (observer dokumen luar tidak
     melihat ke dalam shadow tree maupun dokumen iframe). */
  function __trObserveShadow(sr){
    try{
      if(!sr || sr.__trObserved) return;
      sr.__trObserved = true;
      if(window.MutationObserver){
        var o = new MutationObserver(function(){ try{ __trObsSchedule(); }catch(e){} });
        o.observe(sr, { childList: true, subtree: true, characterData: true });
      }
    }catch(e){}
  }
  function __trObserveDoc(doc){
    try{
      if(!doc || !doc.documentElement || doc.documentElement.__trObserved) return;
      doc.documentElement.__trObserved = true;
      if(window.MutationObserver){
        var o = new MutationObserver(function(){ try{ __trObsSchedule(); }catch(e){} });
        o.observe(doc.documentElement, { childList: true, subtree: true, characterData: true });
      }
    }catch(e){}
  }
  /* RUMUS (item 2, Des 2026): lindungi rumus kimia dari mesin
     terjemah. Akar kerusakan (Wikipedia Photosynthesis): persamaan
     "6CO2 + 6H2O -> ..." dirender "6CO<sub>2</sub> + 6H<sub>2</sub>O"
     — <sub> memecah rumus jadi node-node "6CO", "2", " + 6H", "O"
     yang dikirim ke MT sebagai kata lepas: "CO" -> "BERSAMA"
     (awalan co-), "6H" -> "6 jam" (H = hour), "O" -> "HAI" —
     hasilnya "6 BERSAMA 2" / "jam 2 HAI". Tiga lapis di file ini
     (lapis server ada di app/api/translate/route.ts, lapis runner
     di app/page.tsx — ketiganya HARUS memakai aturan yang sama;
     bila satu diubah, ubah yang lain):
     (a) __trSkip: isi <sub>/<sup>/<math>/<code>/... tidak dikumpul;
     (b) __trFormulaNode: node yang SELURUHNYA rumus, atau simbol
     unsur di dalam konteks rumus, tidak dikumpul.
     Aturan "seluruhnya rumus": sesudah spasi/angka (termasuk
     subscript unicode)/operator rumus dibuang, sisa HARUS tersusun
     dari simbol unsur tabel periodik — BUKAN sekadar huruf besar
     ("HELLO" gagal: E/L bukan unsur; "DNA" gagal: D bukan unsur;
     "Photosynthesis" gagal: huruf kecil). Lalu salah satu: ada
     angka ("CO2", "6CO", "H2SO4"), ada simbol 2-huruf ("NaCl"),
     atau tepat 2 simbol 1-huruf ("CO", "NO"). "SUN"/"WIN" (3 simbol
     tanpa angka) TIDAK ikut — kata Inggris itu lebih mungkin.
     Konsekuensi salah positif dibatasi: teks yang dilewati hanya
     "dibiarkan Inggris", tidak pernah dirusak. */
  var __TR_ELEMENT_SYMS = "He|Li|Be|Ne|Na|Mg|Al|Si|Cl|Ar|Ca|Sc|Ti|Cr|Mn|Fe|Co|Ni|Cu|Zn|Ga|Ge|As|Se|Br|Kr|Rb|Sr|Zr|Nb|Mo|Tc|Ru|Rh|Pd|Ag|Cd|In|Sn|Sb|Te|Xe|Cs|Ba|La|Ce|Pr|Nd|Pm|Sm|Eu|Gd|Tb|Dy|Ho|Er|Tm|Yb|Lu|Hf|Ta|Re|Os|Ir|Pt|Au|Hg|Tl|Pb|Bi|Po|At|Rn|Fr|Ra|Ac|Th|Pa|Np|Pu|Am|Cm|Bk|Cf|Es|Fm|Md|No|Lr|Rf|Db|Sg|Bh|Hs|Mt|Ds|Rg|Cn|Nh|Fl|Mc|Lv|Ts|Og|H|B|C|N|O|F|P|S|K|V|Y|I|W|U";
  var __trElemSeqRe = null;
  var __trElemGRe = null;
  try{ __trElemSeqRe = new RegExp("^(?:" + __TR_ELEMENT_SYMS + ")+$"); }catch(e){}
  try{ __trElemGRe = new RegExp("(?:" + __TR_ELEMENT_SYMS + ")", "g"); }catch(e){}
  function __trFormulaInfo(s){
    try{
      var t = (s || "").trim();
      if(!t) return null;
      if(!/[A-Za-z]/.test(t)) return null; /* angka saja bukan rumus */
      if(!__trElemSeqRe || !__trElemGRe) return null;
      /* RONDE 2 (ITEM 1): backslash di regex ini HARUS digandakan
         (\\s, \\uXXXX, \\-), seperti pola lain di shim ini — file ini
         adalah template literal dan di-cook dengan evaluasi template
         (scripts/minify-shim.cjs): /\s/ yang ditulis polos menjadi
         /s/ sesudah cook, dan "s+-" (s, lalu range "+" s.d. "−")
         menghapus SEMUA huruf dari sisa rumus — __trFormulaInfo
         selalu null, jadi TIDAK ADA perlindungan rumus yang hidup
         di shim yang disajikan (terbukti di /shim.js live: kelas
         "[0-9₀-₉²³¹⁰-⁹⁺⁻s+-−→...]"). Itulah mengapa fragmen
         "+ 6H", "O → C", "H", "O" lolos ke runner dan "O" menjadi
         "HAI" di mesin. */
      var rest = t.replace(/[0-9\\u2080-\\u2089\\u00B2\\u00B3\\u00B9\\u2070-\\u2079\\u207A\\u207B\\s+\\-−→⇌=·•().,/:^]+/g, "");
      if(!rest) return null;
      if(!__trElemSeqRe.test(rest)) return null;
      var syms = rest.match(__trElemGRe) || [];
      if(syms.join("") !== rest) return null; /* parse tidak utuh */
      var hasTwoLetter = false;
      for(var i = 0; i < syms.length; i++) if(syms[i].length === 2){ hasTwoLetter = true; break; }
      return { symbols: syms.length, hasDigit: /[0-9\\u2080-\\u2089\\u00B2\\u00B3\\u00B9\\u2070-\\u2079]/.test(t), hasTwoLetter: hasTwoLetter };
    }catch(e){ return null; }
  }
  function __trIsFormulaText(s){
    try{
      var info = __trFormulaInfo(s);
      if(!info) return false;
      if(info.hasDigit) return true;
      if(info.hasTwoLetter) return true;
      if(info.symbols === 2) return true; /* "CO", "NO" — bukan kata */
      /* RONDE 2 (ITEM 1): simbol tunggal ("O", "H") atau bermuatan
         ("H+", "O-") — aturan yang SAMA seperti server/runner.
         Bukti live: "O" pecahan H2O menjadi "HAI" di Google.
         Trade-off "I" (kata ganti) ikut dilewati — lihat route.ts. */
      if(info.symbols === 1){
        var t2 = (s || "").trim();
        if(/^[A-Za-z]$/.test(t2)) return true;
        if(/^[A-Za-z][+\\-−⁺⁻]$/.test(t2)) return true;
      }
      return false;
    }catch(e){ return false; }
  }
  /* Konteks rumus: node di dalam <sub>/<sup>/<math>, atau parent
     yang sama punya anak <sub>/<sup>/<math> (pecahan "6CO" +
     <sub>2</sub> serumah). Hanya dicek parent langsung (children,
     murah) — querySelector ke atas akan memindai seluruh subtree
     tiap node dan melambatkan collect halaman besar.
     RONDE 2 (ITEM 1): tambah cek SAUDARA ancestor — huruf rumus
     yang dibungkus elemen inline ("<b>O</b><sub>2</sub>",
     "<i>H</i><sub>2</sub><i>O</i>", pola umum template chem
     Wikipedia) lolos dari cek lama: parent langsungnya (<b>/<i>)
     tidak punya anak <sub>, padahal <sub> adalah saudara parent
     itu. Dicek sampai 3 tingkat ke atas (parent, kakek, buyut) —
     cukup untuk pembungkus inline, tetap murah. */
  function __trInFormulaContext(node){
    try{
      var el = node.parentElement;
      var depth = 0;
      while(el && depth < 8){
        var tn = "";
        try{ tn = (el.tagName || "").toUpperCase(); }catch(e){}
        if(tn === "SUB" || tn === "SUP" || tn === "MATH") return true;
        if(depth === 0){
          try{
            var ch = el.children;
            for(var i = 0; i < ch.length; i++){
              var ct = "";
              try{ ct = (ch[i].tagName || "").toUpperCase(); }catch(e){}
              if(ct === "SUB" || ct === "SUP" || ct === "MATH") return true;
            }
          }catch(e){}
        }
        /* RONDE 2: saudara dari ancestor ini (anak-anak dari parent
           ancestor) — <sub>/<sup> di sebelah pembungkus inline. */
        if(depth < 3){
          try{
            var par = el.parentElement;
            if(par){
              var sibs = par.children;
              for(var j = 0; j < sibs.length; j++){
                var st = "";
                try{ st = (sibs[j].tagName || "").toUpperCase(); }catch(e){}
                if(st === "SUB" || st === "SUP" || st === "MATH") return true;
              }
            }
          }catch(e){}
        }
        el = el.parentElement;
        depth++;
      }
    }catch(e){}
    return false;
  }
  /* true = node ini rumus / pecahan rumus — jangan dikumpulkan.
     (a) seluruh node berupa rumus; (b) node hanya simbol unsur DAN
     berada dalam konteks rumus ("O", "H", "C" di sebelah <sub>). */
  function __trFormulaNode(node, val){
    try{
      if(__trIsFormulaText(val)) return true;
      if(__trFormulaInfo(val) && __trInFormulaContext(node)) return true;
      return false;
    }catch(e){ return false; }
  }
  function __trSkip(node){
    try{
      var el = node.parentElement;
      while(el){
        /* tagName elemen SVG memakai kapitalisasi campuran ("clipPath",
           "text") — normalisasi supaya perbandingan di bawah berlaku
           untuk HTML maupun SVG. */
        var tn = "";
        try{ tn = (el.tagName || "").toUpperCase(); }catch(e){}
        if(tn === "SCRIPT" || tn === "STYLE" || tn === "NOSCRIPT" || tn === "TEXTAREA") return true;
        /* RUMUS (item 2, Des 2026): isi <sub>/<sup>/<math> adalah
           bagian rumus (angka subscript, muatan, ...), bukan kata —
           jangan dikumpulkan ("2" di <sub> aman sendiri, tapi
           pecahan saudaranya "6CO" ikut rusak bila diterjemahkan;
           lihat __trFormulaNode). <code>/<var>/<kbd>/<samp> berisi
           kode/identifier — menerjemahkannya merusak arti yang sama
           seperti rumus. <defs>/<clipPath>/<mask>/<pattern> SVG
           tidak dirender. */
        if(tn === "SUB" || tn === "SUP" || tn === "MATH" || tn === "CODE" || tn === "VAR" || tn === "KBD" || tn === "SAMP" || tn === "DEFS" || tn === "CLIPPATH" || tn === "MASK" || tn === "PATTERN") return true;
        /* Label diagram SVG dengan textLength: panjang render DIPAKSA
           persis — terjemahan (panjang kata beda) pasti terdistorsi;
           biarkan Inggris utuh (item 2). */
        try{
          if(tn === "TEXT" && el.getAttribute && el.getAttribute("textLength") !== null) return true;
        }catch(e){}
        try{ if(el.isContentEditable) return true; }catch(e){}
        /* Overlay OCR (§12b): teks terjemahan di dalam div overlay
           BUKAN teks halaman — jangan dikumpulkan/diterjemahkan ulang
           (tanpa ini overlay "Rubah cokelat…" terkumpul sebagai teks
           baru lalu diterjemahkan lagi jadi "[ID] Rubah cokelat…"). */
        try{ if(el.getAttribute && el.getAttribute("data-tr-ocr-line")) return true; }catch(e){}
        el = el.parentElement;
      }
    }catch(e){}
    return false;
  }
  function __trVisible(node){
    try{
      var el = node.parentElement;
      if(!el) return false;
      /* PERF-SATSET: banyak text node berbagi satu parent — getClientRects
         (pemaksa layout) di-cache per elemen selama satu pass collect /
         reapply, bukan dipanggil per node. Cache direset tiap pass
         (__trCollect / __trReapply) supaya perubahan layout antar pass
         tetap terbaca. */
      try{
        if(__trVisCache){
          var cv = __trVisCache.get(el);
          if(typeof cv === "boolean") return cv;
        }
      }catch(e){}
      var rects = el.getClientRects();
      var vis = !!(rects && rects.length > 0);
      try{ if(__trVisCache) __trVisCache.set(el, vis); }catch(e){}
      return vis;
    }catch(e){ return true; }
  }
  /* VIEWPORT-FIRST (DESAIN §4.1): posisi node terhadap viewport —
     read-only (tidak memalsukan ukuran / tidak menyembunyikan apa
     pun dari halaman). Kategori: 0 = di viewport (terlihat user),
     1 = di bawah fold, 2 = di atas viewport (sudah dilewati scroll),
     3 = tanpa info rect (atribut). "top" dipakai pengurutan di
     dalam viewport (atas dulu — yang paling atas terlihat pertama).
     Di mode desktop (halaman diperkecil) getBoundingClientRect
     mengembalikan koordinat sesudah transform — itu yang benar
     untuk "terlihat oleh user"; tidak ada penyesuaian scale. */
  function __trVpInfo(node){
    try{
      var el = node.parentElement;
      if(!el) return { cat: 3, top: 0 };
      try{
        if(__trVpCache){
          var ci = __trVpCache.get(el);
          if(ci) return ci;
        }
      }catch(e){}
      var info = { cat: 3, top: 0 };
      try{
        var rect = el.getBoundingClientRect();
        if(rect){
          var ih = window.innerHeight || 0;
          var iw = window.innerWidth || 0;
          var top = rect.top, bottom = rect.bottom, left = rect.left, right = rect.right;
          if(bottom > 0 && top < ih && right > 0 && left < iw) info = { cat: 0, top: top };
          else if(top >= ih) info = { cat: 1, top: top };
          else if(bottom <= 0) info = { cat: 2, top: top };
          else info = { cat: 1, top: top };
        }
      }catch(e){}
      try{ if(__trVpCache) __trVpCache.set(el, info); }catch(e){}
      return info;
    }catch(e){ return { cat: 3, top: 0 }; }
  }
  function __trWrap(orig, translated){
    try{
      var lead = "";
      var trail = "";
      var m1 = (orig || "").match(/^\\s*/);
      var m2 = (orig || "").match(/\\s*$/);
      if(m1) lead = m1[0];
      if(m2) trail = m2[0];
      return lead + translated + trail;
    }catch(e){ return translated; }
  }
  /* Kumpulkan dari SATU dokumen: text node (deep walk: shadow DOM)
     + atribut alt/title/placeholder (P3, tanpa OCR) + rekursi ke
     <iframe> same-origin (P1 — iframe bersarang ikut terkumpul dengan
     prefix frame supaya apply bisa dirutekan balik). */
  function __trCollectFromDoc(doc, prefix, items){
    try{
      if(!doc) return;
      var root = doc.body || doc.documentElement;
      if(root && doc.createTreeWalker){
        __trWalkDeep(root, prefix, function(node, pfx){
          try{
            var val = node.nodeValue || "";
            if(val.trim() && !__trSkip(node) && !__trFormulaNode(node, val) && __trVisible(node)){
              var orig = "";
              try{ orig = __trOriginal.get(node) || ""; }catch(e){}
              var id = __trNodeId(node, pfx);
              if(id){
                /* VIEWPORT-FIRST + CONTENT-FIRST: tag + kategori
                   pengurutan (diurutkan di __trCollect; _cat/_top/
                   _main dihapus sebelum kirim). _main = 1 bila node
                   berada di dalam <main>/<article> — konten artikel
                   didahulukan atas chrome header/nav/banner di
                   viewport yang sama (FIX-FV: tanpa ini 12 item
                   pertama hampir semuanya chrome dan h1 bisa
                   terdorong keluar batch pertama). Halaman tanpa
                   <main>/<article> tidak punya _main -> urutan lama
                   (tidak ada perubahan perilaku). */
                var vpi = __trVpInfo(node);
                var inMain = 0;
                try{
                  var pe = node.parentElement;
                  if(pe && pe.closest && pe.closest("main,article")) inMain = 1;
                }catch(e){}
                var it = { id: id, text: (orig || val).trim(), _cat: vpi.cat, _top: vpi.top };
                if(inMain) it._main = 1;
                if(vpi.cat === 0) it.vp = 1;
                items.push(it);
              }
            }
          }catch(e){}
        });
      }
      /* Atribut: alt/title/placeholder di semua elemen, termasuk yang
         di dalam shadow root (dikumpulkan lewat walk yang sama). */
      try{
        var stack = [root];
        while(stack.length){
          var r = stack.pop();
          if(!r) continue;
          var els = [];
          try{ if(r.nodeType === 1) els.push(r); }catch(e){}
          try{ var q = r.querySelectorAll ? r.querySelectorAll("*") : []; for(var qi = 0; qi < q.length; qi++) els.push(q[qi]); }catch(e){}
          for(var ei = 0; ei < els.length; ei++){
            var el = els[ei];
            try{ if(el.shadowRoot) stack.push(el.shadowRoot); }catch(e){}
            /* Overlay OCR (§12b): atribut title div overlay (= teks
               terjemahan) bukan teks halaman — jangan dikumpulkan. */
            try{ if(el.getAttribute && el.getAttribute("data-tr-ocr-line")) continue; }catch(e){}
            var attrs = ["alt", "title", "placeholder"];
            for(var ai = 0; ai < attrs.length; ai++){
              try{
                var an = attrs[ai];
                var av = el.getAttribute ? el.getAttribute(an) : null;
                if(typeof av !== "string" || !av.trim()) continue;
                /* R2-ITEM1-COINS: atribut title span.Z3988 Wikipedia berisi
                   metadata kutipan COinS/OpenURL ("ctx_ver=Z39.88...") —
                   bukan teks manusia; jangan dikumpulkan (hemat upstream
                   + tidak dihitung gagal). */
                if(/^ctx_ver=Z39\.88/i.test(av) || av.indexOf("rft_val_fmt=") !== -1) continue;
                /* Asal = nilai PERTAMA kali atribut ini dilihat (lihat
                   __trAttrOrigMap): nilai yang sudah diterjemahkan
                   jangan jadi "asal" baru di collect ulang. */
                var storedOrig = av;
                try{
                  if(__trAttrOrigMap){
                    var perEl = __trAttrOrigMap.get(el);
                    if(!perEl){ perEl = {}; __trAttrOrigMap.set(el, perEl); }
                    if(typeof perEl[an] === "string") storedOrig = perEl[an];
                    else perEl[an] = av;
                  }
                }catch(e){}
                var aid = "attr:" + (__trNextAttrId++);
                __trAttrById[aid] = el;
                __trAttrOrig[aid] = { el: el, attr: an, orig: storedOrig };
                items.push({ id: aid, text: storedOrig.trim(), _cat: 3, _top: 0 });
              }catch(e){}
            }
          }
        }
      }catch(e){}
      /* Iframe bersarang same-origin: kumpulkan langsung dari
         contentDocument (tanpa menunggu shim di dalam iframe). */
      try{
        var frames = doc.querySelectorAll ? doc.querySelectorAll("iframe") : [];
        for(var fi = 0; fi < frames.length; fi++){
          try{
            var cdoc = frames[fi].contentDocument;
            if(cdoc){ __trObserveDoc(cdoc); __trCollectFromDoc(cdoc, prefix + "." + fi, items); }
          }catch(e){}
        }
      }catch(e){}
    }catch(e){}
  }
  function __trCollect(){
    var items = [];
    /* PERF-SATSET: reset cache visibilitas untuk pass ini. */
    try{ __trVisCache = (typeof WeakMap !== "undefined") ? new WeakMap() : null; }catch(e){ __trVisCache = null; }
    try{ __trVpCache = (typeof WeakMap !== "undefined") ? new WeakMap() : null; }catch(e){ __trVpCache = null; }
    try{ __trCollectFromDoc(document, "0", items); }catch(e){}
    /* VIEWPORT-FIRST + CONTENT-FIRST (DESAIN §4.1, FIX-FV): urutkan
       sebelum dikirim — (a) di viewport, konten <main>/<article>
       dulu (top menaik), baru chrome header/nav/banner (top menaik);
       (b) di bawah fold, urutan dokumen; (c) di atas viewport,
       urutan dokumen; (d) atribut, terakhir. Sort stabil (JS modern)
       jadi urutan dokumen di dalam satu kategori dipertahankan.
       Chunk pertama (200 item) = viewport. _cat/_top/_main hanya
       untuk pengurutan — dihapus sebelum kirim; vp:1 dipertahankan
       sebagai tag (parent mengabaikannya). */
    try{
      items.sort(function(a, b){
        var ca = (a && typeof a._cat === "number") ? a._cat : 3;
        var cb = (b && typeof b._cat === "number") ? b._cat : 3;
        if(ca !== cb) return ca - cb;
        var ma = (a && a._main) ? 0 : 1;
        var mb = (b && b._main) ? 0 : 1;
        if(ma !== mb) return ma - mb;
        if(ca === 0) return ((a._top || 0) - (b._top || 0));
        return 0;
      });
      for(var si = 0; si < items.length; si++){
        try{ delete items[si]._cat; delete items[si]._top; delete items[si]._main; }catch(e){}
      }
    }catch(e){}
    return items;
  }
  function __trApply(items){
    try{
      if(!items) return;
      for(var i = 0; i < items.length; i++){
        try{
          var it = items[i];
          if(!it || (typeof it.id !== "string" && typeof it.id !== "number") || typeof it.translated !== "string") continue;
          /* Item atribut: kembalikan ke atributnya (bukan text node). */
          var ainfo = __trAttrOrig[it.id];
          if(ainfo){
            try{
              if(typeof ainfo.orig === "string") ainfo.el.setAttribute(ainfo.attr, it.translated);
              __trTranslatedById[it.id] = it.translated;
              try{ __trByOriginal[ainfo.orig.trim()] = it.translated; }catch(e){}
            }catch(e){}
            continue;
          }
          var node = __trNodeById[it.id];
          if(!node) continue;
          var cur = node.nodeValue || "";
          try{ if(!__trOriginal.has(node)) __trOriginal.set(node, cur); }catch(e){}
          var orig = "";
          try{ orig = __trOriginal.get(node) || cur; }catch(e){}
          __trTranslatedById[it.id] = it.translated;
          try{ __trByOriginal[orig.trim()] = it.translated; }catch(e){}
          var next = __trWrap(orig, it.translated);
          if(cur !== next) node.nodeValue = next;
        }catch(e){}
      }
      __trEnabled = true;
      __trTotal = __trCountKnown();
      __trSendState();
    }catch(e){}
  }
  /* OCR teks-gambar/canvas (§12b, Des 2026): Tesseract.js v6.0.1
     self-hosted (/ocr/*) — worker HARUS di dokumen yang sama dengan
     gambarnya, jadi SEMUA OCR jalan di shim (iframe), bukan parent.
     Protokol (tambahan dari §12):
       shim -> parent  { type: "pijar-translate-images", requestId,
                         images: [{id, kind, alt}] }
                       = "ada gambar terlihat, OCR sedang dimuat"
                       (parent menampilkan toast "Memuat OCR…").
       shim -> parent  { type: "pijar-translate-ocr", requestId, imageId,
                         lines: [{text, conf, bbox:{x0,y0,x1,y1}}],
                         imgW, imgH }
                       = satu gambar selesai di-OCR (per baris).
       parent -> shim  { type: "pijar-translate", action: "apply-ocr",
                         requestId, imageId,
                         lines: [{text, translated, bbox, imgW, imgH}] }
                       = terjemahan per baris; shim menempelkan SATU
                       div absolut per BARIS di atas gambar (per-kata
                       tidak layak: kata Indonesia lebih panjang).
     Lazy-load: worker hanya dibuat saat collect menemukan ≥1 gambar
     terlihat yang belum ter-cache; traineddata di-cache IndexedDB
     oleh Tesseract sendiri. Cache shim per src+ukuran (canvas:
     + sidik jari dataURL) supaya toggle on/off tidak OCR ulang.
     Batasan: maks 20 gambar/aktivasi (yang terlihat dulu), lewati
     gambar >2000 px (downscale ke maks 1600 px), OCR sekuensial
     1 worker, timeout ~15 dtk/gambar — gagal = gambar dilewati
     diam-diam, teks halaman tetap diterjemahkan. conf rata-rata
     <60 (atau OCR kosong) + ada alt = alt dipakai sebagai satu
     baris fallback menutupi gambar. Overlay disimpan di
     __trOcrOverlayById supaya __trRestore() menghapusnya; wrapper
     position:relative dilepas lagi saat restore. Gambar di <iframe>
     bersarang dikumpulkan langsung dari contentDocument (seperti
     teks di __trCollectFromDoc) — shim di dalam iframe itu TIDAK
     menjalankan OCR sendiri karena collect tidak diteruskan ke bawah.
     "apply-ocr" yang id-nya bukan milik dokumen ini diteruskan ke
     bawah (jaga-jaga) supaya tetap sampai ke shim pemilik gambar.
     Tombol "Terjemah gambar (OCR)" (Des 2026): parent -> shim
     { action: "collect-ocr", requestId } = OCR saja tanpa collect
     teks; manual=true mereset latch __trOcrFailed supaya tombol bisa
     mencoba lagi. { action: "clear-ocr" } = hapus overlay OCR saja.
     Shim -> parent  { type: "pijar-translate-ocr-done", requestId,
                       images, lines } = satu jalan OCR selesai
     (termasuk 0 gambar / 0 baris, supaya parent bisa toast jujur);
     { type: "pijar-translate-ocr-error", requestId,
       reason: "load-failed" } = worker gagal dimuat. Jalan OCR yang
     datang saat worker sibuk DIANTREKAN (__trOcrQueue), bukan dibuang. */
  var __trOcrCache = {};
  var __trOcrById = {};
  var __trOcrOverlayById = {};
  var __trOcrNextId = 1;
  var __trOcrWorker = null;
  var __trOcrWorkerPromise = null;
  var __trOcrFailed = false;
  var __trOcrBusy = false;
  /* Tombol "Terjemah gambar (OCR)" (Des 2026): OCR on-demand tanpa
     collect teks. __trOcrQueue = antrean jalan OCR saat worker sedang
     sibuk (sebelumnya pending dibuang diam-diam); __trOcrJobs =
     hitung per-requestId supaya parent tahu kapan satu jalan OCR
     selesai (done) atau worker gagal (error) — umpan balik jujur,
     bukan diam. */
  var __trOcrQueue = [];
  var __trOcrJobs = {};
  /* PERF-SATSET: timer tunda kickoff OCR sesudah "collect" (lihat
     __trOnMessage) — teks halaman tidak boleh antre di belakang
     muat worker Tesseract. Timer dibatalkan saat "restore". */
  var __trOcrKickTimer = 0;
  function __trOcrHash(s){
    var h = 0;
    try{
      for(var i = 0; i < s.length; i += 7){ h = (h * 31 + s.charCodeAt(i)) % 1000000007; }
    }catch(e){}
    return String(h);
  }
  function __trOcrVisibleEl(el){
    try{
      if(!el || !el.getClientRects) return false;
      var r = el.getBoundingClientRect();
      if(!r || r.width < 40 || r.height < 12) return false;
      var rects = el.getClientRects();
      if(!rects || rects.length === 0) return false;
      var cs = null;
      try{ cs = (el.ownerDocument.defaultView || window).getComputedStyle(el); }catch(e){}
      if(cs && (cs.display === "none" || cs.visibility === "hidden")) return false;
      return true;
    }catch(e){ return false; }
  }
  function __trCollectImagesFromDoc(doc, out){
    try{
      if(!doc || out.length >= 20) return;
      var stack = [doc.body || doc.documentElement];
      while(stack.length && out.length < 20){
        var r = stack.pop();
        if(!r) continue;
        var els = [];
        try{ if(r.nodeType === 1) els.push(r); }catch(e){}
        try{
          var q = r.querySelectorAll ? r.querySelectorAll("img,canvas") : [];
          for(var qi = 0; qi < q.length; qi++) els.push(q[qi]);
        }catch(e){}
        for(var ei = 0; ei < els.length; ei++){
          if(out.length >= 20) break;
          var el = els[ei];
          try{
            var tn = (el.tagName || "").toUpperCase();
            if(tn !== "IMG" && tn !== "CANVAS") continue;
            if(!__trOcrVisibleEl(el)) continue;
            var w = 0, h = 0, src = "";
            if(tn === "IMG"){
              if(!el.complete || !el.naturalWidth) continue;
              w = el.naturalWidth; h = el.naturalHeight;
              src = el.currentSrc || el.src || "";
            } else {
              w = el.width || 0; h = el.height || 0;
              src = "canvas";
            }
            if(!w || !h) continue;
            /* Id STABIL per elemen (bukan counter per collect): tanpa
               ini recollect memberi id baru ke gambar yang sama,
               cache-hit terkirim ulang, dedupe parent (per imageId)
               gagal, dan __trOcrApply menempelkan overlay GANDA di
               atas gambar yang sama. Id disimpan di elemen; elemen
               baru hasil re-render SPA wajar mendapat id baru (cache
               tetap kena via kunci src+ukuran). */
            var id = "";
            try{ id = el.__trOcrId || ""; }catch(e){}
            if(!id){
              id = "img:" + (__trOcrNextId++);
              try{ el.__trOcrId = id; }catch(e){}
            }
            __trOcrById[id] = el;
            var alt = "";
            try{ alt = (el.getAttribute && el.getAttribute("alt")) || ""; }catch(e){}
            out.push({ id: id, kind: tn === "IMG" ? "img" : "canvas", src: src, alt: alt, w: w, h: h });
          }catch(e){}
        }
        try{
          var all = r.querySelectorAll ? r.querySelectorAll("*") : [];
          for(var ai = 0; ai < all.length; ai++){
            try{ if(all[ai].shadowRoot) stack.push(all[ai].shadowRoot); }catch(e){}
          }
        }catch(e){}
      }
      /* Iframe bersarang same-origin: seperti teks, kumpulkan
         langsung dari contentDocument. */
      try{
        var frames = doc.querySelectorAll ? doc.querySelectorAll("iframe") : [];
        for(var fi = 0; fi < frames.length; fi++){
          try{
            var cdoc = frames[fi].contentDocument;
            if(cdoc && out.length < 20) __trCollectImagesFromDoc(cdoc, out);
          }catch(e){}
        }
      }catch(e){}
    }catch(e){}
  }
  function __trCollectImages(){
    var out = [];
    try{ __trCollectImagesFromDoc(document, out); }catch(e){}
    return out;
  }
  function __trOcrCacheKeyFor(img){
    try{
      var el = __trOcrById[img.id];
      if(img.kind === "canvas" && el){
        var fp = "";
        try{ fp = __trOcrHash(el.toDataURL("image/png").slice(0, 4096)); }catch(e){ fp = "x"; }
        return "canvas|" + fp + "|" + img.w + "x" + img.h;
      }
      var srcKey = img.src || "";
      if(srcKey.indexOf("data:") === 0) srcKey = "data:" + __trOcrHash(srcKey);
      return img.kind + "|" + srcKey + "|" + img.w + "x" + img.h;
    }catch(e){ return img.id; }
  }
  function __trOcrLoadScript(){
    return new Promise(function(resolve){
      try{
        if(window.Tesseract){ resolve(true); return; }
        var s = document.createElement("script");
        var done = false;
        var finish = function(ok){ if(!done){ done = true; resolve(ok); } };
        s.onload = function(){ finish(true); };
        s.onerror = function(){ finish(false); };
        s.src = "/ocr/tesseract.min.js";
        (document.head || document.documentElement).appendChild(s);
        window.setTimeout(function(){ finish(!!window.Tesseract); }, 15000);
      }catch(e){ resolve(false); }
    });
  }
  function __trOcrLoadWorker(){
    if(__trOcrWorker) return Promise.resolve(__trOcrWorker);
    if(__trOcrWorkerPromise) return __trOcrWorkerPromise;
    __trOcrWorkerPromise = __trOcrLoadScript().then(function(ok){
      if(!ok || !window.Tesseract || !window.Tesseract.createWorker) throw new Error("tesseract-load-failed");
      return Promise.race([
        window.Tesseract.createWorker("eng+ind", 1, {
          workerPath: "/ocr/worker.min.js",
          corePath: "/ocr/tesseract-core-simd-lstm.js",
          langPath: "/ocr/lang/",
          workerBlobURL: false
        }),
        new Promise(function(_, rej){ window.setTimeout(function(){ rej(new Error("ocr-worker-timeout")); }, 25000); })
      ]);
    }).then(function(w){
      __trOcrWorker = w;
      return w;
    }).catch(function(e){
      __trOcrFailed = true;
      __trOcrWorkerPromise = null;
      return null;
    });
    return __trOcrWorkerPromise;
  }
  /* ITEM 2 — relay gambar lintas-origin untuk OCR (Des 2026).
     AKAR MASALAH (dibuktikan dari public/ocr/tesseract.min.js,
     loadImage Tesseract.js v6): recognize(<img>) me-fetch() img.src
     apa adanya (mode CORS) lalu arrayBuffer(); recognize(<canvas>)
     memanggil toBlob(). Gambar login Pijar (logo
     pijar_sekolah_white.png + ilustrasi Il_login_new.svg) disajikan
     dari CDN Aliyun OSS tanpa header Access-Control-Allow-Origin —
     fetch() Tesseract selalu gagal CORS -> recognize() reject ->
     OCR 0 baris ("tidak ada teks") + belasan console error tiap
     "Terjemah halaman" ON. Jalur canvas pun gagal: drawImage gambar
     lintas-origin menodai canvas sehingga toBlob/getImageData
     melempar SecurityError.
     PERBAIKAN: sebelum recognize, gambar <img> lintas-origin
     diambil dulu lewat relay same-origin /api/img?u=<url> (server
     mem-proxy byte-nya + mengembalikan header CORS yang benar),
     lalu dikenali dari Image same-origin (blob URL): fetch()
     Tesseract tidak kena CORS, canvas tidak ternoda. Blob URL
     di-cache per src supaya satu gambar tidak di-relay berulang.
     Gagal relay (timeout 10 dtk / upstream 4xx-5xx / bukan gambar)
     = fallback ke elemen asli (perilaku lama: gambar itu 0 baris,
     halaman tetap diterjemahkan). Canvas tidak disentuh: canvas
     yang sudah ternoda tetap tidak bisa dibaca siapa pun, dan itu
     di luar jangkauan item ini. */
  var __trOcrProxyBySrc = {};
  function __trOcrCleanImgEl(el, img){
    try{
      if(!el || !img || img.kind !== "img") return Promise.resolve(el);
      var src = "";
      try{ src = el.currentSrc || el.src || ""; }catch(e){}
      if(!src || src.indexOf("data:") === 0 || src.indexOf("blob:") === 0) return Promise.resolve(el);
      var cross = false;
      try{
        var u = new URL(src, window.location.href);
        cross = (u.protocol === "http:" || u.protocol === "https:") && u.origin !== window.location.origin;
      }catch(e){ return Promise.resolve(el); }
      if(!cross) return Promise.resolve(el);
      var hit = __trOcrProxyBySrc[src];
      if(hit && hit.img && hit.img.complete && hit.img.naturalWidth) return Promise.resolve(hit.img);
      return new Promise(function(resolve){
        var ctl = null;
        try{ ctl = new AbortController(); }catch(e){}
        var to = window.setTimeout(function(){ try{ if(ctl) ctl.abort(); }catch(e){} }, 10000);
        var opts = ctl ? { signal: ctl.signal } : undefined;
        window.fetch("/api/img?u=" + encodeURIComponent(src), opts).then(function(res){
          window.clearTimeout(to);
          if(!res || !res.ok) throw new Error("img-relay-" + (res && res.status));
          return res.blob();
        }).then(function(blob){
          if(!blob || !blob.size) throw new Error("img-relay-empty");
          var url = URL.createObjectURL(blob);
          var im = new Image();
          im.onload = function(){
            try{ im.__trOcrProxied = true; }catch(e){}
            __trOcrProxyBySrc[src] = { url: url, img: im };
            resolve(im);
          };
          im.onerror = function(){ try{ URL.revokeObjectURL(url); }catch(e){} resolve(el); };
          im.src = url;
        }).catch(function(){ window.clearTimeout(to); resolve(el); });
      });
    }catch(e){ return Promise.resolve(el); }
  }
  function __trOcrSourceFor(el, img){
    try{
      var maxSide = 1600;
      var w = img.w, h = img.h;
      /* Gambar yang sudah di-relay (__trOcrProxied): SELALU rasterisasi
         lewat canvas, bukan hanya saat >2000 px. Dua alasan: (1) SVG —
         byte mentah SVG tidak bisa didekode Tesseract/leptonica, tapi
         hasil raster canvas = PNG yang bisa; (2) canvas dari Image
         same-origin (blob) tidak ternoda, jadi toBlob() di loadImage
         aman. Gambar raster biasa hanya membayar satu rasterisasi
         ekstra yang sama persis ukurannya. */
      var forceCanvas = false;
      try{ forceCanvas = !!el.__trOcrProxied; }catch(e){}
      if(!forceCanvas && w <= 2000 && h <= 2000) return { src: el, w: w, h: h };
      var scale = forceCanvas ? Math.min(1, maxSide / w, maxSide / h) : Math.min(maxSide / w, maxSide / h);
      var nw = Math.max(1, Math.round(w * scale));
      var nh = Math.max(1, Math.round(h * scale));
      var cv = (el.ownerDocument || document).createElement("canvas");
      cv.width = nw; cv.height = nh;
      var ctx = cv.getContext("2d");
      if(!ctx) return { src: el, w: w, h: h };
      ctx.drawImage(el, 0, 0, nw, nh);
      return { src: cv, w: nw, h: nh };
    }catch(e){ return { src: el, w: img.w, h: img.h }; }
  }
  /* v6: recognize() polos TIDAK mengembalikan data.words/blocks —
     harus {text:true, blocks:true}, lalu kata+bbox dari
     blocks -> paragraphs -> lines -> words. */
  function __trOcrLinesFromBlocks(blocks){
    var lines = [];
    try{
      (blocks || []).forEach(function(b){
        (b.paragraphs || []).forEach(function(p){
          (p.lines || []).forEach(function(l){
            var words = l.words || [];
            var text = "";
            var confSum = 0, confN = 0;
            var x0 = 0, y0 = 0, x1 = 0, y1 = 0, first = true;
            words.forEach(function(wd){
              var t = (wd.text || "").trim();
              if(!t) return;
              text = text ? text + " " + t : t;
              if(typeof wd.confidence === "number"){ confSum += wd.confidence; confN++; }
              var bb = wd.bbox || null;
              if(bb){
                if(first){ x0 = bb.x0; y0 = bb.y0; x1 = bb.x1; y1 = bb.y1; first = false; }
                else{
                  if(bb.x0 < x0) x0 = bb.x0;
                  if(bb.y0 < y0) y0 = bb.y0;
                  if(bb.x1 > x1) x1 = bb.x1;
                  if(bb.y1 > y1) y1 = bb.y1;
                }
              }
            });
            if(text){
              lines.push({ text: text, conf: confN ? Math.round(confSum / confN * 10) / 10 : 0,
                bbox: { x0: x0, y0: y0, x1: x1, y1: y1 } });
            }
          });
        });
      });
    }catch(e){}
    return lines;
  }
  function __trOcrPost(imageId, lines, imgW, imgH, requestId){
    try{
      window.parent.postMessage({ type: "pijar-translate-ocr", requestId: requestId, imageId: imageId,
        lines: lines, imgW: imgW, imgH: imgH }, window.location.origin);
    }catch(e){}
    /* Hitung jalan OCR per requestId: sesudah semua gambar terposting
       (termasuk yang 0 baris), kirim ringkasan done supaya parent bisa
       memberi toast jujur ("Tidak ada teks…") — bukan diam. */
    try{
      var job = __trOcrJobs[requestId];
      if(job){
        job.received += 1;
        job.lines += (lines || []).length;
        if(job.received >= job.expected){
          var totalLines = job.lines;
          var n = job.expected;
          delete __trOcrJobs[requestId];
          __trOcrPostDone(requestId, n, totalLines);
        }
      }
    }catch(e){}
  }
  function __trOcrPostDone(requestId, images, lines){
    try{
      window.parent.postMessage({ type: "pijar-translate-ocr-done", requestId: requestId, images: images, lines: lines }, window.location.origin);
    }catch(e){}
  }
  function __trOcrPostError(requestId, reason){
    try{
      delete __trOcrJobs[requestId];
      window.parent.postMessage({ type: "pijar-translate-ocr-error", requestId: requestId, reason: reason }, window.location.origin);
    }catch(e){}
  }
  function __trOcrDrainQueue(){
    try{
      if(__trOcrBusy) return;
      var q = __trOcrQueue.shift();
      if(q) __trOcrRun(q.requestId, q.pending);
    }catch(e){}
  }
  function __trOcrRun(requestId, pending){
    if(!pending || pending.length === 0) return;
    /* Worker sibuk (jalan OCR lain masih berjalan): ANTREKAN, jangan
       buang — antrean dikuras saat jalan sebelumnya selesai. */
    if(__trOcrBusy){ __trOcrQueue.push({ requestId: requestId, pending: pending }); return; }
    __trOcrBusy = true;
    try{
      window.parent.postMessage({ type: "pijar-translate-images", requestId: requestId,
        images: pending.map(function(p){ return { id: p.id, kind: p.kind, alt: p.alt }; }) }, window.location.origin);
    }catch(e){}
    __trOcrLoadWorker().then(function(worker){
      if(!worker){ __trOcrBusy = false; __trOcrPostError(requestId, "load-failed"); __trOcrDrainQueue(); return; }
      var chain = Promise.resolve();
      pending.forEach(function(img){
        chain = chain.then(function(){
          var el = __trOcrById[img.id];
          if(!el) return;
          var key = __trOcrCacheKeyFor(img);
          /* ITEM 2: gambar lintas-origin dibersihkan dulu lewat relay
             /api/img (lihat __trOcrCleanImgEl) — tanpa ini fetch()
             Tesseract kena CORS dan gambar itu selalu 0 baris. */
          return __trOcrCleanImgEl(el, img).then(function(cleanEl){
            var srcEl = cleanEl || el;
            var prep = __trOcrSourceFor(srcEl, img);
            var work = null;
            try{
              work = worker.recognize(prep.src, {}, { text: true, blocks: true });
            }catch(e){
              try{ work = worker.recognize(srcEl.toDataURL("image/png"), {}, { text: true, blocks: true }); }
              catch(e2){ work = Promise.reject(e2); }
            }
            return Promise.race([
              work,
              new Promise(function(_, rej){ window.setTimeout(function(){ rej(new Error("ocr-image-timeout")); }, 15000); })
            ]).then(function(res){
              var lines = __trOcrLinesFromBlocks(res && res.data ? res.data.blocks : null);
              /* Buang baris sampah (conf <50) bila masih ada baris
                 bagus (≥50) — di halaman nyata label diagram yang
                 terbaca sepotong ("Hap", conf 30) ikut jadi overlay
                 berisi terjemahan ngawur. Bila SEMUA baris jelek,
                 pertahankan semuanya (lebih baik dari tidak ada). */
              var goodLines = lines.filter(function(l){ return (l.conf || 0) >= 50; });
              if(goodLines.length > 0 && goodLines.length < lines.length) lines = goodLines;
              var confSum = 0;
              lines.forEach(function(l){ confSum += (l.conf || 0); });
              var avg = lines.length ? confSum / lines.length : 0;
              if((lines.length === 0 || avg < 60) && img.alt && img.alt.trim()){
                lines = [{ text: img.alt.trim(), conf: 0, bbox: { x0: 0, y0: 0, x1: prep.w, y1: prep.h }, fallback: true }];
              }
              __trOcrCache[key] = { lines: lines, imgW: prep.w, imgH: prep.h };
              __trOcrPost(img.id, lines, prep.w, prep.h, requestId);
            }).catch(function(e){
              __trOcrCache[key] = { lines: [], imgW: prep.w, imgH: prep.h };
              /* Gambar gagal di-OCR tetap diposting (0 baris) supaya
                 hitung job selesai dan parent tidak menunggu selamanya. */
              __trOcrPost(img.id, [], prep.w, prep.h, requestId);
            });
          });
        });
      });
      return chain.then(function(){ __trOcrBusy = false; __trOcrDrainQueue(); });
    }).catch(function(e){ __trOcrBusy = false; __trOcrPostError(requestId, "load-failed"); __trOcrDrainQueue(); });
  }
  function __trOcrKickoff(requestId, manual){
    try{
      if(__trOcrFailed){
        if(!manual) return;
        /* Pemicu manual (tombol OCR): latch gagal BUKAN permanen —
           beri satu kesempatan lagi memuat worker. */
        __trOcrFailed = false;
        if(!__trOcrWorker) __trOcrWorkerPromise = null;
      }
      var images = __trCollectImages();
      if(images.length === 0){
        __trOcrPostDone(requestId, 0, 0);
        return;
      }
      __trOcrJobs[requestId] = { expected: images.length, received: 0, lines: 0 };
      var pending = [];
      images.forEach(function(img){
        var key = __trOcrCacheKeyFor(img);
        var hit = __trOcrCache[key];
        if(hit){
          __trOcrPost(img.id, hit.lines, hit.imgW, hit.imgH, requestId);
        } else {
          pending.push(img);
        }
      });
      if(pending.length > 0) __trOcrRun(requestId, pending);
    }catch(e){}
  }
  function __trOcrWrap(el){
    try{
      if(!el || !el.parentNode) return null;
      if(el.__trOcrWrapper && el.__trOcrWrapper.parentNode) return el.__trOcrWrapper;
      var doc = el.ownerDocument || document;
      var cs = null;
      try{ cs = (doc.defaultView || window).getComputedStyle(el); }catch(e){}
      var wrap = doc.createElement("span");
      wrap.setAttribute("data-tr-ocr-wrap", "1");
      wrap.style.position = "relative";
      wrap.style.display = (cs && cs.display === "block") ? "block" : "inline-block";
      if(cs && cs.display === "block"){ try{ wrap.style.width = el.clientWidth + "px"; }catch(e){} }
      try{ wrap.style.margin = cs ? cs.margin : ""; }catch(e){}
      try{ wrap.style.verticalAlign = cs ? cs.verticalAlign : ""; }catch(e){}
      try{ el.__trOcrMarginOrig = el.style.margin; el.style.margin = "0"; }catch(e){}
      el.parentNode.insertBefore(wrap, el);
      wrap.appendChild(el);
      el.__trOcrWrapper = wrap;
      return wrap;
    }catch(e){ return null; }
  }
  function __trOcrClearOne(imageId){
    try{
      var rec = __trOcrOverlayById[imageId];
      if(!rec) return;
      (rec.divs || []).forEach(function(d){ try{ if(d.parentNode) d.parentNode.removeChild(d); }catch(e){} });
      var el = rec.el, wrap = rec.wrap;
      if(el && wrap && wrap.parentNode){
        try{
          wrap.parentNode.insertBefore(el, wrap);
          wrap.parentNode.removeChild(wrap);
        }catch(e){}
        try{ el.style.margin = rec.marginOrig || ""; }catch(e){}
        try{ el.__trOcrWrapper = null; }catch(e){}
      }
      delete __trOcrOverlayById[imageId];
    }catch(e){}
  }
  function __trOcrClearOverlays(){
    try{
      for(var id in __trOcrOverlayById){
        if(Object.prototype.hasOwnProperty.call(__trOcrOverlayById, id)) __trOcrClearOne(id);
      }
    }catch(e){}
  }
  function __trOcrApply(imageId, lines){
    try{
      if(typeof imageId !== "string" || !imageId) return;
      __trOcrClearOne(imageId);
      var el = __trOcrById[imageId];
      if(!el || !lines || !lines.length) return;
      var usable = [];
      lines.forEach(function(l){
        if(l && typeof l.translated === "string" && l.translated.trim() && l.bbox) usable.push(l);
      });
      if(usable.length === 0) return;
      var wrap = __trOcrWrap(el);
      if(!wrap) return;
      var doc = el.ownerDocument || document;
      var dispW = el.clientWidth || 0, dispH = el.clientHeight || 0;
      if(!dispW || !dispH) return;
      var divs = [];
      var marginOrig = "";
      try{ marginOrig = el.__trOcrMarginOrig || ""; }catch(e){}
      usable.forEach(function(l){
        var srcW = (typeof l.imgW === "number" && l.imgW) || 0;
        var srcH = (typeof l.imgH === "number" && l.imgH) || 0;
        if(!srcW || !srcH) return;
        var sx = dispW / srcW, sy = dispH / srcH;
        var bb = l.bbox;
        var left = bb.x0 * sx, top = bb.y0 * sy;
        var w = Math.max(8, (bb.x1 - bb.x0) * sx);
        var h = Math.max(10, (bb.y1 - bb.y0) * sy);
        var d = doc.createElement("div");
        d.setAttribute("data-tr-ocr-line", "1");
        d.className = "pijar-tr-ocr-line";
        d.textContent = l.translated;
        d.title = l.translated;
        d.style.position = "absolute";
        d.style.left = left + "px";
        d.style.top = top + "px";
        d.style.width = w + "px";
        d.style.height = h + "px";
        d.style.background = "#ffffff";
        d.style.color = "#111111";
        d.style.border = "1px solid rgba(0,0,0,0.25)";
        d.style.boxSizing = "border-box";
        d.style.overflow = "hidden";
        d.style.whiteSpace = "nowrap";
        d.style.textAlign = "center";
        d.style.lineHeight = "1";
        d.style.display = "flex";
        d.style.alignItems = "center";
        d.style.justifyContent = "center";
        d.style.pointerEvents = "none";
        d.style.zIndex = "9999";
        d.style.padding = "0 1px";
        var fs = Math.max(8, Math.floor(h * 0.72));
        d.style.fontSize = fs + "px";
        wrap.appendChild(d);
        while(fs > 8 && d.scrollWidth > d.clientWidth){
          fs -= 1;
          d.style.fontSize = fs + "px";
        }
        divs.push(d);
      });
      if(divs.length > 0){
        __trOcrOverlayById[imageId] = { el: el, wrap: wrap, divs: divs, marginOrig: marginOrig };
      } else {
        __trOcrClearOne(imageId);
      }
    }catch(e){}
  }
  function __trRestore(){
    try{
      for(var id in __trNodeById){
        try{
          if(!Object.prototype.hasOwnProperty.call(__trNodeById, id)) continue;
          var node = __trNodeById[id];
          if(!node) continue;
          var orig = null;
          try{ orig = __trOriginal.get(node); }catch(e){}
          if(typeof orig === "string" && node.nodeValue !== orig) node.nodeValue = orig;
        }catch(e){}
      }
      /* Atribut kembali ke nilai asli. */
      for(var aid in __trAttrOrig){
        try{
          if(!Object.prototype.hasOwnProperty.call(__trAttrOrig, aid)) continue;
          var ai = __trAttrOrig[aid];
          if(ai && ai.el && typeof ai.orig === "string"){
            try{ if(ai.el.getAttribute(ai.attr) !== ai.orig) ai.el.setAttribute(ai.attr, ai.orig); }catch(e){}
          }
        }catch(e){}
      }
      /* Overlay OCR (§12b) ikut dihapus + wrapper dilepas. */
      try{ __trOcrClearOverlays(); }catch(e){}
      __trTranslatedById = {};
      __trByOriginal = {};
      __trAttrById = {};
      __trAttrOrig = {};
      __trEnabled = false;
      __trSendState();
    }catch(e){}
  }
  /* Re-apply + antrean teks baru (P0): jalan di SEMUA dokumen
     (dokumen ini, shadow root, iframe same-origin). Node baru yang
     teksnya belum dikenal TIDAK lagi dibiarkan Inggris — dikumpulkan
     ke antrean lalu dikirim sebagai collect susulan (more:true) agar
     parent fetch batch tambahan; __trTotal diperbarui saat node baru
     diterjemahkan (lewat __trApply -> __trCountKnown). */
  function __trReapply(){
    try{
      if(!__trEnabled) return;
      /* PERF-SATSET: reset cache visibilitas untuk pass ini. */
      try{ __trVisCache = (typeof WeakMap !== "undefined") ? new WeakMap() : null; }catch(e){ __trVisCache = null; }
      var fresh = [];
      var now = Date.now();
      function visitDoc(doc, prefix){
        try{
          if(!doc) return;
          var root = doc.body || doc.documentElement;
          if(root && doc.createTreeWalker){
            __trWalkDeep(root, prefix, function(node, pfx){
              try{
                var val = node.nodeValue || "";
                if(val.trim() && !__trSkip(node)){
                  var orig = null;
                  try{ orig = __trOriginal.get(node); }catch(e){}
                  if(orig !== null && typeof orig === "string"){
                    var id = "";
                    try{ id = __trIdByNode.get(node) || ""; }catch(e){}
                    var tr = id ? __trTranslatedById[id] : null;
                    if(typeof tr === "string"){
                      var next = __trWrap(orig, tr);
                      if(val !== next) node.nodeValue = next;
                    }
                  } else {
                    var known = __trByOriginal[val.trim()];
                    if(typeof known === "string"){
                      var nid = __trNodeId(node, pfx);
                      if(nid){
                        try{ __trOriginal.set(node, val); }catch(e){}
                        __trTranslatedById[nid] = known;
                        var next2 = __trWrap(val, known);
                        if(val !== next2) node.nodeValue = next2;
                      }
                    } else if(__trVisible(node) && !__trFormulaNode(node, val)){
                      /* Teks baru yang belum pernah diterjemahkan:
                         antrekan untuk collect susulan (maks 1 kirim
                         per teks per 10 dtk supaya tidak membanjiri). */
                      var key = val.trim();
                      var lastSent = __trMoreSent[key] || 0;
                      if(now - lastSent > 10000){
                        __trMoreSent[key] = now;
                        var fid = __trNodeId(node, pfx);
                        if(fid) fresh.push({ id: fid, text: key });
                      }
                    }
                  }
                }
              }catch(e){}
            });
          }
          try{
            var frames = doc.querySelectorAll ? doc.querySelectorAll("iframe") : [];
            for(var fi = 0; fi < frames.length; fi++){
              try{
                var cdoc = frames[fi].contentDocument;
                if(cdoc){ __trObserveDoc(cdoc); visitDoc(cdoc, prefix + "." + fi); }
              }catch(e){}
            }
          }catch(e){}
        }catch(e){}
      }
      visitDoc(document, "0");
      if(fresh.length > 0){
        __trTotal = __trCountKnown();
        try{ window.parent.postMessage({ type: "pijar-translate-collect", requestId: __trLastRequestId, items: fresh, total: __trTotal, done: __trTotal, more: true }, window.location.origin); }catch(e){}
      }
    }catch(e){}
  }
  function __trObsSchedule(){
    try{
      if(!__trEnabled) return;
      if(__trObsTimer) window.clearTimeout(__trObsTimer);
      __trObsTimer = window.setTimeout(function(){
        try{
          __trReapply();
          __trSendState();
        }catch(e){}
      }, 300);
    }catch(e){}
  }
  function __trOnMessage(e){
    try{
      if(!e || e.origin !== window.location.origin) return;
      if(!e.data || e.data.type !== "pijar-translate") return;
      var action = e.data.action;
      if(action === "collect"){
        if(typeof e.data.requestId === "number") __trLastRequestId = e.data.requestId;
        var items = __trCollect();
        __trTotal = items.length;
        var CHUNK = 200;
        if(items.length === 0){
          try{ window.parent.postMessage({ type: "pijar-translate-collect", requestId: e.data.requestId, items: [], total: 0, done: 0 }, window.location.origin); }catch(err){}
        } else {
          for(var s = 0; s < items.length; s += CHUNK){
            try{ window.parent.postMessage({ type: "pijar-translate-collect", requestId: e.data.requestId, items: items.slice(s, s + CHUNK), total: items.length, done: Math.min(s + CHUNK, items.length) }, window.location.origin); }catch(err){}
          }
        }
        /* OCR (§12b): gambar terlihat di-OCR async (lazy-load worker);
           hasilnya dikirim sebagai pijar-translate-ocr per gambar.
           PERF-SATSET: kickoff DITUNDA 1200 ms sesudah collect — muat
           script + worker Tesseract (dan jalan DOM gambar + hashing
           canvas) tidak boleh berebut CPU/jaringan dengan burst
           fetch + apply terjemahan teks, yang harus terlihat dulu.
           Toggle OFF dalam jeda itu membatalkan kickoff (lihat
           "restore" di bawah). OCR manual ("collect-ocr") tetap
           langsung tanpa tunda. */
        try{
          if(__trOcrKickTimer) window.clearTimeout(__trOcrKickTimer);
          __trOcrKickTimer = window.setTimeout(function(){
            __trOcrKickTimer = 0;
            try{ __trOcrKickoff(e.data.requestId); }catch(err){}
          }, 1200);
        }catch(err){}
      } else if(action === "collect-ocr"){
        /* Tombol "Terjemah gambar (OCR)": OCR saja, tanpa collect teks.
           manual=true: latch __trOcrFailed di-reset supaya tombol bisa
           mencoba lagi sesudah worker sempat gagal dimuat. */
        if(typeof e.data.requestId === "number") __trLastRequestId = e.data.requestId;
        try{ __trOcrKickoff(e.data.requestId, true); }catch(err){}
      } else if(action === "clear-ocr"){
        /* Hapus overlay OCR SAJA (toggle OCR OFF) — teks halaman tidak
           disentuh. Teruskan ke iframe bersarang seperti apply-ocr. */
        try{ __trOcrClearOverlays(); }catch(err){}
        try{
          var frs3 = document.querySelectorAll ? document.querySelectorAll("iframe") : [];
          for(var fi3 = 0; fi3 < frs3.length; fi3++){
            try{ frs3[fi3].contentWindow.postMessage(e.data, window.location.origin); }catch(err3){}
          }
        }catch(err){}
      } else if(action === "apply"){
        __trApply(e.data.items);
      } else if(action === "apply-ocr"){
        /* Terjemahan per baris OCR -> overlay. Bila id gambar bukan
           milik dokumen ini, teruskan ke bawah (shim pemilik gambar). */
        try{
          if(e.data.imageId && __trOcrById[e.data.imageId]){
            __trOcrApply(e.data.imageId, e.data.lines);
          } else {
            var frs = document.querySelectorAll ? document.querySelectorAll("iframe") : [];
            for(var fi2 = 0; fi2 < frs.length; fi2++){
              try{ frs[fi2].contentWindow.postMessage(e.data, window.location.origin); }catch(err2){}
            }
          }
        }catch(err){}
      } else if(action === "restore"){
        /* PERF-SATSET: batalkan kickoff OCR yang masih tertunda —
           toggle OFF cepat tidak boleh menyalakan worker sesudah
           teks dikembalikan. */
        try{ if(__trOcrKickTimer){ window.clearTimeout(__trOcrKickTimer); __trOcrKickTimer = 0; } }catch(err){}
        __trRestore();
      }
    }catch(e){}
  }
  /* Forwarder iframe bersarang (P1): shim di dokumen ini adalah
     "parent" bagi <iframe> di dalamnya. Bila sebuah pesan
     pijar-selection / pijar-translate-collect / pijar-translate-state
     / pijar-shortcut datang dari contentWindow salah satu <iframe>
     dokumen ini, teruskan ke window.parent (origin check yang sama)
     supaya pesan dari iframe terdalam sampai ke aplikasi. Pesan dari
     parent sendiri (e.source === window.parent) TIDAK diteruskan.
     R2-ITEM3 (3a): "pijar-shortcut" HARUS ikut diteruskan — tanpa ini
     Ctrl+Alt+<huruf> dari iframe BERSARANG mati di shim perantara
     (bridge mengirim ke window.parent = dokumen iframe atas, bukan
     ke aplikasi). */
  function __trForward(e){
    try{
      if(!e || e.origin !== window.location.origin) return;
      if(!e.data || typeof e.data.type !== "string") return;
      var t = e.data.type;
      if(t !== "pijar-selection" && t !== "pijar-translate-collect" && t !== "pijar-translate-state" && t !== "pijar-translate-images" && t !== "pijar-translate-ocr" && t !== "pijar-translate-ocr-error" && t !== "pijar-translate-ocr-done" && t !== "pijar-shortcut") return;
      var frames = document.querySelectorAll ? document.querySelectorAll("iframe") : [];
      for(var i = 0; i < frames.length; i++){
        try{
          if(frames[i].contentWindow && frames[i].contentWindow === e.source){
            window.parent.postMessage(e.data, window.location.origin);
            return;
          }
        }catch(err){}
      }
    }catch(e){}
  }
  try{
    if(typeof __addInternal === "function"){
      __addInternal(window, "message", __trOnMessage);
      __addInternal(window, "message", __trForward);
    }
  }catch(e){}
  try{
    if(window.MutationObserver){
      var __trObs = new MutationObserver(function(records){
        try{ __trObsSchedule(); }catch(e){}
      });
      __trObs.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    }
  }catch(e){}
}catch(e){}
/* Initial sync once loaded. */
try{
  if(document.readyState === "complete") notify();
  else window.addEventListener("load", notify);
}catch(e){}
})();`;
