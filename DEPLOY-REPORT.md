# DEPLOY REPORT — pijar-web-public

**Date:** 1 Dec 2026 (WIB). **Coordinator:** subagent.
**Goal:** public Vercel website (team prataava) that opens and lets the user log in to
Pijar Sekolah INSIDE the page.

## Status: APP BUILT + VERIFIED LOCALLY — DEPLOY BLOCKED (two permission walls)

No public Vercel URL exists yet. Nothing was deployed, nothing was pushed to GitHub.
No credentials were used, asked for, or stored anywhere.

## What was built

Next.js 15.5.29 (App Router, TypeScript, React 19) in `~/workspace/pijar-web-public/`:
Chrome-like dark browser UI (home / editable address pill / reload / tab-count badge +
tab switcher / three-dot menu, tabs kept mounted, desktop mode 1280 px ON by default),
plus a same-origin reverse proxy for the Pijar portal and all 16 Pijar API hosts
(`/pijar/portal/*`, `/pijar/auth|api|student|common/*`, generic `/pijar-api/[service]/*`),
with X-Frame-Options/CSP stripping, cookie-domain rewriting, a bridge shim that
rewrites fetch/XHR + the login `school` field + `document.cookie` domain, and an
open-proxy guard (non-Pijar host → 400).

Full details: [README.md](sandbox://workspace/pijar-web-public/README.md),
[BUILD-REPORT.md](sandbox://workspace/pijar-web-public/BUILD-REPORT.md),
[PIJAR-RESEARCH.md](sandbox://workspace/pijar-web-public/PIJAR-RESEARCH.md).

## Verification done by the coordinator (independent re-check, not the builder's word)

Clean staging copy (fresh `npm ci` + `npm run build` in a separate directory,
`~/workspace/.pijar-staging`, since removed) — **build passes, zero errors**; routes:
`/`, `/pijar-api/[service]/[[...path]]`, `/pijar/{portal,auth,api,student,common}/[[...path]]`,
middleware 34.2 kB. (First attempt in /tmp failed with ENOSPC: /tmp is a 512 MB tmpfs
and node_modules alone is ~519 MB — staging was moved to the workspace disk.)

Live smoke test against the staging production server (`npm start`, port 3100),
all re-verified by the coordinator on 1 Dec 2026:
- `GET /` → **200**, 7,321 B.
- `GET /pijar/portal/smaspergcikinijakarta/login` → **200**, 8,725 B, **no
  `X-Frame-Options`, no `Content-Security-Policy`**, shim first in `<head>`
  (`pijar-nav` marker ×1, `SCHOOL_CANONICAL` present).
- `GET /pijar/auth` → **200** `{"success":true,...,"message":"This service is running properly"}`.
- `POST /pijar/auth/student/refresh-token {}` (no credentials) → **401**
  `{"success":false,"message":"Unauthenticated."}` — real upstream response.
- `GET /pijar-api/evil.com/x` → **400** — open-proxy guard works.
- `GET /pijar/portal/main.1.23.3.js` → **200**, 998,839 B, **0 absolute
  `*.pijarsekolah.id` hosts remaining**.

Secret scan of `app/`, `lib/`, `middleware.ts`, configs: clean (no passwords, keys,
tokens, or Nomor Peserta anywhere).

## Blocker 1 — GitHub repo cannot be created from here

- `github call-tool create_repository {name: pijar-web-public, private: false}`
  → `403 Resource not accessible by integration` (POST https://api.github.com/user/repos).
  The approval card was approved by the user; the API itself refused.
- `gh` CLI is installed but **not logged in** (`gh auth status`: not logged into any host).
- `search_repositories` confirms `prataava/pijar-web-public` does not exist yet.
- GitHub identity confirmed: `prataava` (id 340588223).

## Blocker 2 — Vercel MCP cannot write to team prataava

- `vercel status`: connected. `list_projects` → 403.
- `vercel call-tool create_project {teamId: team_vIeiMHbcOuWT2HCMF9s9YK5P,
  requestBody: {name: pijar-web-public, framework: nextjs}}` → **403 forbidden**:
  `Not authorized: Trying to access resource under scope "prataava". You must
  re-authenticate to this scope or use a token with access to this scope.`
- The error's own remediation (`authorize_team_access` / `authorize_team_sso`)
  **does not exist** in this MCP server: all 176 tools listed, none matches
  (`get_access_to_vercel_url` is only for share links of protected deployments).
- No `create_deployment` was attempted (no project exists to deploy to, and the
  same scope error would apply). No personal-scope deploy was attempted — the task
  specifies team prataava.

## What remains (for the parent agent — needs the browser route)

1. **Create the repo** `prataava/pijar-web-public` (public) on github.com via the
   browser (user is logged in there) — or via any other working GitHub auth.
2. **Push the code** with the `github` `push-files` tool in the batches in
   [PUSH-MANIFEST.md](sandbox://workspace/pijar-web-public/PUSH-MANIFEST.md)
   (3 batches; `package.json` + `package-lock.json` together in batch 1), then
   confirm via `list_commits` that all files landed.
3. **Vercel dashboard** (vercel.com, team prataava): Add New → Project → Import
   `prataava/pijar-web-public`, Next.js preset, no env vars, Deploy.
4. **Verify live** at the deployment URL: `/` → 200; login shell loads through
   `/pijar/portal/smaspergcikinijakarta/login` with no X-Frame-Options; the login
   form renders inside the frame; a relayed API call returns upstream JSON.
   Then compare the deployed commit with the pushed commit before calling it live.
5. **Real-account login stays untested** until the user tries it in the live site:
   whether auth-api accepts the shim-rewritten `school` value, silent refresh via
   `ps_rf`, post-login navigation (`/beranda`), Google SSO (likely fails), and FCM
   (won't work) are all still open — see BUILD-REPORT.md § "NOT verified".

## Files in this project

- `app/page.tsx`, `app/globals.css`, `app/layout.tsx` — Chrome-like UI
- `app/pijar/{portal,auth,api,student,common}/[[...path]]/route.ts` — fixed relays
- `app/pijar-api/[service]/[[...path]]/route.ts` — generic relay (all API hosts)
- `lib/proxy.ts`, `lib/bridge-shim.ts`, `middleware.ts` — proxy + shim + rewrites
- `package.json`, `package-lock.json`, `tsconfig.json`, `next.config.ts`, `.gitignore`
- `README.md`, `BUILD-REPORT.md`, `PIJAR-RESEARCH.md`, `PUSH-MANIFEST.md`, this file
- `research/` — downloaded Pijar bundles as evidence (1.4 MB total, not needed at runtime)
