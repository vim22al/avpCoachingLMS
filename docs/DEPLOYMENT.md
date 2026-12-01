# Deployment Plan

Status: Draft v0.1 — **blocked on hosting inspection**. Commands below are the planned shape; they will be finalised and tested in Phase 12.

## 1. Hosting inspection checklist (to fill in from hPanel / SSH)

| Question                                                                      | Answer                           |
| ----------------------------------------------------------------------------- | -------------------------------- |
| Hostinger plan name (VPS KVM x / Business / Cloud / Premium / Single)         | VPS (D1, 2026-11-09); KVM size ☐ |
| Node.js supported? How (VPS shell / hPanel Node.js app)?                      | ☐                                |
| Available Node versions                                                       | ☐                                |
| Can a long-running Express process run? Start command format? Restart policy? | ☐                                |
| Build on server (npm install / build) or upload build artifacts?              | ☐                                |
| MySQL version, host, max connections, remote access                           | ☐                                |
| Persistent writable disk? Survives redeploys?                                 | ☐                                |
| Upload/request body size limits, request timeouts                             | ☐                                |
| Cron jobs available? Minimum interval?                                        | ☐                                |
| Environment variable UI / `.env` support                                      | ☐                                |
| SSL (Let's Encrypt) + custom domain + subdomains                              | ☐                                |
| SSH access                                                                    | ☐                                |
| Reverse proxy in front (number of hops for `trust proxy`)                     | ☐                                |

Decision rule: see ARCHITECTURE.md §9. VPS is the recommended target.

## 2. Target topology (VPS, recommended)

```
Internet → Nginx (TLS, gzip, static cache headers, 50 MB body limit for resource uploads)
         → Node 24/26 LTS process (systemd or PM2) :3000  — serves /api/v1 + SPA
         → MySQL 8 (localhost, app user least-privilege)
Cron (systemd timers) → npm run jobs:<job>:dist   (in apps/api; all six jobs, see §5)
External: Cloudflare Stream, Razorpay, email provider, Cloudflare R2
```

## 3. External service setup (owner tasks; credentials go only into server env)

- **Cloudflare Stream:** subscribe to Stream; create API token (Stream: Edit); note Account ID and customer subdomain code; create a signing key once with `POST /accounts/{id}/stream/keys` (store `id` → `CLOUDFLARE_STREAM_SIGNING_KEY_ID` and `pem` as returned → `CLOUDFLARE_STREAM_SIGNING_KEY_PEM_BASE64`; they are shown only once); register webhook URL `https://<domain>/api/v1/webhooks/cloudflare-stream` with `PUT /accounts/{id}/stream/webhook` and store the returned `secret`; set `VIDEO_PROVIDER=cloudflare`. The `video-status-sync` job (§5, every 10 min) is the webhook fallback.
- **Razorpay:** test-mode keys first (on the server this needs `RAZORPAY_ALLOW_TEST_KEYS=true`, §4); enable auto-capture; webhook URL `https://<domain>/api/v1/webhooks/razorpay` with secret; events: `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`, `refund.failed`; KYC/live keys before launch.
- **Email (D4: Hostinger Email):** create a mailbox such as `no-reply@<domain>` in hPanel → Emails (a VPS plan does not include email hosting, so this needs a Hostinger Email plan for the domain). Add the SPF, DKIM and DMARC records hPanel shows to the domain's DNS. Set `EMAIL_PROVIDER=smtp`, `SMTP_HOST=smtp.hostinger.com`, `SMTP_PORT=465`, `SMTP_USER` = the mailbox address, `SMTP_PASSWORD`, and `EMAIL_FROM_ADDRESS` = the same mailbox (e.g. `AVP Learning <no-reply@<domain>>`). Check with `npm run email:test:dist -- you@example.com` from `apps/api`, and that the message lands in the inbox, not spam. Check the mailbox's daily sending limit in hPanel against the expected volume (the outbox retries failures).
- **Object storage:** R2 bucket (private), access key scoped to that bucket, CORS not required (downloads via presigned GET redirect).

## 4. Environment

`.env.example` lists every variable the API reads, with comments; `apps/api/src/config/env.ts` validates them at startup. Production refuses to start when a required value is missing or a development-only option is chosen: `TRUST_PROXY_HOPS` must be set (1 behind Nginx), and `EMAIL_PROVIDER` must be `smtp` with the `SMTP_*` values (D4).

On the VPS, keep the whole configuration in **one file, `apps/api/.env`** (owner-only, `chmod 600`), and run the server and every job from `apps/api`: the API loads `.env` from its working directory, so the server and the cron jobs then always read the same values. Points that are easy to get wrong:

- `NODE_ENV=production`. `.env.example` says `development`; with a public https `APP_URL` the API refuses to start in any other mode, because development mode switches the production checks off (mock payments, console email, no HSTS).
- `WEB_DIST_DIR` = the **absolute** path of the built web app, e.g. `/srv/avplms/apps/web/dist`. Required in production: Express serves the pages, their SEO tags and the 404s. The API refuses to start if `index.html` is not there.
- `DATABASE_URL` host `127.0.0.1` (MySQL on the same VPS). MySQL 8 users sign in with `caching_sha2_password`; the API fetches the server's RSA key for that only from MySQL on this machine. A database on another host would need TLS, which is not set up.
- `RAZORPAY_ALLOW_TEST_KEYS=true` only for a trial run with `rzp_test_` keys before launch (test payments move no money but still enroll students); production refuses test keys without it. Remove it when the live keys go in.

The set planned in Phase 2 (kept for reference; `FRONTEND_URL`, `EMAIL_API_KEY` and `JOBS_TRIGGER_SECRET` are not implemented):

```
NODE_ENV, PORT, APP_URL, FRONTEND_URL, CORS_ALLOWED_ORIGINS, COOKIE_DOMAIN, TRUST_PROXY_HOPS
DATABASE_URL
SESSION_SECRET              # used to HMAC CSRF/device cookies; sessions themselves are DB-backed (no separate session store config)
CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_STREAM_API_TOKEN, CLOUDFLARE_STREAM_CUSTOMER_CODE,
CLOUDFLARE_STREAM_SIGNING_KEY_ID, CLOUDFLARE_STREAM_SIGNING_KEY_PEM_BASE64, CLOUDFLARE_STREAM_WEBHOOK_SECRET
VIDEO_PROVIDER (mock|cloudflare), VIDEO_UPLOAD_URL_TTL_MINUTES, VIDEO_PLAYBACK_TOKEN_TTL_MINUTES
YOUTUBE_EMBED_PRIVACY_MODE  # true → youtube-nocookie.com
RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET
EMAIL_PROVIDER (console|smtp), SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, EMAIL_FROM_ADDRESS
STORAGE_DRIVER (local|s3), RESOURCE_MAX_MB, OBJECT_STORAGE_ENDPOINT, OBJECT_STORAGE_BUCKET, OBJECT_STORAGE_ACCESS_KEY, OBJECT_STORAGE_SECRET_KEY, OBJECT_STORAGE_REGION
JOBS_TRIGGER_SECRET         # only if cron must call HTTP instead of CLI
LOG_LEVEL
```

Differences from the brief's list: `SESSION_STORE_CONFIGURATION` is dropped (sessions live in MySQL via `DATABASE_URL`); `CLOUDFLARE_STREAM_SIGNING_KEY` is split into key **id** + **PEM**, because both are needed to sign tokens.

## 5. Build, migrate, start (planned)

```bash
npm ci                                          # with dev deps: the build needs tsc and Vite
npm run build                                   # shared → api → web
npx -w apps/api prisma migrate deploy           # never migrate reset/dev in prod
npm run -w apps/api admin:create:dist           # once, interactive (no tsx needed; run in a real terminal)
cd apps/api && node dist/server.js              # systemd: WorkingDirectory=…/apps/api, reads apps/api/.env
```

### Scheduled jobs

Six idempotent jobs (ARCHITECTURE.md §8). **All six are needed**: without `email-outbox` no enrollment, announcement or reminder email is sent, and without `cleanup` abandoned orders keep holding their coupons. Each runs from `apps/api`, so it reads the same `apps/api/.env` as the server. As a crontab of the user that runs the API (systemd timers work the same way):

```cron
*/2  * * * *  cd /srv/avplms/apps/api && npm run -s jobs:email-outbox:dist
*/10 * * * *  cd /srv/avplms/apps/api && npm run -s jobs:video-status-sync:dist
*/30 * * * *  cd /srv/avplms/apps/api && npm run -s jobs:reconcile-payments:dist
5    * * * *  cd /srv/avplms/apps/api && npm run -s jobs:expire-enrollments:dist
30   3 * * *  cd /srv/avplms/apps/api && npm run -s jobs:expiry-reminders:dist
45   3 * * *  cd /srv/avplms/apps/api && npm run -s jobs:cleanup:dist
```

Times are the server's clock. A job exits non-zero on failure; send its output to the log (e.g. `>> /var/log/avplms/jobs.log 2>&1` with logrotate) so failures are visible.

## 6. Release & rollback

- Release = tagged git commit → build → `migrate deploy` → restart → smoke test (`/api/v1/health/ready`, home page, login, course page, test-mode checkout on a ₹1 hidden course).
- Once after setup, and after OS updates: reboot the VPS (or `systemctl restart mysql`, then the API) and check that `/api/v1/health/ready` answers 200 **without** running any Prisma command first. MySQL 8 forgets its login cache on restart; before the 2026-11-29 fix the API could not sign in again until another client had.
- Migrations written expand-then-contract (additive first) so the previous app version still runs against the new schema → rollback = redeploy previous tag. Destructive migrations require a fresh backup and explicit approval.

## 7. Backups

- Nightly `mysqldump --single-transaction --routines` → gzip → encrypted copy off-server (e.g. R2 bucket with lifecycle 30 days); weekly retained 12 weeks.
- Monthly restore drill into a scratch DB, documented in this file.
- Videos live in Cloudflare Stream; resources in R2 (enable bucket versioning/lifecycle as backup).

## 8. Monitoring

- External uptime check on `/api/v1/health/ready` (e.g. UptimeRobot / Better Stack) every 1–5 min.
- Log shipping or at least log rotation (logrotate / PM2 logrotate); alert on `payment.*_failed`, `webhook.signature_invalid`, 5xx rate.
- Razorpay & Cloudflare dashboards for webhook delivery failures.

## 9. Troubleshooting (to extend during Phase 12)

| Symptom                                     | Likely cause                                                          |
| ------------------------------------------- | --------------------------------------------------------------------- |
| Login works locally, cookie not set in prod | `Secure` cookie over HTTP, wrong `trust proxy`, wrong `COOKIE_DOMAIN` |
| Webhook 400 signature invalid               | Body parsed as JSON before verification; wrong secret (test vs live)  |
| Video shows "not ready" forever             | Webhook not registered / unreachable; run `video-status-sync` job     |
| CSP blocks checkout/player                  | Provider host missing from CSP — check browser console                |
