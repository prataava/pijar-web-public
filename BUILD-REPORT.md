# BUILD REPORT — pijar-web-public

**Date:** 1 Dec 2026 (WIB). **Builder:** subagent (no live browser, no real-account login).
**Repo:** `~/workspace/pijar-web-public/` — Next.js 15.5.29 (App Router, TypeScript, React 19),
plain CSS, dependency-light (`next`, `react`, `react-dom`, `undici` + TS dev deps only).
`package.json` + `package-lock.json` are both present.

## What was built

Chrome-like dark browser UI (`app/page.tsx`) with home / editable address pill /
reload / tab-count badge + tab switcher / three-dot menu, tabs kept mounted (hidden)
so sessions survive tab switches, desktop mode (1280 px) ON by default with a
mobile-width (390 px) toggle and `DESKTOP` badge. First tab loads the login page via
`/pijar/portal/smaspergcikinijakarta/login`. Menu footer carries the honest line:
"Login diteruskan lewat server aplikasi ini agar bisa dibuka di dalam halaman".

| Route | Upstream |
|---|---|
| `/pijar/portal/[[...path]]` | `https://siswa.pijarsekolah.id/[...path]` (SPA shell, JS, CSS, fonts, chunks, favicon) |
| `/pijar/auth\|api\|student\|common/[[...path]]` | `auth-api` / `api` / `student-api` / `common-api` `.pijarsekolah.id` |
| `/pijar-api/[service]/[[...path]]` | `https://<service>.pijarsekolah.id/[...path]` — generic relay for **all** other API hosts (teacher, task, course, content, notice, virtual-class, payment, helpguide, ukp, usba, chat, activation, exam/CBT SPA, …) plus the bare `pijarsekolah.id` marketing domain. `<service>` must be a single DNS label, so this can never proxy arbitrary hosts. |
| `middleware.ts` | Rewrites virtual Pijar paths (`/smaspergcikinijakarta/login`, `/beranda`, `/main.1.23.3.js`, …) back to `/pijar/portal/…` server-side, so iframe reloads and root-relative assets keep working. App routes (`/`, `/pijar/*`, `/pijar-api/*`, `/_next/*`) are never rewritten. |

Shared proxy (`lib/proxy.ts`): forwards method / query / headers (minus hop-by-hop)
and body; streams binary bodies; strips `X-Frame-Options` + `Content-Security-Policy`
+ upstream CORS response headers (the relay is same-origin, so the browser never
evaluates CORS for it); rewrites `Set-Cookie` (drops `Domain`, keeps `Secure`, forces
`SameSite=Lax` when absent, multiple cookies handled); rewrites `Location` on
redirects; rewrites absolute `https://*.pijarsekolah.id` URLs inside textual
responses (JS/JSON/HTML/text) to the matching relay — **`.map` files are served
byte-untouched**; injects the bridge shim as the first `<script>` in `<head>` of HTML.

Bridge shim (`lib/bridge-shim.ts`, injected into every proxied HTML page):
rewrites `fetch`/`XMLHttpRequest` to the relays (all 16 bundle hosts + generic
fallback); rewrites the login `school` field from the proxy origin back to
`https://siswa.pijarsekolah.id/smaspergcikinijakarta` in JSON request bodies
(and the activation `?url=` param to the canonical login URL); strips `domain=`
from cookies the SPA sets via `document.cookie` (so `ps_rf`/`ps_exprf` land as
first-party cookies on the proxy origin); `history.replaceState` to the virtual
Pijar path before the SPA bundle runs; forwards History API navigations to the
parent via `postMessage` (address-pill sync); keeps absolute Pijar link clicks
inside the iframe. `Authorization` headers (Basic + Bearer) pass through untouched.

## Research adjustments applied (PIJAR-RESEARCH.md)

1. **All 16 API hosts covered** via the generic `/pijar-api/<service>` route
   (verified in the bundle: `AUTH, STUDENT, DASHBOARD=teacher-api, TASK, COURSE,
   CONTENT, NOTICE, JADWALPELAJARAN/KELASVIRTUAL=virtual-class-api, PAYMENT,
   HELP_GUIDE, EXAM/UKP_NEW=ukp-api, USBA, CHAT, NEW_EXAM_WEB=exam,
   NEW_EXAM_API/BASE_API/KITCHEN=api, ACTIVATION, NOTIFICATION=common-api`),
   plus the generic fallback for unlisted hosts (`maintenance`, `dtp-akm`, …).
2. **Login endpoint confirmed in the bundle** (chunk 1916, module 51916):
   `POST https://auth-api.pijarsekolah.id/student/login`, Basic auth, body
   `{username, password, remember, school}` with
   `school = (APP_ORIGIN_URL || window.location.origin) + Y3()` — the shim
   rewrites a proxy-origin `school` to the canonical value at request time.
   (Caught during verification: the served chunk 1916 still contains the
   untouched expression `school:(ye.env.APP_ORIGIN_URL||window.location.origin)+(0,_.Y3)()`,
   6 occurrences — text rewriting correctly does NOT touch it; the runtime
   shim handles it.)
3. **JS-set cookies confirmed in the bundle**: `{path:"/",domain:".pijarsekolah.id"}`
   (except `http://localhost:4000`) for `ps_rf`/`ps_exprf` — the shim's
   `document.cookie` wrapper strips the `domain` attribute. Access token in
   `localStorage` (`pijar_web_access_token`) is left alone.
4. **JS text rewrite verified live** (see below); **no integrity hashes found**
   (the only `integrity` hit in the bundle is a React DOM attribute allowlist,
   not SRI) — rewriting is safe. `.map` files are excluded from rewriting.
5. **CORS re-verified through the relay:** `OPTIONS /pijar/auth/student/login`
   with `Origin: https://example.com` → **204**, and after the CORS-header strip
   the relayed response carries **no CORS headers at all** — the browser sees a
   same-origin call and never enforces CORS. (Upstream itself only allows origin
   `siswa.pijarsekolah.id` on 12/14 hosts, per the research — the relay is what
   makes this work.)
6. Known limits recorded below (§ "NOT verified").

## Build evidence

- `npm install` — clean (`added 29 packages`, then `undici` added for the
  egress-proxy fix below). `npm run build` — **zero errors** (final run:
  `✓ Compiled successfully`, `✓ Generating static pages (4/4)`; routes listed:
  `/`, `/pijar-api/[service]/[[...path]]`, `/pijar/{portal,auth,api,student,common}/[[...path]]`,
  middleware 34 kB). TypeScript strict, no lint errors.
- **Sandbox-only fix worth knowing:** this VM reaches the internet through an
  egress HTTP proxy (`*_PROXY` env). Plain Node `fetch` honours it
  (`NODE_USE_ENV_PROXY=1`), but the `fetch` patched by Next.js in route handlers
  does **not** — the first proxied requests hung indefinitely. `lib/proxy.ts`
  now routes upstream calls through undici's `ProxyAgent` explicitly **only when
  a `*_PROXY` variable is set** (and the host is not in `NO_PROXY`); on Vercel
  (no proxy env) it is a plain direct `fetch`, behaviour unchanged. A 60 s
  upstream timeout was added so a hung upstream fails fast (502 JSON) instead
  of hanging. Diagnostic note: proxied requests in this sandbox take ~1–7 s
  (egress-proxy latency; direct `curl` to upstream is ~1.5 s; raw undici +
  `ProxyAgent` outside Next.js is 0.3–2.3 s). This latency is a sandbox artifact
  only — it does not apply on Vercel.

## Curl evidence (production server, `npm start`, port 3000)

All against `http://localhost:3000` on 1 Dec 2026. Times include the sandbox
egress-proxy latency above.

| # | Check | Result |
|---|---|---|
| a | `GET /` | **200**, 7,321 B — browser UI renders |
| b | `GET /pijar/portal/smaspergcikinijakarta/login` | **200**, 8,725 B (585 B shell + ~8.1 kB shim). **No `X-Frame-Options`, no `Content-Security-Policy`.** Shim is the first script in `<head>` (`<head><script>`). Markers present: `pijar-nav` ×1, `SCHOOL_CANONICAL` ×3 |
| d | `GET /smaspergcikinijakarta/login` (virtual path, middleware) | **200**, 8,725 B, shim present ×1 |
| c1 | `GET /pijar/auth` | **200** `{"success":true,"data":null,"message":"This service is running properly","code":200}` |
| c2 | `GET /pijar/student` | **200**, same envelope |
| c3 | `GET /pijar-api/teacher-api`, `/pijar-api/content-api` | **200** each (content-api envelope has `"data":"Index"`) |
| c4 | `GET /pijar-api/exam` (CBT SPA) | **200**, 8,907 B, shim present ×1 |
| c5 | `OPTIONS /pijar/auth/student/login` (`Origin: https://example.com`, preflight headers) | **204**, no CORS headers after strip |
| c6 | `POST /pijar/auth/student/refresh-token` `{}` (no credentials) | **401** `{"success":false,"message":"Unauthenticated.","code":401}` — the real upstream response, proving POST + body forwarding (one transient sandbox-egress `502` occurred on the first attempt and cleared on retry; see log line `[pijar-proxy] upstream fetch failed … TypeError: fetch failed`) |
| e | `GET /pijar/portal/main.1.23.3.js` | **200**, 998,839 B (orig 999,266 B). Remaining absolute `https://*.pijarsekolah.id` hosts: **0**. Relay paths present: `/pijar/auth`, `/pijar-api/teacher-api`, `/pijar/student`. Chunk `1916.1.23.3.js`: **200**, 77,475 B, 0 absolute hosts left, school expression intact |
| f | `GET /pijar/portal/main.1.23.3.js.map` | **200**, **585 B, byte-untouched** (no shim markers; upstream returns the SPA shell for `.map`) |
| g | `GET /pijar-api/evil.com/x` | **400** `{"success":false,"message":"Service tidak diizinkan."}` — open-proxy guard works |
| h | `GET /pijar-api/pijarsekolah.id` (bare marketing domain) | **200**, 96,538 B |
| — | Trailing-slash URLs (`/pijar/auth/`, `/pijar-api/exam/`) | **308** redirect to the slash-less URL — standard Next.js `[[...path]]` behaviour; `fetch`/browsers follow it automatically, so relay calls with a trailing slash still resolve |

## NOT verified (explicit)

- **No real-account login was attempted** — no username/Nomor Peserta/password was
  used, asked for, or stored. Whether `auth-api` accepts
  `school: "https://siswa.pijarsekolah.id/smaspergcikinijakarta"` sent from this
  proxy, and the exact `/student/login` response shape / `Set-Cookie` behaviour,
  are **unverified — the user tests login with their own account**.
- The shim's runtime `school` rewrite, `document.cookie` domain strip, and
  History-API/`postMessage` sync are **code-verified only** (present in the served
  shell/bundle, logic reviewed against the bundle) — they need a live browser +
  real login to observe end-to-end.
- Google SSO login will likely fail (OAuth client allow-lists the real Pijar
  origin). FCM push will not work (service worker cannot register its required
  scope under a sub-path). The SPA's `window.location.origin` allow-list checks
  (`stage-siswa` / `ack-siswa` / `siswa` only) are untested under the proxy origin.
- Post-login navigation (`/beranda`, silent refresh via `ps_rf`), the exam/CBT
  SPA flow, and the `admin/v1/beranda/*` host (unresolved in the research) are
  untested without a live browser + real account.
- `Secure` cookies: kept as upstream sends them, per spec — on plain
  `http://localhost` the browser may refuse them, so local login testing is less
  representative than the deployed (https) site.

## Run / deploy

```bash
npm install && npm run build && npm start   # http://localhost:3000
```

Vercel: import the repo, Next.js preset, no env vars needed. Do **not** deploy or
push from this build task — the coordinator handles that. No secrets exist in
this repo (no credentials, tokens, or keys anywhere in code, config, or docs).
