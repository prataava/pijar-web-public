# Pijar Sekolah — Student Portal SPA Research (for same-origin reverse proxy)

**Fetched:** 1 Dec 2026, ~05:17–05:24 UTC (12:17–12:24 WIB). All facts below were fetched with `curl`
and by grepping the downloaded JS bundles. No login was attempted, no credentials were used.
Public endpoints only. Source bundles kept in `research/` next to this file
(`main.1.23.3.js`, `login.html`, `main.css`, `chunk-*.js`).

**Target:** `https://siswa.pijarsekolah.id/smaspergcikinijakarta/login` (tenant: SMA Spergi Cikini Jakarta).

## 1. Login page — exact headers & shell

`GET https://siswa.pijarsekolah.id/smaspergcikinijakarta/login` → **200**, 585 bytes.

```
HTTP/1.1 200 OK
Date: Tue, 01 Dec 2026 05:17:21 GMT
Content-Type: text/html
Accept-Ranges: bytes
Cache-Control: no-cache, must-revalidate, max-age=0
Last-Modified: Mon, 30 Nov 2026 15:48:00 GMT
ETag: "6b0d9ab0-249"
X-Frame-Options: SAMEORIGIN
Content-Length: 585
```

- **No `Content-Security-Policy` header. No `Set-Cookie` on this response.**
- `/` and `/beranda` return the **identical** 585-byte shell (same ETag `6b0d9ab0-249`) —
  every route is the SPA shell; routing is client-side (React Router, `createBrowserHistory`).
- The `X-Frame-Options: SAMEORIGIN` header is also present on static assets
  (e.g. `/favicon.ico`).

Shell HTML (verbatim, 585 bytes):

```html
<!doctype html><html lang=id><head><meta http-equiv=X-UA-Compatible content="IE=edge"><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><meta name=theme-color content=#51c8ec><meta name=robots content="noindex, nofollow"><meta name=googlebot content=noindex><base href=/><title>Core Tribe Edu</title><link rel=icon href=/favicon.ico><script defer src=/firebase.js></script><script defer src=/main.1.23.3.js></script><link href=/main.css rel=stylesheet></head><body><div id=app></div><div id=portal-modal></div><div id=portal-file></div></body></html>
```

## 2. Assets (all served from `siswa.pijarsekolah.id` itself — no asset CDN)

| Asset | Size | Headers of note |
|---|---|---|
| `/main.1.23.3.js` | 999,266 B | `Content-Type: application/javascript`, `Access-Control-Allow-Origin: *`, `Last-Modified: Mon, 30 Nov 2026 15:48:00 GMT`, `ETag: "6b0d9ab0-f3f62"` |
| `/firebase.js` | 328 B | `Content-Type: application/javascript`, `Access-Control-Allow-Origin: *` |
| `/main.css` | 95,791 B | `Content-Type: text/css`, `Access-Control-Allow-Origin: *` |
| `/favicon.ico` | 115,657 B | `Content-Type: image/x-icon`, `X-Frame-Options: SAMEORIGIN` |
| `/firebase-messaging-sw.js` | 499 B | `Content-Type: application/javascript`, `Access-Control-Allow-Origin: *` |
| `/manifest.json` | — | **Does not exist** — returns the 585-byte SPA shell (200) |
| `/<id>.1.23.3.js` lazy chunks | 14–77 KB each | Webpack chunks, filename pattern `<name-or-id>.1.23.3.js` (e.g. `profil-siswa-send-otp.1.23.3.js`, `1916.1.23.3.js`). Login page = chunks `4861, 9460, 9380, 4692, 9620, 4293, 1916` → module `51916` |

- All shell asset URLs are **root-relative** (`/firebase.js`, `/main.1.23.3.js`, `/main.css`,
  `/favicon.ico`). Fonts inside `main.css` are also root-relative (`/ubuntu-latin-400.woff2`,
  `/m-plus-rounded-1c-latin-400-normal.woff2`, `/plus-jakarta-sans-latin-400-normal.woff2`, …).
- **Images/icons are NOT on siswa**: they are absolute URLs on Alibaba OSS —
  `https://edu-pijar-sekolah-images-public-prod.oss-ap-southeast-5.aliyuncs.com/pijar-web-assets/...`
  (login background, logos, menu icons, illustrations). Plain `<img>` loads, so no proxy
  needed for them and no CORS issue.
- `/firebase.js` contains the public Firebase web config: `projectId: "pijarsekolah---ga4"`,
  `authDomain: "pijarsekolah---ga4.firebaseapp.com"`, `storageBucket: "pijarsekolah---ga4.appspot.com"`,
  `messagingSenderId: "538415269079"`, `appId: "1:538415269079:web:050c5cd0028d7f2d6f1c92"`
  (the Firebase `apiKey` value is also in that public file; not reproduced here).
  The app registers `/firebase-messaging-sw.js` with scope
  `/firebase-cloud-messaging-push-scope` — a service worker served from a proxied
  sub-path will **not** register with that scope (see §7 caveats).
- Other absolute third-party URLs in the bundle: `https://www.pijarbelajar.id/`,
  `https://dtp-akm.pijarsekolah.id`, `https://osc-pijarsekolah.posi.id` (UKP Olimpiade),
  `https://api.whatsapp.com` / `https://web.whatsapp.com/send?phone=+6285156635817`
  (help/call-centre link), Google/Firebase endpoints, `https://docs.google.com/viewer`,
  `https://www.youtube.com/`. No other CDNs for code/fonts.

## 3. Pijar hosts — full map (from `main.1.23.3.js` API-base object)

All API base URLs are **hardcoded absolute `https://…` strings** in the bundle
(module `71037`). There is no relative `/api` base and no runtime env override
(except `APP_UKP_OLIMPIADE` and `APP_PB_URL`).

| Key in bundle | Base URL | Used for |
|---|---|---|
| `AUTH` | `https://auth-api.pijarsekolah.id` | login, logout, refresh-token, SSO, T&C, signin generate/verify URLs |
| `STUDENT` | `https://student-api.pijarsekolah.id` | student profile, attendance, change-password, email verify |
| `DASHBOARD` | `https://teacher-api.pijarsekolah.id` | beranda exam list (`/exam/v1/list`), exam types |
| `TASK` | `https://task-api.pijarsekolah.id` | tugas (`/teacherTask/list`) |
| `COURSE` | `https://course-api.pijarsekolah.id` | kursus/educourse |
| `CONTENT` | `https://content-api.pijarsekolah.id` | konten belajar, lab maya (`/content/v1/list`, `/educourse/v1/course`) |
| `NOTICE` | `https://notice-api.pijarsekolah.id` | pengumuman, release notes (`/api/v2/pengumuman`) |
| `JADWALPELAJARAN` / `KELASVIRTUAL` | `https://virtual-class-api.pijarsekolah.id` | jadwal pelajaran, kelas virtual |
| `PAYMENT` / `TRANSACTION` | `https://payment-api.pijarsekolah.id` | pembayaran, my-bill, payment history |
| `HELP_GUIDE` | `https://helpguide-api.pijarsekolah.id` | panduan DTP (`/api/daftar-panduan-dtp`) |
| `EXAM` / `UKP_NEW` | `https://ukp-api.pijarsekolah.id` | ujian/latihan (`/api/v2/latihan`, `/api/v2/summary-ujian`, `/api/v2/hasil-ujian`) |
| `USBA` | `https://usba-api.pijarsekolah.id` | USBA exam types / nilai |
| `UKP_OLIMPIADE` | `https://osc-pijarsekolah.posi.id` (env-overridable) | olimpiade |
| `CHAT` | `https://chat-api.pijarsekolah.id` | obrolan/chat |
| `NEW_EXAM_WEB` | `https://exam.pijarsekolah.id` | **separate CBT web app** (own SPA shell, 767 B, also `X-Frame-Options: SAMEORIGIN`, `Cache-Control: no-store, no-cache`) |
| `NEW_EXAM_API` / `BASE_API` / `KITCHEN` | `https://api.pijarsekolah.id` | jadwal ujian AKM (`/exam/v2/jadwal-ujian*`), CBT schedule, makan siang / kitchen |
| `ACTIVATION` | `https://activation-api.pijarsekolah.id` | tenant resolution (`/activation/v2/portal`), school search (`/activation/v2/find`) |
| `NOTIFICATION` | `https://common-api.pijarsekolah.id` | notifications (`/notification/v1/notifications`) |
| — | `https://siswa.pijarsekolah.id` | the SPA itself |
| — | `https://stage-siswa.pijarsekolah.id` | staging SPA (referenced as allowed origin only) |
| — | `https://ack-siswa.pijarsekolah.id` | referenced as allowed origin (postMessage allow-list); `GET /` returned **empty reply** (curl 52) — UNVERIFIED what it serves |
| — | `https://maintenance.pijarsekolah.id` | maintenance-page redirect target (`APP_FORCE_MAINTENANCE`) |
| — | `https://www.pijarsekolah.id`, `https://pijarsekolah.id` | marketing site links |
| — | `https://dtp-akm.pijarsekolah.id` | AKM/DTP link target |

All `*-api` hosts answer `GET /` with 200 `{"success":true,"data":null,"message":"This service is running properly","code":200}`.
`GET /` on the APIs sends **no `Set-Cookie`** and (without an `Origin` header) no `Access-Control-Allow-Origin`.

## 4. Login API — endpoint, method, payload (verified in JS)

Login page code lives in lazy chunk `1916.1.23.3.js`, module `51916`; the API wrapper
is in the main bundle (`POST` via an axios instance with `Content-Type: application/json`,
response interceptor unwraps `response.data`).

**Endpoint: `POST https://auth-api.pijarsekolah.id/student/login`**

- HTTP Basic auth on the request (axios `auth:` option → `Authorization: Basic base64(username:password)`)
  with **fixed client credentials embedded in the public bundle**: username `pijarsklh`
  (module `59071`, `Tl`), password a UUID-format string (`on`/`iy` — same value for both;
  value not reproduced here; the proxy does not need it because the SPA sends it itself).
- **JSON body** (built in the Login submit handler; `Q` = username field, `Z` = password field,
  `te` = "Ingat Saya" / remember-me checkbox):

```json
{
  "username": "<Nomor Peserta, e.g. 0085712185>",
  "password": "<password>",
  "remember": true,
  "school": "https://siswa.pijarsekolah.id/smaspergcikinijakarta"
}
```

  - `school` = `(APP_ORIGIN_URL || window.location.origin) + "/<first-path-segment>"`.
    On the real portal that is the full school login URL. On a proxy origin it would
    instead be the **proxy origin** — whether auth-api accepts that is UNVERIFIED (see §7).
  - Variant: when the page has **no tenant path segment** but the origin is a known
    Pijar origin, the body carries `{ "npsn": "<selected school NPSN>" }` instead of `school`
    (school picker flow). Not applicable to the `/smaspergcikinijakarta/login` URL.
  - If the build env flag `APP_RECAPTCHA_SKIP` is set, the body additionally carries
    `"token": <value of APP_RECAPTCHA_SKIP>`. There is **no captcha** in the bundle
    (`captcha` count = 0); reCAPTCHA is skipped/flag-gated in this build.
  - Form validation (redux-form `login`): `username` and `password` are both required.
  - `rememberMe`/`username` are also kept in plain `localStorage` for prefill.
- **On success** (`response.success == true`): the app calls a status check, then
  navigates to `/kebijakan-privasi` if `data.tnc == false`, else `window.location.replace("/beranda")`.
  On **403** it redirects to `/auth/peringatan-login` (single-device/peringatan flow).
  Error text mapping observed: `"username atau password salah !"` →
  `"Nomor Peserta atau Password yang Anda masukkan salah"`;
  `"school" is required` / `"URL Sekolah atau NPSN Wajib Diisi Salah Satu"` →
  `"Sekolah wajib di pilih"`.
- **Login response shape — INFERRED, not directly observed** (no login was performed):
  the refresh-token handler reads `response.data.token`, `response.data.refreshToken`,
  `response.data.expiredAt`, and the generic API envelope seen on `GET /` is
  `{success, data, message, code}`. The login thunk is expected to store the same three
  fields (see §5). Treat as INFERRED until a real login is observed.

Related auth endpoints (same host, same Basic auth unless noted):

| Endpoint | Method | Notes |
|---|---|---|
| `/student/login` | POST | above |
| `/student/signin-google` | POST | Google SSO (`loginSSO`); Google client ID `844593019166-v8sps4vpuq9f97v13qccgnngitbs3364.apps.googleusercontent.com` |
| `/student/status` | GET | session/status check |
| `/student/refresh-token` | POST | empty body `{}`; `Authorization: Bearer <ps_exprf cookie value>`; response `data.{token, refreshToken, expiredAt}` |
| `/student/logout` | (in `Bg.logout`) | — |
| `/student/logout-device` | — | `verifikasiLogout` |
| `/student/remove-device` | — | `requestEmailLogout` |
| `/auth/v2/student/signin/generate-url` | — | `generateSignInUrl` |
| `/auth/v2/student/signin/verify` | — | `verifySignInUrl` |
| `/auth/v2/student/tnc` | POST | `kebijakanPrivasi`, called with `Authorization: Bearer <access token>` |

Tenant resolution (before/during login): `GET https://activation-api.pijarsekolah.id/activation/v2/portal?url=<current URL>`
with the same Basic auth; school search: `GET https://activation-api.pijarsekolah.id/activation/v2/find`.

## 5. Token storage & cookies

**localStorage** (origin-scoped — works under a proxy origin as long as the origin is stable):

| Key | Content |
|---|---|
| `pijar_web_access_token` | access token, **AES-encrypted** (CryptoJS AES, key = build env `APP_ENC_A`); read via decrypt-on-access |
| `pijar_web_expire_time` | expiry epoch seconds × 1000 |
| `pijar_web_user_data` | JSON user object; includes `expiredAt` |
| `pijar_student_fcm` | FCM token |
| `pop_up_student` | JSON popup flags (`{ubahPassword, voting, …}`) |
| `pijar_web_student_login_url` | stored login URL |
| `pijar_student_konten_new`, `pijar_student_transaction_id`, `pijar_student_time_zone_snackbar`, `student_fixed_alert` | misc UI state |
| `rememberMe`, `username` | remember-me prefill (plain) |
| `swal-initiation` | SweetAlert flag |

No `sessionStorage` usage found. Logout clears all of the above plus the cookies below.

**Cookies** (set by JS via a js-cookie-style helper, `document.cookie`):

| Cookie | Value | Attributes set by JS |
|---|---|---|
| `ps_rf` | refresh token, **AES-encrypted** (key = build env `APP_ENC_R`) | `path=/; domain=.pijarsekolah.id; expires=+2 days` |
| `ps_exprf` | refresh-token expiry marker (used as `Bearer` for `/student/refresh-token`) | `path=/; domain=.pijarsekolah.id; expires=+2 days` |

- **No `Secure`, no `HttpOnly`, no `SameSite` attribute is set by the JS** (only `path`, `domain`, `expires`).
  `Domain=.pijarsekolah.id` is applied on every origin **except** `http://localhost:4000`
  (where no domain is set) — i.e. under a proxy origin the browser will **refuse** to set
  these cookies for `.pijarsekolah.id` (domain mismatch), breaking silent refresh unless
  the proxy rewrites the cookie domain or the bundle's domain logic is patched.
- **No `Set-Cookie` was observed on any fetched response** (login page, assets, API `GET /`) —
  cookies are client-set only. Whether `/student/login` returns `Set-Cookie` is UNVERIFIED
  (would require a real login, which was out of scope).
- Every API call carries `Authorization: Bearer <decrypted pijar_web_access_token>`
  (axios request interceptor), except calls that already set an `X-Pijar` header.
  The axios instance also exposes `Authorization` and `App-Update-Required` response headers.

## 6. CORS findings (all verified with `curl -X OPTIONS` + `Origin` header)

Method: preflight `OPTIONS` with `Access-Control-Request-Method: GET/POST` and
`Access-Control-Request-Headers: authorization` (or `content-type,authorization`),
`Origin: https://siswa.pijarsekolah.id` vs `Origin: https://example.com`.
**Note:** an early probe returned 503 for `api`/`common-api` on `/student/login` — that path
simply does not exist on those hosts (their LB returns 503 for unknown routes). All results
below use real paths from the bundle.

| Host (real path probed) | `Origin: siswa…` | `Origin: example.com` | Verdict |
|---|---|---|---|
| `auth-api.pijarsekolah.id` (`/student/login`) | 204, `ACAO: https://siswa.pijarsekolah.id`, `Allow-Headers: Authorization,Content-Type`, `Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS`, `Expose-Headers: Authorization, App-Update-Required`, `Max-Age: 86400` | 204, **no `ACAO`** (same allow-headers/methods) | **Restricted to siswa origin** |
| `student-api.pijarsekolah.id` (`/student/login`) | 204, `ACAO: https://siswa.pijarsekolah.id` | 204, no `ACAO` | Restricted |
| `common-api.pijarsekolah.id` (`/notification/v1/notifications`) | 204, `ACAO: https://siswa.pijarsekolah.id` | 204, no `ACAO` | Restricted |
| `task-api.pijarsekolah.id` (`/teacherTask/list`) | 204, `ACAO: https://siswa.pijarsekolah.id` | 204, no `ACAO` | Restricted |
| `content-api.pijarsekolah.id` (`/content/v1/list`) | 204, `ACAO: https://siswa.pijarsekolah.id` | 204, no `ACAO` | Restricted |
| `notice-api.pijarsekolah.id` (`/api/v2/pengumuman`) | 204, `ACAO: https://siswa.pijarsekolah.id` | 204, no `ACAO` | Restricted |
| `course-api.pijarsekolah.id` (`/educourse/v1/course`) | 204, `ACAO: https://siswa.pijarsekolah.id` | 204, no `ACAO` | Restricted |
| `virtual-class-api.pijarsekolah.id` (`/api/v1/schedule`) | 204, `ACAO: https://siswa.pijarsekolah.id` | 204, no `ACAO` | Restricted |
| `payment-api.pijarsekolah.id` (`/payment/v2/list`) | 204, `ACAO: https://siswa.pijarsekolah.id` | 204, no `ACAO` | Restricted |
| `chat-api.pijarsekolah.id` (`/api/v1/chat`) | 204, `ACAO: https://siswa.pijarsekolah.id` | 204, no `ACAO` | Restricted |
| `activation-api.pijarsekolah.id` (`/activation/v2/portal`) | 204, `ACAO: https://siswa.pijarsekolah.id` | 204, no `ACAO` | Restricted |
| `teacher-api.pijarsekolah.id` (`/exam/v1/list`) | 204, `ACAO: https://siswa.pijarsekolah.id` | 204, no `ACAO` | Restricted |
| `api.pijarsekolah.id` (`/exam/v2/jadwal-ujian`) | 204, `ACAO: https://siswa.pijarsekolah.id`, `Allow-Credentials: true` | 204, **`ACAO: https://example.com`**, `Allow-Credentials: true` | **Permissive — echoes any origin** (also on real `GET`: 401 with `ACAO: https://example.com`) |
| `ukp-api.pijarsekolah.id` (`/api/v2/latihan`; also `GET /`) | 204, `ACAO: *` | 204, `ACAO: *` | **Permissive — `*`** |

- `helpguide-api.pijarsekolah.id` and `usba-api.pijarsekolah.id` CORS: **UNVERIFIED**
  (not probed; both answer `GET /` 200).
- Practical consequence: from any non-`siswa.pijarsekolah.id` origin, browser calls to
  12 of the 14 API hosts fail CORS. Only `api.pijarsekolah.id` and `ukp-api.pijarsekolah.id`
  accept foreign origins.

## 7. SPA routes after login (57 routes, client-side)

Root `/` redirects to `/beranda` when logged in, else `/login`. Post-login landing:
`/beranda` (also `/beranda/pakta-integritas`, `/beranda/pakta-integritas/:scheduleId`).
Full route list from the bundle: `/login`, `/auth/lupa-password`, `/auth/forgot-pass`,
`/auth/reset-password`, `/auth/peringatan-login`, `/auth/request-logout` (+`/sent`, `/expired`,
`/failed`, `/verifikasi`), `/beranda`, `/jadwal`, `/jadwal/jadwal-pelajaran`,
`/jadwal/jadwal-cbt/:id`, `/jadwal/riwayat-ujian/detail/:id`, `/absensi`, `/kelas-virtual`,
`/latihan-soal`, `/nilai`, `/nilai/nilai-tugas`, `/notifikasi`, `/notifikasi/transaksi`,
`/notifikasi/umum`, `/obrolan`, `/obrolan/daftar-kontak`, `/obrolan/daftar-obrolan`,
`/pengumuman`, `/pengumuman/:pengumumanId`, `/profil-siswa` (+`/edit`, `/send-otp`),
`/rumah-belajar` (+`/katalog/buku-digital`, `/katalog/lab-digital`, `/katalog/video`,
`/kelas-industri…`, `/kursus`), `/semua-menu`, `/transaksi`, `/makan-siang` (+`/menu`, `/riwayat`),
`/ubah-password`, `/verifikasi` (+`/change-email`, `/send-email`, `/send-otp`, `/send-phone`),
`/kebijakan-privasi`, `/order`, `/app/:type/schedules/:id` (+`/auto-login`), `/keluar`,
`/maintenance-page`.

Post-login data calls (beranda) hit: `ukp-api /api/v2/summary-ujian`,
`teacher-api /exam/v1/list`, `api.pijarsekolah.id /exam/v2/jadwal-ujian-dashboard`,
`ukp-api /api/v2/hasil-ujian`, `student-api /student/v2/attendance/student/:id`,
`task-api /teacherTask/list`, `content-api /content/v1/list?type=lab-maya`,
`ukp-api /api/v2/latihan`, plus admin/beranda endpoints on an `r` base
(`<unknown host>/admin/v1/beranda/...` — the `r` variable in that endpoint map was not
resolved; treat as UNVERIFIED which host serves `/admin/v1/beranda/*`).

Other behaviours relevant to a proxy:
- `window.postMessage` listener accepts `NEW_MSG` only from origins matching
  `http://localhost:4000` or `^https://.+\.pijarsekolah\.id$` (chat bridge).
- Google SSO (`/student/signin-google`) uses a Google OAuth client whose authorised
  redirect origins are presumably `siswa.pijarsekolah.id` — SSO from a proxy origin is
  UNVERIFIED / likely blocked by Google unless the proxy origin is registered.
- Exam links go to the **separate** `exam.pijarsekolah.id` SPA (own `X-Frame-Options: SAMEORIGIN`).

## 8. Recommended proxy route map (Next.js, same-origin iframe)

**Key design constraint found by this research:** proxying only the HTML is *not* enough.
API base URLs are hardcoded absolute `https://*-api.pijarsekolah.id` strings in the bundle,
so the SPA running under the proxy origin will still call those hosts directly and fail CORS
(§6). The proxy must also serve the APIs under the same origin **and** rewrite the absolute
API URLs inside the served JS (or equivalent request interception). Likewise the JS sets
cookies with `Domain=.pijarsekolah.id`, which a foreign origin cannot set.

Suggested mapping (proxy origin `https://<proxy>`; iframe src `https://<proxy>/pijar/smaspergcikinijakarta/login`):

| Proxy route | Upstream | Rewrite notes |
|---|---|---|
| `/pijar/*` → `https://siswa.pijarsekolah.id/*` | SPA shell, JS, CSS, fonts, chunks, favicon | Strip `X-Frame-Options` (or set `ALLOW-FROM`/omit); preserve `ETag`/`Last-Modified`; pass through `Cache-Control: no-cache`. Must serve from a path prefix the SPA tolerates: the app reads the tenant from the **first path segment** (`/<tenant>/login`), so keep the tenant as the first segment after the proxy prefix or rewrite the path so the browser-visible first segment is the tenant. |
| `/pijar-api/auth/*` → `https://auth-api.pijarsekolah.id/*` | login/logout/refresh/SSO | Rewrite `https://auth-api.pijarsekolah.id` → proxy origin **inside the JS bundle text** (and in chunk files). Forward `Authorization` (Basic + Bearer) untouched. |
| `/pijar-api/student/*` → `https://student-api.pijarsekolah.id/*` | profile/attendance | Same bundle rewrite. |
| `/pijar-api/teacher/*` → `https://teacher-api.pijarsekolah.id/*` | dashboard/exams | Same. |
| `/pijar-api/task/*`, `/pijar-api/course/*`, `/pijar-api/content/*`, `/pijar-api/notice/*`, `/pijar-api/virtual-class/*`, `/pijar-api/payment/*`, `/pijar-api/chat/*`, `/pijar-api/activation/*`, `/pijar-api/common/*` | respective `*-api` hosts | Same bundle rewrite. |
| `/pijar-api/ukp/*` → `https://ukp-api.pijarsekolah.id/*` | latihan/hasil ujian | Permissive CORS (`*`) — proxying optional, but keep for uniformity. |
| `/pijar-api/api/*` → `https://api.pijarsekolah.id/*` | AKM jadwal, CBT, kitchen | Permissive CORS (echoes any origin) — proxying optional. |
| `/pijar-api/exam-web/*` → `https://exam.pijarsekolah.id/*` | CBT exam SPA | Separate SPA, also `X-Frame-Options: SAMEORIGIN`; same treatment as `/pijar/*`. |
| OSS images `https://edu-pijar-sekolah-images-public-prod.oss-ap-southeast-5.aliyuncs.com/pijar-web-assets/*` | direct (no proxy) | Plain `<img>`; leave absolute. |

Cookie handling: the proxy must rewrite `Set-Cookie` (if any upstream ever sends one — none
observed) and, critically, the JS-set `ps_rf`/`ps_exprf` cookies carry `Domain=.pijarsekolah.id`.
Options: (a) patch the bundle's cookie-domain logic (`domain:".pijarsekolah.id"` → proxy
domain, or drop the domain so cookies default to the proxy origin); (b) have the proxy set
the cookies itself from the login/refresh responses. Without this, silent refresh breaks and
the user is logged out after the access token expires. No `Secure`/`SameSite` is set by the
app, so a proxied cookie needs no attribute changes beyond domain.

Other proxy requirements:
- Serve the SPA shell for **all** `/pijar/*` routes (SPA fallback) with the same headers as
  upstream minus `X-Frame-Options`; do not add a `Content-Security-Policy: frame-ancestors`
  that blocks the parent.
- Preserve the tenant slug as the first path segment the app sees (`Y3()` in the bundle
  returns `"/"+location.pathname.split("/")[1]`; the login `school` field is
  `origin + "/<tenant>"`). If the proxy mounts at `/pijar/<tenant>/login`, either strip
  `/pijar` before forwarding **and** make the browser-visible path start with the tenant,
  or patch the bundle — otherwise login sends `school: "https://<proxy>/pijar"` (wrong)
  and routing breaks. **Whether auth-api accepts a `school` value with a non-Pijar origin
  is UNVERIFIED** — test with a real login; if rejected, the proxy must present the
  original `https://siswa.pijarsekolah.id/<tenant>` as the school value (bundle patch or
  request-body rewrite on `/student/login`).
- The service worker (`/firebase-messaging-sw.js`, scope
  `/firebase-cloud-messaging-push-scope`) will fail to register under a sub-path;
  expect **push notifications (FCM) to be unavailable** in the iframe. Non-fatal.
- Google SSO login will likely fail from the proxy origin (OAuth redirect allow-list);
  username/password login is the path this proxy supports.
- Keep the iframe and the proxy on the **same origin** as the parent Next.js app so
  `localStorage` tokens persist across navigations; do not sandbox the iframe in a way
  that blocks `allow-same-origin` + `allow-scripts`.

## 9. UNVERIFIED / not fetched

- Actual `/student/login` response body and any `Set-Cookie` it returns (no credentials used).
- Whether auth-api accepts `school: "https://<proxy-origin>/smaspergcikinijakarta"`.
- CORS for `helpguide-api.pijarsekolah.id` and `usba-api.pijarsekolah.id`.
- Which host serves `/admin/v1/beranda/*` (unresolved variable in the endpoint map).
- What `ack-siswa.pijarsekolah.id` serves (`GET /` → empty reply).
- Live behaviour of the SPA inside an iframe (postMessage chat bridge, FCM, Google SSO).
- Exact login-response token storage (inferred from the refresh-token handler, §4).
