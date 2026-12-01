# Implementation Checklist

Legend: ☐ todo · ☑ done · ⛔ blocked (needs decision/credential)

## Phase 1 — Discovery ☑

- ☑ Repository inspected: empty directory, not a git repo. Tooling: Node 24.4.1, npm 11.4.2, git 2.50, Docker 29.7. No pnpm, no local MySQL client (MySQL will run in Docker for development).
- ☑ Assumptions documented (PRD §3)

## Phase 2 — Planning ☑

- ☑ PRD, ARCHITECTURE, DATABASE, API, SECURITY, DEPLOYMENT, TESTING docs
- ☑ Owner review & decisions (D4 console email for now, D7 yes, D8 explicit error — approved 2026-10-26)

## Phase 3 — Foundation ☑

- ☑ `git init`, `.gitignore`, `.editorconfig`, npm workspaces root
- ☑ `packages/shared` (Zod schemas, enums, money utils)
- ☑ `apps/api`: Express 5 + TS strict, config loader (Zod-validated env), pino + requestId, helmet, CORS, body limits, error handler, `/health`, `/health/ready`
- ☑ Prisma (stable 7.x + MariaDB adapter) — full schema from DATABASE.md, first migration, CHECK constraints migration, dev seed, `admin:create` CLI
- ☑ `docker-compose.yml` with MySQL 8.4 (dev + test databases)
- ☑ `apps/web`: Vite + React + TS + Tailwind v4 theme tokens (CSS variables), Inter, router, TanStack Query, layouts (public / student / admin with collapsible sidebar), UI primitives (Button, Input, Card, Table→cards on mobile, Skeleton, EmptyState, ErrorState, Toast)
- ☑ ESLint + Prettier, Vitest (api + web), Supertest harness, Playwright config
- ☑ `.env.example`, README setup instructions
- ☑ Gate: build, typecheck, lint, tests pass

## Phase 4 — Authentication

- ☑ Register / verify email / login / logout / me
- ☑ DB sessions, CSRF, cookies, idle/absolute expiry, regeneration
- ☑ Forgot/reset password, change password
- ☑ Device limit + session list/revoke + device-reset email (applies to all roles; concurrency-safe)
- ☑ Rate limits
- ☐ Argon2id tuning — OWASP-minimum parameters (m=19456, t=2, p=1) in place; benchmarking on the production host waits for D1 hosting
- ☑ Role middleware, admin route enumeration test, `requireVerified` guard (D7)
- ☑ Email provider abstraction + console dev provider + outbox; SMTP provider for Hostinger Email added 2026-11-09 (D4), real mailbox check pending its details
- ☑ Auth UI pages
- ☑ Tests (TESTING.md §2 Auth + isolation basics, plus concurrency races)

## Phase 5 — Courses ☑

- ☑ Categories, course CRUD, publish/unpublish/archive rules, thumbnails (image pipeline: `sharp` → WebP 320/640/1280, magic-byte check, ≤ 5 MB)
- ☑ Sections/lessons CRUD, reorder, move (same course), soft delete
- ☑ Public catalogue APIs + pages (home, list, detail) with safe projections
- ☑ Admin course & curriculum builder UI (unsaved-changes guard, archived → draft)
- ☑ Tests — API (incl. concurrent curriculum/category writes, publish rules on live courses), web, full gate

**Status:** done 2026-10-27 — all 18 review findings addressed (findings 1 and 5 were the same issue); typecheck, lint, Prettier, tests and build pass.

**Notes from this phase:**

- Production refuses `STORAGE_DRIVER=local`; thumbnails in production need the R2 adapter (D5, Phase 7).
- Published VIDEO lessons may have no video until Phase 6.
- A published course cannot be edited into a state that breaks the publish rules (409); unpublish first. This covers lesson edits too (e.g. adding an unconfirmed YouTube video to a paid course). Problems the course already had (an access end date that has passed) do not block unrelated edits.
- Page numbers are capped at 10 000 (`MAX_PAGE`) on every paginated endpoint.
- The public media route shares the global 300/min per-IP limit with the API.
- Curriculum writes queue on a per-course row lock. With a small DB pool, many simultaneous writes to one course can wait past Prisma's 2 s transaction wait and fail with 500 (seen only in a stress test with a 3-connection pool). Revisit in Phase 11 hardening (map P2028 to 503 / raise `maxWait`).
- Category positions: concurrent creates are serialised by locking the existing rows; only the very first categories of an empty table can tie (ordering then falls back to name; a reorder fixes it).
- Lesson duration comes from its video; course lesson count/duration are computed on read.

## Phase 6 — Video ⛔ (real verification needs Cloudflare credentials)

- ☑ VideoProvider interface + mock (`VIDEO_PROVIDER=mock`, refused in production)
- ☑ Cloudflare Stream: tus direct upload, status, webhook verification, signed RS256 tokens — official docs re-read 2026-11-01 (ARCHITECTURE.md §5.1 lists what changed from the plan)
- ☑ YouTube: shared URL/id parser (table-tested), nocookie embed, paid-lesson warning + acknowledgement (Phase 5 UI)
- ☑ Playback authorization endpoint (`POST /learn/lessons/:id/playback`) + audit-logged admin previews
- ☑ `video-status-sync` job (`npm run jobs:video-status-sync`), webhook de-duplication
- ☑ Admin video library & upload UI (tus via `tus-js-client` 4.3.1, progress, cancel deletes the half-upload), YouTube dialog with "not private" warning, preview dialog, lesson video picker, "Watch" button in the curriculum
- ☑ Tests (mock provider, fake `fetch` for Cloudflare); ☐ manual verification with a real Cloudflare test account

**Status:** code done 2026-11-01 — API 336 tests, web 224 tests; manual Cloudflare check pending credentials.

**Notes from this phase:**

- Deleting a video that live lessons use is refused (409, names the lessons) instead of unpublishing them, so a live course never silently loses a video.
- Upload links last 30 min by default (`VIDEO_UPLOAD_URL_TTL_MINUTES`, up to 6 h). If large uploads fail on slow connections, raise it.
- Admins do not bypass enrollment on the student playback route; they use the preview routes (audit-logged).
- Real-account checks still to do once credentials exist: an upload of > 200 MB, the webhook arriving, a signed token playing in the browser, an unsigned URL refused, the CSP in a real browser.

## Phase 7 — Student learning ☑

**Status:** code done 2026-11-01 — API 472 tests, web 257 tests.

- ☑ Enrollment service (free, manual, expiry, revoke, extend), `expire-enrollments` job, `createEnrollment(tx)` for payments
- ☑ API: course/lesson learning views, playback, progress heartbeat + `sendBeacon` path, text completion, dashboard, my courses, access, orders, support tickets
- ☑ Resources upload/download (magic bytes + extension + MIME must agree; images re-encoded), storage abstraction with local dev adapter and S3/R2 adapter (`@aws-sdk/client-s3` 3.1161.0, private bucket, 5-min signed downloads)
- ☑ Player page (Cloudflare Stream Player SDK, YouTube IFrame API on youtube-nocookie, dev mock player), sidebar with ticks + course %, prev/next, resume, completion, heartbeat every 15 s + `sendBeacon` on leave, token refresh before expiry
- ☑ Student dashboard, my courses, purchase history, support tickets, enrollment buttons on the course page, admin lesson resources
- ☑ API tests (472 total in API after this phase); ☐ E2E learning flow (Phase 11)

**Notes from this phase:**

- Multer now decodes uploaded file names as UTF-8 (names like "résumé" were garbled before).
- The R2 adapter is unit-tested with a mocked client; a real bucket check waits for credentials (D5).
- Don't run two API test processes at once: they share `lms_test`.
- Player scripts need CSP `script-src https://www.youtube.com https://embed.cloudflarestream.com` (added with Phase 8's CSP work); check both players in a real browser.
- Links from the player back to the course page carry `?course=<slug>` because the learn API returns only the course id. Cleaner: return the slug from `GET /learn/courses/:id` (Phase 11 polish).
- Web test timeout raised to 20 s: interaction tests timed out only when API tests ran at the same time.

## Phase 8 — Payments ⛔ (needs Razorpay test keys for manual verification)

**Status:** code done 2026-11-02 — API 544 tests, web 283 tests; manual Razorpay check pending keys.

- ☑ PaymentGateway interface + Razorpay (REST via `fetch`, no SDK; facts checked on razorpay.com/docs 2026-11-01) + mock (`PAYMENT_GATEWAY=mock`, refused in production)
- ☑ Orders, quote, coupon reservation (row locks, concurrency-tested), 0-total orders, `/checkout/mock-pay` for dev/E2E
- ☑ Verify endpoint, webhook (dedupe, retry of FAILED events), one `applyGatewayState` state machine, `reconcile-payments` + `cleanup` jobs
- ☑ Refunds (admin, idempotency key, unknown outcome → reconciled), admin orders/payments/coupons APIs, CSV export (formula-safe)
- ☑ Purchase success/failure emails; CSP for Razorpay + player scripts
- ☑ Checkout page (coupon quote, verified-email gate), Checkout.js (lazy) + dev payment dialog for the mock, one order status page (success/failure, polls until PAID), admin orders/order detail/payments (sync, refund dialog with one idempotency key)/coupons, CSV export link
- ☑ API tests (544 total); ☐ manual check with Razorpay test keys

**Notes from this phase:**

- Order numbers are random (`ORD-YYYY-XXXXXXXX`), not sequential, so they can't be guessed or counted.
- Refunds made in the Razorpay dashboard are not imported; refund through the admin.
- Keep Razorpay auto-capture on. Webhook events: payment.authorized, payment.captured, payment.failed, order.paid, refund.processed, refund.failed.
- Refund body field is `enrollmentAction` (REVOKE/KEEP); default revokes on a full refund only.
- `POST /learn/lessons/:id/complete` also accepts VIDEO lessons whose length is unknown.
- GST invoices (D3) not built.
- Web uses `?course=<slug>` on checkout status/player links. Phase 11 polish: add `courseSlug` to checkout orders, my-orders items and the learn course API, and a `codeLocked` flag to admin coupons (the server locks a code after any redemption, even released).
- Web async test timeout raised to 4 s (`tests/setup.ts`): first `findBy` calls timed out only under heavy parallel load.

## Phase 9 — Admin ☑

**Status:** code done 2026-11-02 — API 580 tests, web 307 tests.

- ☑ API: overview KPIs (PRD §5; IST date ranges; settlement not computed), students (list/detail/suspend/reactivate/sessions/reset emails; admin accounts are out of reach → 404), website content (site sections, featured courses, pages, testimonials, site images, leads), settings (device limit, completion threshold, refund default, feature flags), support inbox, audit log viewer (secrets redacted), public `/site`, `/pages/:slug`, `/testimonials`, `/leads`, `/contact` (honeypot `website`)
- ☑ Web: overview (IST presets), students list/detail + actions, website content editor (sections, featured, pages, testimonials, leads), settings, support inbox, audit log; public home from `/site`, `/p/:slug` pages, contact form, newsletter, grouped admin nav
- ☑ API tests (580 total)

**Notes from this phase:**

- New migration `20261102021954_add_leads` (one row per email). Run `npm run db:migrate -w @avp/api` on the dev database.
- Device limit setting is 1–20; PRD's "0 = unlimited" is not supported.
- Site images uploaded but never used are not cleaned up yet.
- Anonymous contact-ticket replies are emailed once, without outbox retry.
- Site FAQ answers are plain text (shown with line breaks), not rich text.
- Phase 11 polish suggested by the web side: `/site` returns featured course cards (home now scans `/courses`); create-only mode for page upsert (client check is racy); `revokedReason`/`manualReason` in admin student enrollments; feature flags report whether they have UI.

## Phase 10 — Advanced ☑

**Status:** done 2026-11-03 — API 634 tests, web 332 tests.

- ☑ API: reports (revenue, enrollments, student activity, refunds, course popularity, completion; IST ranges; CSV), announcements (sanitized, opt-out, batched into the outbox), enrollment emails (FREE/MANUAL), `expiry-reminders` and `email-outbox` jobs (backoff 2^n min, max 5)
- ☑ API: quizzes (flag; server grading; passing completes the lesson) and certificates (flag; issued once at 100%; public verification keeps working when the flag is off)
- ☑ API: SEO — injected title/description/canonical/OG/Twitter/robots tags, `/sitemap.xml`, `/robots.txt`, `noindex` for unlisted and private areas
- ☑ API polish: `courseSlug` on checkout orders / my orders / learn lessons, `codeLocked` on coupons, `features` in `/site`
- ☑ Web: reports, announcements, quiz editor + player, certificates (print + verify), opt-out toggle, with tests (25 new)
- ☑ API tests (634 total)

**Notes from this phase:**

- Migration `20261102120000_phase10_reports_notifications_quizzes` (opt-out flag, quiz question type, announcements, notification dedupe key, report indexes).
- Purchases do not get the enrollment email (the purchase email already confirms the course) — owner may want both.
- A revoked certificate is never re-issued automatically.
- Students with unconfirmed email don't receive announcements.
- New cron jobs: `jobs:email-outbox:dist` every 1–5 min, `jobs:expiry-reminders:dist` daily.

## Phase 11 — Testing & hardening ☑

**Status:** done 2026-11-03 — API 644 tests, web 332 tests, E2E 26 (13 per viewport); typecheck, lint, Prettier pass. `learning.test.ts` "cannot credit more than the elapsed wall-clock time" failed once while the web suite ran alongside, and passed on its own and in the rerun (timing-sensitive under load).

- ☑ Playwright E2E on desktop + Pixel 7 with its own servers (ports 3100/5180) and database (`lms_e2e`, never wiped): the full TESTING.md §3 scenario, auth, smoke, axe scans of 7 public + 6 admin pages — 26/26 pass (TESTING.md §4)
- ☑ axe fixes: success colour darkened to #146c35 (badge contrast), account-menu button name now contains its visible text, chart scroll area keyboard-focusable
- ☑ Bug fixed: the dev mock player ignored Play under React StrictMode (its adapter was destroyed by the first effect run)
- ☑ Security review against SECURITY.md (no high findings); `dangerouslySetInnerHTML` now lint-banned outside SafeHtml (§6)
- ☑ `npm audit --omit=dev`: 0 vulnerabilities. Dev-only: 11 moderate (minimatch via eslint/typescript-eslint), waiting for upstream
- ☑ Busy database (P2028 etc.) answers 503 SERVICE_BUSY with Retry-After instead of 500
- ☑ Bundle: entry 97 kB gzip + shared chunk 81 kB gzip (mostly zod + shared schemas); admin and player pages are lazy-loaded
- ☐ Slow-query check on production-sized data (needs real data/host — Phase 12)

**Open items from the security review (owner/Phase 12):**

- ☑ `TRUST_PROXY_HOPS` is now required in production, and a warning is logged once if it is 0 while requests come through a proxy (review of 2026-11-03). Still verify `req.ip` during deployment (behind Nginx it must be 1).
- ☑ Per-email recovery limit (3/hour) is shared by all callers, so someone could use up a victim's forgot-password quota. Now, over an address's quota, forgot-password and device-reset answer the usual 204 and send nothing, so its owner never sees an error; the per-IP limit (10/hour) still answers 429 (2026-11-04).
- Razorpay webhook de-dup uses the `x-razorpay-event-id` header (not signed); a replay with a new id is a no-op thanks to the state machine. Optional: also de-dup on a body hash.
- ☑ Image resources are capped at 5 MB like thumbnails (they are decoded and re-encoded); PDFs keep `RESOURCE_MAX_MB`. The admin upload form checks the same limits (2026-11-04).
- ☑ In production, database errors are logged with class, code and stack frames only, also when they are another error's cause and in `req.log` (pino-http) logs; their messages could quote query values (2026-11-04).
- §12 least-privilege DB users and §14 CI / Dependabot are not set up yet (Phase 12).
- ☑ SECURITY.md §10 CSP list now matches the code (review of 2026-11-03).

## Review after Phase 11 (2026-11-03)

Full code review and gate on the baseline: typecheck, lint, Prettier, 1 138 tests (shared 162, API 644, web 332), build and `npm audit --omit=dev` (0 vulnerabilities) all pass. The baseline is the repository's first commit.

**Fixed:**

- ☑ A payment that is captured but cannot enroll the student (e.g. a late capture of an abandoned order for a course the student bought again) is audit-logged as `payment.paid_without_enrollment`, and the admin overview lists such orders ("paid orders without course access") until someone refunds or enrolls them. Before, only a log line recorded it.
- ☑ A webhook delivery left RECEIVED (the process stopped mid-way, e.g. during a deploy) is processed again when the provider retries it after 5 minutes; before, every retry counted as a duplicate (Razorpay and Cloudflare Stream).
- ☑ Paths the web app has no page for answer 404 with `noindex` instead of 200 (no soft 404s). The page list is `WEB_APP_ROUTES` in `@avp/shared`; a web test keeps it equal to the router.
- ☑ `TRUST_PROXY_HOPS` required in production (see the security items above).
- ☑ Flaky web test fixed: the checkout test asserted on the passing "Confirming your payment…" element after finding it, which failed whenever the page had already moved on.
- ☑ Local MySQL listens on 127.0.0.1 only (run `npm run db:up` once to recreate the container); `.env.example` lists `HSTS_INCLUDE_SUBDOMAINS`; README, ARCHITECTURE, DEPLOYMENT, DATABASE and API docs brought in line with the code.

Gate after the fixes (2026-11-04): typecheck, lint, Prettier, 1 155 tests (shared 166, API 654, web 335) and build pass. E2E was not re-run.

**Still open (owner decisions or later work):**

- ☑ Production email provider (D4): `EMAIL_PROVIDER=smtp` sends through Hostinger Email; `npm run email:test:dist -- <address>` checks the mailbox settings on the server (2026-11-09). Still to do: create the mailbox, set SPF/DKIM/DMARC for the domain, and send a real test.
- Rate limits and shared IPs: ☑ the global limit counts signed-in users one by one (300 / min each), behind a 1 200 / min per-IP flood guard that runs before the session lookup, so students watching from one IP no longer share a bucket (before, about 75 at once reached the limit through progress reports alone) (2026-11-04). Still per IP: register 5 / hour, login 50 / 15 min and anonymous requests 300 / min, which a class signing up or signing in on one Wi-Fi (or a mobile carrier's shared IP) can reach. Raising them weakens the password-guessing and D8 enumeration guards, so decide with real traffic.
- Razorpay Checkout is closed on the first failed attempt (no retry inside the modal); every retry creates a new order. Revisit with Razorpay test keys.
- No way to change an account's email address (student or admin).
- E2E runs against the Vite dev server only; before launch, run a smoke test against the production build served by Express (CSP headers, SEO tags).
- ☑ The production build no longer ships source maps, which Express would have served to anyone (2026-11-04). For a local debugging build: `npx vite build --sourcemap` in `apps/web`.
- Thumbnails are served through Node from object storage (put a CDN in front); resource uploads are buffered in memory (keep `RESOURCE_MAX_MB` modest on a small VPS).
- GST invoices (D3); retention for `webhook_events`, `audit_logs` and `notifications` (they only grow).

## Full code review (2026-11-29)

Four parts: API security core, API business modules, web app, shared package / config / deployment. Lint and Prettier were clean; `npm audit` timed out on the registry and still has to be run.

**Fixed (launch blockers):**

- ☑ A Razorpay payment in state `refunded` that was never captured (an authorization Razorpay released on its own) becomes FAILED. Before, it mapped to PAID, so the reconcile job enrolled the student while Razorpay returned the money. `GatewayPayment` now carries Razorpay's `captured` flag.
- ☑ Checkout (quote and order) refuses a FIXED_DATE course whose access has ended. Before, the money was captured and the enrollment then refused.
- ☑ The API reconnects to MySQL 8 after a MySQL restart: the mariadb pool may fetch the server's RSA key (`allowPublicKeyRetrieval`) from MySQL on this machine. Before, after a reboot every login failed ("RSA public key is not available client side") until another client had signed in.
- ☑ Configuration fails closed: a public https `APP_URL` requires `NODE_ENV=production`; production requires `WEB_DIST_DIR` (the server also checks its `index.html` at startup) and refuses `rzp_test_` keys unless `RAZORPAY_ALLOW_TEST_KEYS=true` (logged as a warning).
- ☑ The admin overview and the revenue/course reports show a negative net (refunds of earlier sales) as "-₹…" instead of crashing (`formatSignedPaise`).
- ☑ DEPLOYMENT.md: one `apps/api/.env` for the server and the jobs, the schedule of all six jobs, `WEB_DIST_DIR`, and a reboot check.

**Fixed in a second batch (2026-11-29):**

- ☑ Payments: reconcile also re-reads failed and cancelled orders of the last 3 days, so a late capture whose webhook was lost is delivered; a capture that could not enroll the student sends "we received your payment, our team will refund or sort out access" (`payment.received-no-access`) instead of "the course is in your dashboard".
- ☑ Web: the announcement dialog cannot be left or sent again while it is sending (no double emails); checkout, free enrollment and the dashboard banner re-read the account when the tab comes back into view while the email is unverified; video playback retries passing failures (network, 429, 5xx) with a "Try again", and a failed token renewal keeps the playing video; prices with paise show two decimals ("₹4,499.10").
- ☑ API: an unhandled rejection exits with code 1; 4xx errors raised by Express itself (malformed `%` in a path, unsupported body charset) answer 400/415 with a warning instead of 500; pages and `/sitemap.xml` have their own 300 / min per IP limit and the sitemap is cached for a minute; login re-reads the password hash and status under the user lock, so a reset, change or suspension during the password check wins; playback tokens are limited per student (per IP only for anonymous previews).

- ☑ Certificates follow course access (owner decision 2026-11-29: revoke). A refund that removes access, or an admin's enrollment revoke, revokes the student's certificate for that course in the same transaction; getting access again and completing the course issues a new one. A certificate an admin revoked on purpose is still never re-issued. The refund and revoke dialogs say so.

**Fixed in a third batch (2026-11-29, the smaller items):**

- ☑ A course price is 0 (free) or at least ₹1 (request schema and publish rules); `MIN_GATEWAY_AMOUNT_PAISE` moved to `constants/limits.ts`.
- ☑ CSV exports: an error answer drops the download header (JSON, not a "….csv" file); a cancelled download stops the export instead of waiting forever (`writeChunk`).
- ☑ Races: support ticket status changes lock the ticket row (a close is not undone by a reply in flight); a video status sync writes only if the status is still the one it read (a slow "processing" no longer overwrites READY).
- ☑ Suspension deletes the user's unused password-reset, device-reset and verification links; one live session per device (a copied `did` cookie gets no extra seat).
- ☑ Outbox: a failed write after a successful send no longer re-queues the email (it is recorded on a second try).
- ☑ Production accepts only https `CORS_ALLOWED_ORIGINS`; the 30-minute reconcile job also cancels stale unpaid orders, so coupon reservations come back within about half an hour.
- ☑ Web: a refund refused by the gateway can be retried (new idempotency key after 400/409 ILLEGAL_STATE); creating a content page uses POST (409 on a taken address); the mobile drawer is a modal dialog with focus kept inside and Escape closing only the top dialog; logging out with unsaved changes asks first; the progress heartbeat starts for a video that is already playing.
- ☑ Tooling: the E2E API server's errors reach the Playwright output; `npm run lint` builds `@avp/shared` and the Prisma client first (`prelint`); the local MySQL container runs with `init: true` (run `npm run db:up` once to recreate it).
- ☑ Checked, no change: deleting a video calls Cloudflare inside the transaction on purpose (a failure rolls the delete back); if the commit fails afterwards, deleting again works because a video Cloudflare no longer has counts as deleted.

**Dependencies and docs (2026-11-29):**

- ☑ Minor/patch updates: ESLint 10.16.0 and typescript-eslint 8.74.0 (clears the 9 moderate `minimatch` advisories), AWS SDK 3.1179.0, express-rate-limit 8.7.5, nodemailer 10.6.1, sanitize-html 2.18.2, sharp 0.35.6, supertest 7.3.2, TanStack Query 5.108.4, lucide-react 1.84.0, React Router 8.5.3, Vite 8.4.0, Vitejs plugin-react 6.3.0, Tailwind 4.3.5, Playwright 1.65.1 (run `npx playwright install` before E2E), Testing Library and `@types/react` patches. Left on purpose: `@testing-library/jest-dom` 8 and `@types/node` 26 (majors), jsdom (npm's "latest" is older than ours), Prisma (8.0 is a release candidate). The newer typescript-eslint reports deprecated APIs, so Zod's `message` option became `error` (same behaviour) and two tests use sharp's `withExif()`.
- ☑ `engines` is `^22.22.2 || ^24.15.0 || ^26.0.0` (jsdom's range; no odd releases) and `@types/node` follows Node 22, the oldest supported line. `prisma` is a runtime dependency (migrations on the server); `pino-pretty` stays a dev dependency (development logs only). `@types/nodemailer` 8 is the newest there is.
- ☑ Docs brought in line with the code: ARCHITECTURE.md (no `YouTubeProvider` class; auth emails are not retried), DATABASE.md (search uses `LIKE`, the FULLTEXT index is unused for now; what the seed creates; no production seed), TESTING.md (test data handling), README and DEPLOYMENT.md (Node versions).
- ☐ `npm audit`: 3 high advisories remain in Prisma's CLI config loader (`effect` ReDoS, via `@prisma/config`); the only offered fix is a downgrade to Prisma 6. It parses our own `prisma.config.ts`, not user input. Update when Prisma 7 ships a patched `effect`.

**Still open from this review (roughly in order):**

- ☐ Announcements have no idempotency key in the API: a send that a proxy times out but the API completes can be sent again by the admin.
- ☐ Content pages: saving an editor left open after another admin deleted the page brings it back (PUT is an upsert; needs an update-only API call).
- ☐ Local Node is 24.4.1: update to the newest Node 24 (24.15+) or 26 LTS, or every install warns about jsdom's engine range.

## Phase 12 — Deployment ⛔ (needs Hostinger plan details)

- ☐ Hosting inspection (DEPLOYMENT.md §1)
- ☐ Production services configured, env set
- ☐ Migrations, admin creation, HTTPS, backups + restore drill, monitoring, smoke tests

---

## Open decisions (owner)

| #   | Decision                                                                           | Needed by                                               | Recommendation                                                              |
| --- | ---------------------------------------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------- |
| D1  | Hostinger plan type (VPS / Business / Cloud / shared)                              | Phase 12 (affects Phase 3 runtime target only slightly) | **Decided 2026-11-09: VPS**                                                 |
| D2  | Brand name, domain, logo                                                           | Phase 5 UI (placeholder until then)                     | —                                                                           |
| D3  | GST tax invoices required?                                                         | Before Phase 8                                          | If yes, add invoice fields/numbering in Phase 8                             |
| D4  | Email provider                                                                     | Phase 4 (console provider works until then)             | **Decided 2026-11-09: Hostinger Email over SMTP**                           |
| D5  | Object storage for PDFs                                                            | Phase 7                                                 | Cloudflare R2 (same vendor as Stream, no egress fees)                       |
| D6  | Refund → enrollment default (full refund revokes, partial keeps)                   | Phase 8                                                 | As stated                                                                   |
| D7  | Unverified email may browse but not buy                                            | Phase 4                                                 | Yes                                                                         |
| D8  | Register with existing email: explicit "already registered" error vs. silent email | Phase 4                                                 | Explicit error (better UX; small enumeration risk mitigated by rate limits) |
| D9  | UI language: English only?                                                         | Phase 3                                                 | English only for now                                                        |
| D10 | Should admins be exempt from the device limit? (SECURITY.md §3 has no exception)   | Before launch                                           | No (current behaviour): admins recover via the device-reset email           |

## Blockers summary

- **Hosting:** Hostinger VPS (D1). Deployment needs SSH access to it and the VPS details (OS, RAM, Node version) for the inspection in DEPLOYMENT.md §1.
- **Cloudflare Stream credentials** (account ID, API token, customer code, signing key, webhook secret) — needed only for Phase 6 manual verification; code uses mock until then.
- **Razorpay test keys + webhook secret** — needed for Phase 8 manual verification.
- **Hostinger Email mailbox** (e.g. `no-reply@<domain>`, with its password) and the domain's SPF/DKIM/DMARC records — needed for real email delivery.
- **R2/S3 bucket** — needed for production resource storage.
