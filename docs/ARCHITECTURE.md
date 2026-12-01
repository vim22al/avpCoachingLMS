# Architecture

Status: Draft v0.1 · Last updated: 2026-10-26

## 1. System overview

```
                         ┌───────────────────────────── Browser ─────────────────────────────┐
                         │ React SPA (Vite, TS, Tailwind, React Router, TanStack Query)       │
                         │   │ fetch /api/v1 (cookie session + X-CSRF-Token)                  │
                         │   │ direct upload (admin) ─────────────► Cloudflare Stream (tus)   │
                         │   │ playback iframe/HLS w/ signed token ► Cloudflare Stream CDN    │
                         │   │ youtube-nocookie iframe (preview)  ► YouTube                   │
                         │   │ Razorpay Checkout.js               ► Razorpay                  │
                         │   │ resource download (signed URL)     ► Object storage (R2)       │
                         └───┼────────────────────────────────────────────────────────────────┘
                             ▼
┌──────────────── Node.js (Express 5, TypeScript) ────────────────┐      ┌────────────┐
│ middleware: requestId → logger → helmet → cors → body limits →   │◄────►│ MySQL 8    │
│   session → csrf → rateLimit → routes → errorHandler            │      │ (Prisma)   │
│ modules/* : router → controller → service → repository(Prisma)   │      └────────────┘
│ providers: VideoProvider · PaymentGateway · EmailProvider ·      │
│            StorageProvider (real + clearly-marked dev/mock impl) │◄── webhooks: Cloudflare, Razorpay
│ jobs CLI: outbox email, enrollment expiry, video status poll     │◄── cron (Hostinger cron / systemd timer)
└──────────────────────────────────────────────────────────────────┘
```

**Recommended topology: same origin.** Express serves the built SPA (`apps/web/dist`) and the API under `/api/v1` from one domain. This avoids cross-site cookies and CORS, and lets Express inject per-page SEO meta tags. Frontend and backend stay independently buildable/configurable; a split deployment (static SPA on one host, API on `api.<domain>`) is supported by config (`FRONTEND_URL`, `CORS_ALLOWED_ORIGINS`, `COOKIE_DOMAIN`) because both are on the same registrable domain (same-site → `SameSite=Lax` cookies still work).

## 2. Repository layout

`avpLMS/` is the monorepo root (npm workspaces — pnpm is not installed and npm 11 workspaces are sufficient).

```
avpLMS/
  apps/web/        React SPA          (src/components, layouts, pages, features/<domain>, hooks, lib, services, routes, styles)
  apps/api/        Express API        (src/config, middleware, modules/<domain>, providers, jobs, utils, app.ts, server.ts; prisma/)
  packages/shared/ Zod schemas, enums, constants, money helpers shared by web and api
  docs/            PRD, ARCHITECTURE, DATABASE, API, SECURITY, DEPLOYMENT, TESTING, IMPLEMENTATION_CHECKLIST
  docker-compose.yml   local MySQL only (development)
```

## 3. Backend layering

| Layer      | Responsibility                                                                  | Must not                          |
| ---------- | ------------------------------------------------------------------------------- | --------------------------------- |
| Router     | Path + method, attach `requireAuth`, `requireRole('ADMIN')`, `validate(schema)` | Contain logic                     |
| Controller | Map validated request → service call → HTTP response                            | Touch Prisma                      |
| Service    | Business rules, authorization of ownership, transactions                        | Know about `req`/`res`            |
| Repository | Prisma queries, `select` projections (public vs admin)                          | Make policy decisions             |
| Provider   | External APIs behind interfaces                                                 | Leak provider types into services |

Public vs private projections are explicit `select` objects (e.g. `publicLessonSelect` never includes `videoAsset`), unit-tested so private fields cannot leak by accident.

## 4. Authentication & sessions

- **Custom DB-backed sessions** (no `express-session`): login creates a 32-byte random token; the cookie holds the token, the DB (`UserSession.tokenHash`) holds its SHA-256. Lookups hash the cookie value. This doubles as the "production session store" and powers device management.
- Cookie `sid`: `HttpOnly; Secure (prod); SameSite=Lax; Path=/`; idle timeout 7 days (sliding, updated at most once a minute), absolute lifetime 30 days. Admin sessions: idle 12 h, absolute 7 days.
- **CSRF**: per-session random CSRF secret; SPA reads it via `GET /api/v1/auth/csrf` and sends `X-CSRF-Token` on every non-GET request; constant-time compare. Plus `SameSite=Lax` and an `Origin`/`Referer` allow-list check. Webhook routes are exempt (they are signature-verified).
- Passwords: Argon2id (`@node-rs/argon2`, prebuilt binaries — no node-gyp, matters on shared hosting) with OWASP-recommended parameters (m=19 MiB, t=2, p=1), tuned in Phase 4.
- Device limit: device cookie `did` (random, HttpOnly, 1 year) → `UserDevice` row (hash). Active devices = devices with ≥1 non-revoked, non-expired session. Details in SECURITY.md §3.

## 5. Video architecture

```ts
interface VideoProvider {
  createUpload(input: {
    assetId: string;
    maxDurationSeconds: number;
    uploadLengthBytes?: number;
  }): Promise<{
    providerVideoId: string;
    uploadUrl: string;
    expiresAt: Date;
    protocol: 'tus' | 'post';
  }>;
  getVideoStatus(providerVideoId: string): Promise<{
    status: VideoStatus;
    durationSeconds?: number;
    thumbnailUrl?: string;
    errorReason?: string;
  }>;
  createPlaybackAccess(input: {
    providerVideoId: string;
    ttlSeconds: number;
  }): Promise<PlaybackAccess>; // discriminated union per provider
  deleteVideo(providerVideoId: string): Promise<void>;
  verifyAndParseWebhook?(
    rawBody: Buffer,
    headers: Record<string, string>,
  ): Promise<VideoWebhookEvent>; // throws on bad signature
}
```

Implementations: `CloudflareStreamProvider` and `MockVideoProvider` (tests/dev only, refuses to load when `NODE_ENV=production`). YouTube has no provider class: it needs no upload or webhook, so its id is only validated (`parseYoutubeVideoId`) and played through an embed URL (§5.1).

### 5.1 Cloudflare Stream (re-verified against developers.cloudflare.com on 2026-11-01)

Implemented in `apps/api/src/providers/video/` as `VideoProvider` with `CloudflareStreamProvider` and `MockVideoProvider` (`VIDEO_PROVIDER=mock`, refused in production). YouTube needs no provider calls: its id is validated by `parseYoutubeVideoId` (`@avp/shared`) and played via an embed URL. Differences from the plan below:

- Upload uses only tus (`POST …/stream?direct_user=true`, `Upload-Length`, `Upload-Metadata: name, requiresignedurls, maxDurationSeconds, expiry`). The upload URL comes from `Location`, the video uid from the `stream-media-id` header. Metadata the browser sends later is ignored by Cloudflare, so it cannot switch off signed URLs.
- Tokens are signed with Node's built-in `crypto` (RS256), not `jose` — no extra dependency. The signing key `pem` is stored exactly as Cloudflare returns it (already base64).
- The playback response carries a ready `iframeUrl` (`https://customer-<code>.cloudflarestream.com/<token>/iframe`) instead of `customerSubdomain`.
- A webhook is answered 400 for a bad/old signature; otherwise it is recorded in `WebhookEvent` (key = SHA-256 of uid + state + send time), the video is re-fetched from the API, and duplicates are skipped. A FAILED delivery is processed again when Cloudflare retries.

| Concern      | Planned mechanism                                                                                                                                                                                                                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Upload       | Direct creator upload. Basic `POST /accounts/{account_id}/stream/direct_upload` (one-time URL, files ≤ 200 MB) or tus with `?direct_user=true` for larger files (resumable — preferred for course videos). Server sets `maxDurationSeconds`, `requireSignedURLs: true`, `expiry`, and `meta`.                                                                                  |
| Status       | Webhook (`PUT /accounts/{account_id}/stream/webhook` registers URL and returns the signing secret) + polling fallback job / admin "refresh status" for PROCESSING assets. Fields used: `readyToStream`, `status.state`, `duration`, `thumbnail`.                                                                                                                               |
| Webhook auth | `Webhook-Signature: time=…,sig1=…` = HMAC-SHA256(secret, `${time}.${rawBody}`); reject if mismatch or `time` older than 5 min. Then re-fetch the video via API before trusting state (defence in depth).                                                                                                                                                                       |
| Playback     | Videos created with `requireSignedURLs`. Server self-signs an RS256 JWT with a Stream **signing key** (`kid`, `sub`=video uid, `exp` ≈ now+2h, optional `accessRules`) using `jose`. Client gets `{ provider:'cloudflare', token, customerSubdomain }` and loads `https://customer-<code>.cloudflarestream.com/<token>/iframe` (or manifest). Signing key never leaves server. |
| Credentials  | Account ID, API token (Stream:Edit scope), customer subdomain code, signing key **id** + **PEM** (base64), webhook secret.                                                                                                                                                                                                                                                     |

### 5.2 YouTube Unlisted

- Accept: bare 11-char ID `[A-Za-z0-9_-]{11}`, or URLs on `youtube.com/watch?v=`, `youtu.be/`, `youtube.com/embed/`, `youtube.com/shorts/`, `youtube-nocookie.com/embed/`. Parsed with `URL`, host allow-list, ID regex. Stored: ID only.
- Rendered via `https://www.youtube-nocookie.com/embed/<id>` with the IFrame Player API for time events (progress).
- Policy: lesson in a paid course with YouTube provider → admin UI warning; publishing requires `youtubeRiskAcknowledgedAt` on lesson (set via explicit confirm).
- YouTube IDs for non-preview lessons are returned **only** from the authorized playback endpoint, never from public course APIs.

### 5.3 Playback authorization algorithm (`POST /api/v1/learn/lessons/:lessonId/playback`)

Implemented in `modules/learning/access.service.ts` (`assertCanAccessLesson`, reused for downloads in Phase 7) and `modules/videos/playback.service.ts`. Admins do not bypass enrollment on this route; they use the audit-logged preview routes. Preview lessons are open only while the course is PUBLISHED; enrolled students keep access to ARCHIVED courses.

1. Load lesson + section + course + video asset. 404 if missing.
2. Lesson not published or course DRAFT → 404 (admins: allowed in preview mode).
3. If `lesson.isPreview` and course PUBLISHED → allowed (no login needed).
4. Else require session (401), then `EnrollmentService.getActiveAccess(userId, courseId)`: status ACTIVE and (`expiresAt` null or > now). Expired-by-time is treated as EXPIRED even if the job hasn't flipped it yet. → 403 `ENROLLMENT_REQUIRED` / `ENROLLMENT_EXPIRED` / `ENROLLMENT_REVOKED`.
5. Video asset READY → else 409 `VIDEO_NOT_READY`.
6. `provider.createPlaybackAccess()`; response `Cache-Control: no-store`. Return also `resumePositionSeconds`.

## 6. Payments (Razorpay — re-verify details in Phase 8)

### 6.1 Checkout flow

1. `POST /checkout/orders { courseId, couponCode? }` (auth, verified email, CSRF).
2. Service in transaction: load course (PUBLISHED, PUBLIC/UNLISTED), reject if user has ACTIVE enrollment, compute price from DB (`salePricePaise ?? pricePaise`), apply coupon (locks coupon row `SELECT … FOR UPDATE`, checks limits, creates `CouponRedemption` RESERVED), create `Order` PENDING + `OrderItem` snapshot.
3. If total = 0 → fulfil immediately (PAID, enrollment FREE/PURCHASE source), skip Razorpay.
4. Else `razorpay.orders.create({ amount, currency:'INR', receipt: order.orderNumber, notes:{ orderId } })`, store `gatewayOrderId`. Return `{ keyId, gatewayOrderId, amount, currency, prefill }` — never the secret.
5. Checkout.js success handler → `POST /checkout/verify { razorpay_order_id, razorpay_payment_id, razorpay_signature }`.
6. Server: HMAC-SHA256(`order_id|payment_id`, key_secret) constant-time compare; then **fetch the payment from Razorpay API** and check `order_id`, `amount`, `currency`, `status` match. Then `PaymentService.applyGatewayState()`.
7. Webhooks (`payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`, `refund.failed`) verified with `X-Razorpay-Signature` = HMAC-SHA256(rawBody, webhook_secret); deduplicated by `x-razorpay-event-id` in `WebhookEvent`; then the **same** `applyGatewayState()`.
8. Success page polls `GET /checkout/orders/:id` until PAID → shows "Go to course". The page itself grants nothing.

### 6.2 Idempotency & ordering

`applyGatewayState(gatewayPaymentId, gatewayStatus, amount)` runs in one transaction: `SELECT … FOR UPDATE` the Order row → upsert `Payment` by unique `gatewayPaymentId` → apply transition only if legal (forward-only) → if newly PAID: mark order PAID, confirm coupon redemption, create enrollment with `activeKey` unique → on unique violation treat as already enrolled. Running it twice, or webhook before verify, yields the same end state. A later `payment.failed` for a different attempt never downgrades a PAID order.

### 6.3 Payment state machine

| From \ To          | AUTHORIZED | PAID                           | FAILED                | REFUND_PENDING | PARTIALLY_REFUNDED | REFUNDED |
| ------------------ | ---------- | ------------------------------ | --------------------- | -------------- | ------------------ | -------- |
| PENDING            | ✔          | ✔                              | ✔                     |                |                    |          |
| AUTHORIZED         |            | ✔                              | ✔ (auth expired/void) |                |                    |          |
| PAID               |            |                                |                       | ✔              |                    |          |
| REFUND_PENDING     |            |                                |                       |                | ✔                  | ✔        |
| PARTIALLY_REFUNDED |            |                                |                       | ✔              |                    |          |
| FAILED             |            | ✔ (late capture — log + alert) |                       |                |                    |          |

Any other transition is ignored and logged as `payment.illegal_transition`. Order status is derived: PAID if any payment PAID; REFUNDED / PARTIALLY_REFUNDED from refund totals.

### 6.4 Refunds

Admin `POST /admin/payments/:id/refunds { amountPaise, reason, enrollmentAction }` → checks PAID/PARTIALLY_REFUNDED, `amount ≤ captured − refunded − pending`, creates `Refund` PENDING with unique `idempotencyKey`, payment → REFUND_PENDING, calls Razorpay refund API with `receipt`=refund id; stores sanitized response. `refund.processed` webhook / status fetch finalises it and applies enrollment action (default: revoke on full refund). Nothing is ever deleted.

## 7. Other providers

| Interface         | Production impl                                                                | Dev impl                                                                        |
| ----------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `PaymentGateway`  | Razorpay (REST API via `fetch`, no SDK)                                        | `MockPaymentGateway` (tests only; signs with a test secret)                     |
| `EmailProvider`   | SMTP via `nodemailer` — Hostinger Email (D4)                                   | `ConsoleEmailProvider` writes to log, flagged DEV ONLY                          |
| `StorageProvider` | S3-compatible (Cloudflare R2 recommended) via `@aws-sdk/client-s3` + presigner | `LocalDiskStorage` under `apps/api/storage-dev/`, refuses `NODE_ENV=production` |

## 8. Background work without permanent workers

Shared hosting may not allow long-running background processes, so all background work is **idempotent CLI jobs** (`npm run jobs:<job>:dist` in `apps/api`, i.e. `node dist/cli/<job>.js`) triggered by cron (Hostinger hPanel cron, systemd timer, or an external cron calling a secret-protected endpoint as fallback):

| Job                  | Frequency     | Purpose                                                                              |
| -------------------- | ------------- | ------------------------------------------------------------------------------------ |
| `email-outbox`       | every 1–5 min | Send queued notifications, retry with backoff (max 5)                                |
| `expire-enrollments` | hourly        | Flip ACTIVE → EXPIRED where `expiresAt < now` (access check already enforces this)   |
| `expiry-reminders`   | daily         | 7-day / 1-day reminder emails                                                        |
| `video-status-sync`  | every 10 min  | Poll PROCESSING Cloudflare assets (webhook fallback)                                 |
| `reconcile-payments` | every 30 min  | Fetch Razorpay state for PENDING orders > 15 min old; cancel stale unpaid orders     |
| `cleanup`            | daily         | Delete expired sessions/tokens, stale PENDING orders → CANCELLED (kept, not deleted) |

Auth emails (verify, password reset, device reset) are sent in the request, so they work even if cron is delayed. They carry one-time links, which the outbox must never store, so a failed send is not retried: the row is FAILED and the user asks for a new link (`SECRET_TEMPLATES` in `email-templates.ts`).

## 9. Hosting decision matrix (Hostinger — plan unknown)

| Plan type                                                       | Node/Express?                                                                                                                                                                            | Verdict                                                                                                                                               |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **KVM VPS**                                                     | Yes, full control (Node LTS, PM2/systemd, Nginx, MySQL, cron, TLS via Certbot)                                                                                                           | **Recommended.** Everything in this design works.                                                                                                     |
| Business / Cloud web hosting with hPanel "Node.js apps" feature | Hostinger has offered managed Node.js app hosting on some plans; exact Node versions, process limits, filesystem persistence, build steps and cron access **must be verified in hPanel** | Possibly workable for same-origin topology; verify before Phase 12.                                                                                   |
| Single / Premium shared hosting                                 | Typically static/PHP only                                                                                                                                                                | Not sufficient for the API. Alternative: static SPA on Hostinger + API on a Node host (VPS or PaaS) at `api.<domain>`, MySQL on Hostinger or managed. |

We will **not** replace Node with PHP. Final choice is recorded in DEPLOYMENT.md once the plan is inspected.

## 10. SEO

- Clean URLs: `/courses/:slug`, `/p/:pageSlug`.
- Express serves `index.html` with server-injected `<title>`, meta description, canonical, Open Graph tags for `/`, `/courses`, `/courses/:slug`, policy pages (values from DB, HTML-escaped). Body is still the SPA. This gives correct link previews and indexable metadata without a full SSR framework. Full prerender/SSR can be added later if search ranking needs it.
- `/sitemap.xml` (published public courses + static pages only), `/robots.txt` (disallow `/dashboard`, `/admin`, `/api`).
- Route-level `React.lazy` splitting; admin bundle separate from public bundle.
- Images: thumbnails uploaded through the API (PNG/JPEG/WebP ≤ 5 MB, checked by magic bytes, name and MIME type; > 50 MP refused) and re-encoded with **`sharp`** (decided in Phase 5: prebuilt binaries for Linux/Windows, fast, no system ImageMagick) to WebP at 320/640/1280 px (quality 80, EXIF orientation applied, metadata stripped). Each upload gets a fresh generated key, so `/api/v1/media/…` responses are immutable and long-cached. Served with `srcset`, `loading="lazy"`. If the production host cannot run `sharp`'s native binary (D1), resizing moves to upload time on a build machine or to the image CDN.

## 11. Caching

- Public GETs (course list/detail, page content): `Cache-Control: public, max-age=60, stale-while-revalidate=300`, but **only when the response is not user-specific**. Course detail's ownership flag comes from a separate authenticated call (`GET /me/courses/:id/access`) so the public response remains cacheable.
- Everything authenticated: `Cache-Control: no-store` + `Vary: Cookie`.

## 12. Observability

`pino` JSON logs with `requestId` (from `X-Request-Id` or generated), redaction paths for `password`, `token`, `authorization`, `cookie`, `razorpay_signature`, secrets. `GET /api/v1/health` → `{ status:"ok" }`; `GET /api/v1/health/ready` checks DB (`SELECT 1`) and returns only ok/fail. Monitoring strategy in DEPLOYMENT.md.

## 13. Key version decisions (finalise in Phase 3)

Checked on 2026-10-26 via `npm view`: React 19.3, Vite 8.3, Tailwind 4.3, React Router 8.5, TanStack Query 5.104, Zod 4.6, Express 5.3, Vitest 5.0, Playwright 1.64.

- **Prisma:** npm `latest` currently points to `8.0.0-rc.27` (a release candidate). We will pin the newest **stable 7.x** with the MariaDB/MySQL driver adapter (`@prisma/adapter-mariadb` 7.10.1), not the RC.
- **TypeScript:** 7.0.2 is latest. We will use it only if `typescript-eslint` officially supports it at install time; otherwise pin the latest 5.9.x.
- **Node runtime target:** an LTS line that the chosen host also supports. `engines` in the root package.json is `^22.22.2 || ^24.15.0 || ^26.0.0` (the strictest dependency range, jsdom's; Prisma 7 and Vitest 5 reject the odd releases), and `@types/node` follows the oldest line (22), so Node 24-only APIs do not typecheck. Production: Node 24 or 26 LTS.
