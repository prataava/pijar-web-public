# Pijar Web — Browser

Chrome-like dark browser UI (Next.js App Router + TypeScript) that opens the
**Pijar Sekolah student login** — SMA Spergi Cikini Jakarta,
`https://siswa.pijarsekolah.id/smaspergcikinijakarta/login` — **inside the page**,
through a same-origin reverse proxy. No credentials are asked for, used, or
stored anywhere in this app: the user logs in with their own account in the
embedded page, exactly as they would on the real portal.

> Login diteruskan lewat server aplikasi ini agar bisa dibuka di dalam halaman.

## Why a proxy is needed

- `siswa.pijarsekolah.id` sends `X-Frame-Options: SAMEORIGIN`, so the login
  page cannot be iframed directly.
- The login page is a small SPA shell that calls absolute API hosts
  (`auth-api`, `student-api`, `teacher-api`, `task-api`, `course-api`,
  `content-api`, `notice-api`, `virtual-class-api`, `payment-api`,
  `helpguide-api`, `ukp-api`, `usba-api`, `chat-api`, `activation-api`,
  `common-api`, `api`, `exam` — all `*.pijarsekolah.id`). 12 of the 14 API
  hosts only allow CORS from origin `siswa.pijarsekolah.id`, so the browser
  must never call them directly.
- The SPA reads the school tenant from the first path segment
  (`/<tenant>/login`) and builds the login `school` field from
  `window.location.origin`, and its JS sets refresh-token cookies with
  `domain=.pijarsekolah.id`. All three need handling under a proxy origin —
  see "How it works" and `PIJAR-RESEARCH.md`.

## How it works

| Piece | What it does |
|---|---|
| `app/pijar/portal/[[...path]]/route.ts` | `→ https://siswa.pijarsekolah.id/[...path]` — SPA shell + JS/CSS/fonts/chunks. Strips `X-Frame-Options` and `Content-Security-Policy`; injects the bridge shim as the first `<script>` in `<head>`; rewrites absolute `https://*.pijarsekolah.id` URLs inside JS/HTML/JSON to the matching relay (`.map` files are served untouched). |
| `app/pijar/auth|api|student|common/[[...path]]/route.ts` | Fixed relays for the four main API hosts. |
| `app/pijar-api/[service]/[[...path]]/route.ts` | Generic relay: `/pijar-api/<service>/… → https://<service>.pijarsekolah.id/…` for every other API host (teacher, task, course, content, notice, virtual-class, payment, helpguide, ukp, usba, chat, activation, exam/CBT SPA, …). `<service>` must be a single DNS label, so this can never proxy arbitrary hosts. |
| `lib/proxy.ts` | Shared proxy: forwards method, query, headers (minus hop-by-hop ones) and body; streams binary bodies; rewrites `Set-Cookie` (drops `Domain`, keeps `Secure`, forces `SameSite=Lax` when absent); rewrites `Location` on redirects; sends `Origin`/`Referer` as the upstream origin; forces `Accept-Encoding: identity` so textual bodies can be rewritten safely. |
| `lib/bridge-shim.ts` | JS injected into every proxied HTML page. Rewrites `fetch`/`XMLHttpRequest` to the relays; rewrites the login `school` field (and the activation `?url=` param) from the proxy origin back to `https://siswa.pijarsekolah.id/smaspergcikinijakarta`; strips `domain=` from cookies the SPA sets via `document.cookie` (so `ps_rf`/`ps_exprf` land as first-party cookies); `history.replaceState` to the virtual Pijar path before the SPA bundle runs; forwards History API navigations to the parent via `postMessage`. |
| `middleware.ts` | Rewrites virtual Pijar paths (`/smaspergcikinijakarta/login`, `/beranda`, `/main.1.23.3.js`, …) back to `/pijar/portal/…` server-side, so iframe reloads and root-relative assets keep working. App routes (`/`, `/pijar/*`, `/pijar-api/*`, `/_next/*`) are never rewritten. |
| `app/page.tsx` | The browser UI: home / address pill / reload / tab-count badge + tab switcher / three-dot menu, tabs kept mounted (hidden) so sessions survive tab switches, desktop mode (1280 px) on by default with a mobile-width toggle, `DESKTOP` badge, copy-address / open-in-browser actions. |

## Run locally

```bash
npm install
npm run dev     # http://localhost:3000
```

Production build + start:

```bash
npm run build
npm start       # http://localhost:3000
```

## Deploy to Vercel

1. Push this folder to a GitHub repo (the coordinator handles that).
2. In Vercel: **Add New → Project → Import** the repo. Framework preset:
   Next.js. No environment variables are needed.
3. Deploy. The proxy routes run as Node.js serverless functions; the page
   itself is static.

Notes:

- The app must be served over **https** in production (Vercel does this by
  default). Upstream session cookies are `Secure`; on plain `http://localhost`
  the browser may refuse them, so local login testing is less representative
  than the deployed site.
- No secrets, credentials, or API keys are used by this app.

## Honest limits (what is NOT verified)

- **No real-account login was attempted by the builder.** Whether
  `auth-api` accepts `school: "https://siswa.pijarsekolah.id/smaspergcikinijakarta"`
  sent from this proxy, and the exact login response shape, are unverified —
  the user tests login with their own account.
- Google SSO login will likely fail (the OAuth client allow-lists the real
  Pijar origin).
- Push notifications / FCM will not work: the Firebase service worker cannot
  register with its required scope under a sub-path.
- The SPA checks `window.location.origin` against an allow-list of Pijar
  origins in a few places; behaviour under the proxy origin for those checks
  is untested.
- Full in-browser behaviour (post-login navigation, silent refresh via
  `ps_rf`, exam/CBT SPA) is untested without a live browser + real account.

See `BUILD-REPORT.md` for the exact verification evidence, and
`PIJAR-RESEARCH.md` for the upstream research this proxy is built on.
