# PUSH MANIFEST — pijar-web-public → github.com/prataava/pijar-web-public

**Prerequisite:** the repo must exist first (see DEPLOY-REPORT.md Blocker 1 —
`create_repository` via the GitHub MCP integration returns 403; create it on
github.com via the browser, public, empty — no README/init needed).
**Tool:** `/opt/hatch/bin/github push-files` (or the `push_files` MCP tool),
owner `prataava`, repo `pijar-web-public`, branch `main`.
**Source dir:** `~/workspace/pijar-web-public/`. **Do NOT push:** `node_modules/`,
`.next/` (both gitignored).
After each batch, run `list_commits` and confirm the batch landed before the next.

## Batch 1 — config (package.json + lockfile together)

- package.json
- package-lock.json
- tsconfig.json
- next.config.ts
- next-env.d.ts
- .gitignore
- middleware.ts

Commit message: `chore: Next.js 15 project config for pijar-web-public`

## Batch 2 — app code (routes, UI, proxy, shim)

- app/layout.tsx
- app/globals.css
- app/page.tsx
- lib/proxy.ts
- lib/bridge-shim.ts
- app/pijar/portal/[[...path]]/route.ts
- app/pijar/auth/[[...path]]/route.ts
- app/pijar/api/[[...path]]/route.ts
- app/pijar/student/[[...path]]/route.ts
- app/pijar/common/[[...path]]/route.ts
- app/pijar-api/[service]/[[...path]]/route.ts
- public/favicon.svg

Commit message: `feat: Chrome-like browser UI + same-origin Pijar reverse proxy`

## Batch 3 — docs + research evidence (1.4 MB total, smallest last)

- README.md
- BUILD-REPORT.md
- PIJAR-RESEARCH.md
- DEPLOY-REPORT.md
- PUSH-MANIFEST.md
- research/login.html
- research/main.css
- research/main.1.23.3.js
- research/chunk-1916.js
- research/chunk-4293.js
- research/chunk-4692.js
- research/chunk-4861.js
- research/chunk-9380.js
- research/chunk-9460.js
- research/chunk-9620.js

Commit message: `docs: README, build/research/deploy reports + Pijar bundle evidence`

## After all batches

- `list_commits` (owner prataava, repo pijar-web-public) — expect 3 commits,
  file list matches the manifest above (7 + 12 + 15 = 34 files total).
- Then import the repo in the Vercel dashboard (team prataava), Next.js preset,
  no env vars, and verify live per DEPLOY-REPORT.md.
