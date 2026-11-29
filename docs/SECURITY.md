# Security Design

Status: Draft v0.1 · Baseline: OWASP ASVS L2 / OWASP Top 10 (2021+)

## 1. Assets & threats

| Asset              | Main threats                                                          | Primary controls                                                                                                  |
| ------------------ | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Paid video content | Unauthenticated playback, link sharing, token reuse                   | Enrollment check per request, signed short-lived Stream tokens, `requireSignedURLs`, no IDs in public APIs        |
| Payments / revenue | Price tampering, forged success, replayed webhooks, double enrollment | Server-side pricing, HMAC verification + API fetch, webhook dedupe, DB uniqueness, transactions                   |
| Accounts           | Credential stuffing, session hijack, CSRF, account sharing            | Argon2id, rate limits, HttpOnly cookies, CSRF tokens, device limit, session revocation                            |
| Student PII        | IDOR, over-exposure in logs                                           | Ownership derived from session only, projections, log redaction                                                   |
| Admin functions    | Privilege escalation                                                  | Server-side role check on every `/admin` route, no role field on any public write schema, CLI-only admin creation |
| Resources (PDFs)   | Direct download without access, malicious uploads                     | Private bucket, signed URLs, magic-byte validation, generated keys                                                |

## 2. Authentication

- Argon2id via `@node-rs/argon2` (m=19456 KiB, t=2, p=1 — OWASP minimum; benchmark on target host, target ~100–300 ms). Password policy: 10–128 chars, block top-common passwords list (small bundled list), no composition rules.
- Login errors are generic (`INVALID_CREDENTIALS`) for unknown email and wrong password; Argon2 verify runs against a dummy hash for unknown emails to equalise timing.
- Session token: 32 bytes CSPRNG, base64url; DB stores SHA-256. New session on every login (session fixation impossible since tokens are never accepted pre-login).
- Expiry: student idle 7 d / absolute 30 d; admin idle 12 h / absolute 7 d.
- Revocation on: logout, user/admin revoke, password change (other sessions), password reset (all), suspension (all).
- Email verification & reset tokens: 32 bytes, hashed in DB, single-use, 24 h / 30 min expiry; issuing a new one invalidates older ones. Emailed links carry the token in the URL fragment (`#token=…`), so it never reaches server, proxy or CDN logs; the page strips it from the address bar and sends `Referrer-Policy: no-referrer` while open. The verification email does not include the registrant-typed name.
- `Role` is never accepted from request bodies; register schema uses Zod `.strict()` so unknown keys like `role` are rejected.
- First admin: `npm run admin:create` interactive CLI (reads password from TTY, not args/env); refuses if an admin already exists unless `--additional` is passed.

## 3. Device limit

- On login: read/issue `did` cookie (32 random bytes, HttpOnly, Secure, SameSite=Lax, 1 year). Match `UserDevice.keyHash` for this user.
- Count the user's devices with ≥1 live session. If the device is new and count ≥ limit → `403 DEVICE_LIMIT_REACHED` (device labels only, no IPs of other devices). Applies to every role (admins too). The count and the new device/session are written in one transaction that first locks the user row, so concurrent logins cannot overshoot the limit.
- One live session per device: a login revokes the device's other sessions, so a `did` cookie copied into other browsers does not give each of them a seat.
- Recovery: revoke from another session; emailed one-time "sign out everywhere" link (rate-limited); admin revoke.
- Limitations (documented to owner): clearing cookies creates a "new device"; a determined user can share an account sequentially. This is a deterrent, not DRM. No fingerprinting.

## 4. CSRF, CORS, cookies

- Cookies: `sid`, `did` — `HttpOnly`, `Secure` (prod), `SameSite=Lax`, `Path=/`, `Domain` only if API is on a subdomain (`COOKIE_DOMAIN`). `__Host-` prefix used when same-origin (no Domain attribute).
- CSRF: synchronizer token tied to session (`X-CSRF-Token` header), constant-time comparison; plus Origin/Referer allow-list check on unsafe methods.
- CORS: disabled in same-origin deployment; otherwise exact-match allow-list from `CORS_ALLOWED_ORIGINS`, `credentials: true`, no wildcard; production accepts only https origins there.

## 5. Authorization

- Middleware: `requireAuth` → `requireRole('ADMIN')` for the whole `/admin` router (mounted once, tested by an automated "every admin route rejects students" test that enumerates the router).
- Student endpoints never accept `userId`; ownership is `where: { id, userId: session.userId }` → 404 if not found.
- Course/lesson integrity: every curriculum mutation loads the parent chain and checks `lesson.courseId === section.courseId === :courseId`.
- Playback/resource access: single `AccessService.canAccessLesson(user, lesson)` used by both playback and downloads.

## 6. Input & output handling

- Zod validation on body, params, query for every route (`.strict()` objects, bounded strings/numbers, enums).
- Prisma parameterised queries only. Any `$queryRaw` must use tagged templates (lint rule bans `$queryRawUnsafe`).
- Rich text: sanitized on write **and** rendered via a single `SafeHtml` component that only receives server-sanitized HTML. Allow-list: `p, h2–h4, strong, em, u, a[href|rel|target], ul, ol, li, blockquote, code, pre, br, hr, img[src|alt]` (img only from own storage domain); `a` forced to `rel="noopener noreferrer nofollow"`; schemes `https, mailto` only. Library: `sanitize-html`.
- React escapes by default; `dangerouslySetInnerHTML` only inside `SafeHtml` (lint-enforced).
- CSV export: prefix cells starting with `= + - @ \t \r` with `'`.
- Request size: JSON 100 KB; multipart limits per route (images 5 MB, PDFs 50 MB — configurable); video never passes through the API.

## 7. File uploads

- Accepted types by allow-list: PDF, PNG, JPEG, WEBP (+ DOCX/ZIP for assignments only if enabled). Check extension **and** magic bytes (`file-type`), and declared MIME must agree.
- Storage key: `resources/{courseId}/{uuid}.{ext}` generated server-side; original filename kept only as sanitized display metadata. No user input reaches a filesystem path → no traversal. Local dev adapter additionally resolves and asserts the path stays inside its root.
- Downloads: `Content-Disposition: attachment; filename*=UTF-8''…`, `X-Content-Type-Options: nosniff`, presigned URL TTL 5 min.
- Images re-encoded (strips metadata/polyglots) if `sharp` is adopted.

## 8. Payments

- Price, discount and total computed only on the server; client never sends amounts.
- Checkout signature: HMAC-SHA256(`order_id|payment_id`, `RAZORPAY_KEY_SECRET`), `crypto.timingSafeEqual`.
- Additionally fetch payment from Razorpay and verify `order_id`, `amount`, `currency`, `status`.
- Webhook: HMAC-SHA256(raw body, `RAZORPAY_WEBHOOK_SECRET`) vs `X-Razorpay-Signature`; raw body captured only on webhook routes (`express.raw`); event-id dedupe; events for unknown orders recorded and ignored.
- State machine prevents illegal transitions; enrollment uniqueness at DB level.
- Refund: admin-only, idempotency key, amount ≤ refundable remainder, audit log.
- Key ID is the only Razorpay value sent to the browser.

## 9. Video

- Cloudflare API token: least-privilege (Stream edit on one account), server-only.
- Signing key PEM server-only; tokens `exp` ≤ 2 h (refreshed by player on expiry), `sub` = video uid.
- Direct upload URLs: one-time, `expiry` 30 min by default (`VIDEO_UPLOAD_URL_TTL_MINUTES`, max 6 h for very large files on slow links), `maxDurationSeconds` set (default 3 h, max 6 h), created only for admins.
- Stream webhook: HMAC verification + timestamp tolerance + re-fetch from API.
- YouTube: ID-only storage, nocookie embed, clear "not access-controlled" warning.
- Admin UI states that downloads/screen recording cannot be fully prevented.

## 10. HTTP hardening

- `helmet`: HSTS (prod, 1 year, includeSubDomains after domain confirmed), `X-Content-Type-Options`, `Referrer-Policy: strict-origin-when-cross-origin`, `frame-ancestors 'none'`.
- CSP (strict): `default-src 'self'`; `script-src 'self' https://checkout.razorpay.com https://www.youtube.com https://embed.cloudflarestream.com`; `frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com https://www.youtube-nocookie.com https://www.youtube.com https://customer-<code>.cloudflarestream.com`; `img-src 'self' data: <storage-domain> https://i.ytimg.com https://*.cloudflarestream.com`; `connect-src 'self' https://*.cloudflarestream.com https://*.videodelivery.net https://lumberjack.razorpay.com` (`*.cloudflarestream.com` covers tus uploads to `upload.cloudflarestream.com`). Exact hosts verified against provider docs in Phases 6/8; still to be checked in a real browser with real provider accounts (Phase 12).
- `Cache-Control: no-store` on all authenticated responses.
- `trust proxy` set to the exact hop count of the hosting proxy (`TRUST_PROXY_HOPS`, for correct client IPs in rate limits). Production refuses to start without it, and logs a warning once if it is 0 while requests arrive through a proxy (`X-Forwarded-For`).

## 11. Rate limiting (`express-rate-limit`)

| Route                                                                   | Limit                                                                                                                                                                        |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| login                                                                   | 5 / 15 min per IP+email, 50 / 15 min per IP                                                                                                                                  |
| register                                                                | 5 / hour per IP                                                                                                                                                              |
| forgot-password, device-reset                                           | 10 / hour per IP; 3 / hour per email, and over that the answer is the usual 204 with nothing sent (anyone can use up an address's quota, so its owner must not get an error) |
| resend-verification                                                     | 3 / hour per account, 10 / hour per IP                                                                                                                                       |
| checkout/orders                                                         | 10 / 10 min per user                                                                                                                                                         |
| lesson playback tokens                                                  | 60 / min per signed-in user; per IP for anonymous preview lessons                                                                                                            |
| server-rendered pages and `/sitemap.xml` (not static files)             | 300 / min per IP; the sitemap itself is rebuilt at most once a minute                                                                                                        |
| contact / leads                                                         | 5 / hour per IP                                                                                                                                                              |
| global API                                                              | 300 / min per signed-in user; 300 / min per IP for anonymous requests                                                                                                        |
| flood guard (every API and `/media` request, before the session lookup) | 1 200 / min per IP                                                                                                                                                           |

The global limit counts signed-in users one by one because a classroom, an office or a mobile network can put many students behind one IP (each watching student reports progress every 15 s). The flood guard still caps one IP, so a flood never reaches the database. The per-IP limits on login, register and anonymous requests can still be reached by a large group on one IP: raise them only with real traffic in view (they guard against password guessing and D8's enumeration).

Store: in-memory for a single process; a MySQL-backed store if the host runs multiple processes (decided in Phase 12).

## 12. Secrets & config

- All secrets via environment variables, validated at boot with Zod (app refuses to start with missing/placeholder secrets in production).
- `.env*` git-ignored; only `.env.example` with placeholders committed.
- Secrets are never logged (pino redaction + config object never logged).
- In production, database errors (Prisma, driver) are logged with their class, code and stack frames only: their messages can quote query values (a validation error prints the whole call; MySQL's duplicate-key message names the value). Development logs keep the full message.
- DB user for the app: `SELECT, INSERT, UPDATE, DELETE` on the app schema only; a separate migration user has DDL rights.

## 13. Logging, audit, privacy

- Request logs record the path and query string with the values of sensitive keys (`token`, `code`, `secret`, `password`, `signature`, `key`, …) replaced by `[REDACTED]`; pino additionally redacts cookies, auth headers and password/token fields.
- Security events logged: login success/failure, lockouts/rate-limit hits, password reset, session revocation, role-protected denials, signature failures, refunds, admin mutations.
- `AuditLog` for every admin mutation (actor, action, entity, before/after summary, requestId).
- IPs stored for sessions (for the user's own session list) and purged with the session; no fingerprinting; minimal PII.

## 14. Dependency & supply-chain hygiene

`npm audit --omit=dev` in CI, lockfile committed, exact pinned versions for security-critical packages, Dependabot/Renovate on GitHub.

## 15. Known limitations (to communicate honestly)

- Signed URLs stop casual sharing of links; they don't stop screen recording or a logged-in user re-streaming.
- Device limit is a deterrent.
- YouTube Unlisted videos are viewable by anyone with the link.
- Progress/completion rules deter, but don't prevent, a technically skilled user from faking progress.
