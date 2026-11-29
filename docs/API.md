# API Contracts

Status: Draft v0.1 · Base path: `/api/v1` · Format: JSON (UTF-8)

## 1. Conventions

**Auth:** `sid` HttpOnly cookie. Access levels used below:

| Tag        | Meaning                                                                |
| ---------- | ---------------------------------------------------------------------- |
| `public`   | No session needed                                                      |
| `optional` | Works with or without a session (response may differ)                  |
| `student`  | Any authenticated, ACTIVE user                                         |
| `verified` | `student` + email verified                                             |
| `admin`    | Session user has `role = ADMIN` (checked server-side on every request) |
| `webhook`  | No session, no CSRF; signature verification on the raw body            |

**CSRF:** every `POST/PUT/PATCH/DELETE` (except `webhook`) must send `X-CSRF-Token` (from `GET /auth/csrf`). Missing/invalid → `403 CSRF_INVALID`.

**Success envelope:** `{ "data": … }`, lists: `{ "data": [...], "meta": { "page": 1, "pageSize": 20, "total": 134, "totalPages": 7 } }`.

**Error envelope:** `{ "error": { "code": "VALIDATION_ERROR", "message": "Human-readable", "details": [{ "path": "price", "message": "…" }], "requestId": "…" } }`. Never a stack trace.

| HTTP | Typical codes                                                                                                                                                     |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400  | `VALIDATION_ERROR`, `INVALID_COUPON`, `INVALID_YOUTUBE_ID`                                                                                                        |
| 401  | `UNAUTHENTICATED`, `INVALID_CREDENTIALS` (generic), `SESSION_EXPIRED`                                                                                             |
| 403  | `FORBIDDEN`, `CSRF_INVALID`, `EMAIL_NOT_VERIFIED`, `ACCOUNT_SUSPENDED`, `ENROLLMENT_REQUIRED`, `ENROLLMENT_EXPIRED`, `ENROLLMENT_REVOKED`, `DEVICE_LIMIT_REACHED` |
| 404  | `NOT_FOUND` (also used instead of 403 when existence must not leak)                                                                                               |
| 409  | `CONFLICT`, `ALREADY_ENROLLED`, `VIDEO_NOT_READY`, `SECTION_NOT_EMPTY`, `HAS_FINANCIAL_HISTORY`, `ILLEGAL_STATE`, `PUBLISH_REQUIREMENTS_NOT_MET`                  |
| 413  | `PAYLOAD_TOO_LARGE`                                                                                                                                               |
| 429  | `RATE_LIMITED` (+ `Retry-After`)                                                                                                                                  |
| 502  | `PROVIDER_ERROR` (video provider failed or unreachable; safe to retry)                                                                                            |

**Pagination:** `?page=1&pageSize=20` (1 ≤ page ≤ 10 000, 1 ≤ pageSize ≤ 100; out of range → 400), `?sort=field` / `?sort=-field` from a per-endpoint allow-list; unknown sort → 400. A page past the last one returns `data: []` with the real `meta.total` and `totalPages`.

**Money:** always integer paise + `currency`, e.g. `{ "pricePaise": 499900, "currency": "INR" }`.

**Dates:** ISO-8601 UTC strings.

## 2. Health

| Method | Path            | Access | Response                                                                     |
| ------ | --------------- | ------ | ---------------------------------------------------------------------------- |
| GET    | `/health`       | public | `{ status: "ok" }`                                                           |
| GET    | `/health/ready` | public | `{ status: "ok" }` or 503 `{ status: "unavailable" }` (DB check, no details) |

## 3. Auth & account

| Method | Path                         | Access                | Body → Response                                                                                                                                                                        |
| ------ | ---------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/auth/csrf`                 | optional              | → `{ csrfToken }` (anonymous pre-session token for login/register forms)                                                                                                               |
| POST   | `/auth/register`             | public, rate-limited  | `{ name, email, password }` → 201 `{ user }`; sends verification email. Duplicate email → 409 `CONFLICT` (owner decision D8). `name` rejects links, `@`, `<`/`>` and runs of 4+ digits |
| POST   | `/auth/login`                | public, rate-limited  | `{ email, password }` → `{ user }` + new `sid` (regenerated). Errors: `INVALID_CREDENTIALS`, `ACCOUNT_SUSPENDED`, `DEVICE_LIMIT_REACHED { devices:[{label,lastSeenAt}] }`              |
| POST   | `/auth/logout`               | student               | → 204, session revoked, cookie cleared                                                                                                                                                 |
| GET    | `/auth/me`                   | optional              | → `{ user: { id, name, email, role, emailVerified } \| null }`                                                                                                                         |
| POST   | `/auth/verify-email`         | public                | `{ token }` → 204                                                                                                                                                                      |
| POST   | `/auth/resend-verification`  | student, rate-limited | → 204                                                                                                                                                                                  |
| POST   | `/auth/forgot-password`      | public, rate-limited  | `{ email }` → always 204, also when the address is over its hourly quota (nothing is sent then; SECURITY.md §11). 429 only for the caller's IP limit                                   |
| POST   | `/auth/reset-password`       | public, rate-limited  | `{ token, password }` → 204; revokes all sessions, sends "password changed" notice. Bad/used/expired token → 400 `INVALID_TOKEN`                                                       |
| POST   | `/auth/device-reset/request` | public, rate-limited  | `{ email }` → always 204 (quota as for forgot-password); emails one-time "sign out all devices" link                                                                                   |
| POST   | `/auth/device-reset/confirm` | public                | `{ token }` → 204; revokes all devices and sessions of the user. Bad/used/expired token → 400 `INVALID_TOKEN`                                                                          |
| GET    | `/me/profile`                | student               | → `{ user }` (as in `/auth/me`, plus `phone`)                                                                                                                                          |
| PATCH  | `/me/profile`                | student               | `{ name?, phone? }` (strict; `phone: null` or `""` clears) → `{ user }` (with `phone`)                                                                                                 |
| POST   | `/me/password`               | student               | `{ currentPassword, newPassword }` → 204; other sessions revoked, current kept; notice email. Wrong current password → 400 `VALIDATION_ERROR` (`details[0].path = "currentPassword"`)  |
| GET    | `/me/sessions`               | student               | → `[{ id, deviceLabel, ipApprox, createdAt, lastSeenAt, current }]` (live sessions; `ipApprox` is IPv4 /24 `a.b.c.x` or IPv6 /48)                                                      |
| DELETE | `/me/sessions/:sessionId`    | student               | → 204 (only own sessions; otherwise 404)                                                                                                                                               |
| GET    | `/me/devices`                | student               | → `[{ id, label, firstSeenAt, lastSeenAt, activeSessions, current }]` — signed-in devices (≥1 live session), for device-limit management                                               |
| DELETE | `/me/devices/:deviceId`      | student               | → 204 revokes device + its sessions (only own, not yet revoked; otherwise 404)                                                                                                         |

**Emailed links** put the one-time token in the URL fragment, which browsers never send to a server: `{APP_URL}/verify-email#token=…`, `/reset-password#token=…`, `/device-reset#token=…`. The web page reads it, strips it from the address bar and POSTs it as `{ token }`. The verification email greets generically (the address is unproven, so it never contains the registrant-typed name).

**Device limit** (`DEVICE_LIMIT_REACHED`) applies to every role, admins included; recovery is the same (sign out elsewhere, or the device-reset email). Concurrent logins of one user are serialised, so parallel logins from new devices can never exceed the limit.

## 4. Public catalogue & content

| Method | Path                          | Access               | Notes                                                                                                                                                                                                            |
| ------ | ----------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/courses`                    | public               | `?q&category&sort=newest\|price\|-price\|popular&page&pageSize` → card fields only: `id, slug, title, shortDescription, thumbnailUrl, pricePaise, salePricePaise, lessonCount, totalDurationSeconds, categories` |
| GET    | `/courses/:slug`              | public               | PUBLISHED only (UNLISTED reachable by slug, excluded from list/sitemap). Curriculum: sections → lessons `{ id, title, type, durationSeconds, isPreview }`. **No** video IDs, URLs, resource keys.                |
| GET    | `/media/thumbnails/…`         | public               | Course thumbnail variants (WebP, generated keys only; anything else → 404 `no-store`). Long-lived immutable caching; counts against the per-IP flood guard only (SECURITY.md §11)                                |
| GET    | `/categories`                 | public               |                                                                                                                                                                                                                  |
| GET    | `/pages/:slug`                | public               | Sanitized `bodyHtml` / blocks, SEO fields                                                                                                                                                                        |
| GET    | `/site`                       | public               | Public settings: brand, hero, featured course ids, FAQs, footer, contact, social, SEO defaults                                                                                                                   |
| GET    | `/testimonials`               | public               | `?courseId`                                                                                                                                                                                                      |
| POST   | `/leads`                      | public, rate-limited | `{ email, name? }` newsletter capture (stored as Notification-opt-in / lead row — decided Phase 9)                                                                                                               |
| POST   | `/contact`                    | public, rate-limited | `{ name, email, subject, message }` → creates SupportTicket                                                                                                                                                      |
| GET    | `/certificates/:number`       | public               | Verification: `{ valid, studentName, courseTitle, issuedAt, revoked }` (P2)                                                                                                                                      |
| GET    | `/sitemap.xml`, `/robots.txt` | public               | Served at site root, not under `/api/v1`                                                                                                                                                                         |

## 5. Learning (student)

| Method | Path                                    | Access                               | Notes                                                                                                                                                                                                                                                                           |
| ------ | --------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/me/dashboard`                         | student                              | Counts, continue-learning item, recent lessons, recent purchases                                                                                                                                                                                                                |
| GET    | `/me/courses`                           | student                              | Enrollments with progress %, expiry, last lesson                                                                                                                                                                                                                                |
| GET    | `/me/courses/:courseId/access`          | student                              | `{ enrolled, status, expiresAt, canRepurchase }`                                                                                                                                                                                                                                |
| GET    | `/learn/courses/:courseId`              | student (enrolled) or admin preview  | Full published curriculum + per-lesson progress                                                                                                                                                                                                                                 |
| GET    | `/learn/lessons/:lessonId`              | optional                             | Lesson detail (title, description, resources list, prev/next ids). Preview lessons public; others need access.                                                                                                                                                                  |
| POST   | `/learn/lessons/:lessonId/playback`     | optional, 60/min per user (IP: anon) | See ARCHITECTURE §5.3. → `{ provider:"cloudflare", token, iframeUrl, expiresAt }` or `{ provider:"youtube", videoId, embedUrl }` (or `{ provider:"mock", expiresAt }` in development), each plus `{ title, durationSeconds, resumePositionSeconds }`. `Cache-Control: no-store` |
| PUT    | `/learn/lessons/:lessonId/progress`     | student (enrolled)                   | `{ positionSeconds, playing: boolean }` → `{ completed, courseProgressPercent }`. Throttled server-side (≥ 5 s between writes per user+lesson). Also accepted via `sendBeacon` (CSRF token in body for beacon requests).                                                        |
| POST   | `/learn/lessons/:lessonId/complete`     | student (enrolled)                   | TEXT lessons only                                                                                                                                                                                                                                                               |
| GET    | `/learn/resources/:resourceId/download` | student (enrolled) or preview lesson | → 302 to short-lived signed URL (prod) / streamed file (dev)                                                                                                                                                                                                                    |
| POST   | `/learn/courses/:courseId/enroll-free`  | verified                             | Free courses only                                                                                                                                                                                                                                                               |

**Phase 7 additions and decisions**

| Method   | Path                                       | Access             | Notes                                                                                                                                                                                                                           |
| -------- | ------------------------------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST     | `/learn/lessons/:lessonId/progress/beacon` | student (enrolled) | For `navigator.sendBeacon`: `text/plain` JSON `{ positionSeconds, playing, csrfToken }` (≤ 2 KB) → 204. The CSRF token is read from the body only on this exact path, compared in constant time; the Origin check still applies |
| GET      | `/me/orders`                               | student            | Own orders, paginated                                                                                                                                                                                                           |
| GET/POST | `/me/support-tickets`                      | student            | Create limited to 5/hour per user                                                                                                                                                                                               |
| GET      | `/me/support-tickets/:ticketId`            | student (owner)    | Others' tickets → 404                                                                                                                                                                                                           |
| POST     | `/me/support-tickets/:ticketId/messages`   | student (owner)    | 30/hour per user                                                                                                                                                                                                                |
| GET      | `/admin/lessons/:lessonId/resources`       | admin              | List a lesson's resources                                                                                                                                                                                                       |
| GET/POST | `/admin/enrollments`                       | admin              | List / manual enroll (reason required)                                                                                                                                                                                          |
| POST     | `/admin/enrollments/:id/revoke`, `/extend` | admin              | Audit-logged; revoke keeps progress; extend can reactivate EXPIRED, not REVOKED                                                                                                                                                 |

- Progress response includes `recorded: false` when a report came < 5 s after the previous one (not written).
- Crediting: `credited = min(max(0, newPos − prevPos), secondsSincePrevReport × 2, 300)`; watched time ≤ duration; completion at `learning.completionThresholdPercent` (SiteSetting, default 90); never un-completes; the first report only sets a baseline.
- Enrollment errors: 409 `ALREADY_ENROLLED`, 409 `REPURCHASE_NOT_ALLOWED` (access ended and the course does not allow repurchase), 403 `ENROLLMENT_REVOKED` (self-enroll after revoke). Admin manual enrollment ignores the last two.
- Free enrollment creates no Order (source FREE).

## 6. Checkout & orders

| Method | Path                                | Access                 | Notes                                                                                                                             |
| ------ | ----------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/checkout/quote`                   | student                | `{ courseId, couponCode? }` → `{ subtotalPaise, discountPaise, totalPaise, couponApplied }` (no reservation)                      |
| POST   | `/checkout/orders`                  | verified, rate-limited | `{ courseId, couponCode? }` → `{ orderId, status, totalPaise, razorpay?: { keyId, orderId, amount, currency, name, prefill } }`   |
| POST   | `/checkout/verify`                  | student                | `{ orderId, razorpay_order_id, razorpay_payment_id, razorpay_signature }` → `{ orderStatus }`. Order must belong to session user. |
| GET    | `/checkout/orders/:orderId`         | student (owner)        | Status polling for success page                                                                                                   |
| POST   | `/checkout/orders/:orderId/failure` | student (owner)        | Records client-reported failure info for UX only; never changes payment state                                                     |
| GET    | `/me/orders`                        | student                | Paginated purchase history                                                                                                        |

## 7. Webhooks

| Method | Path                          | Notes                                                                                                                                                                          |
| ------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| POST   | `/webhooks/razorpay`          | Raw body; `X-Razorpay-Signature`; dedupe on `x-razorpay-event-id`. Always 200 after durable record (even for ignored events) so Razorpay stops retrying; 400 on bad signature. |
| POST   | `/webhooks/cloudflare-stream` | Raw body; `Webhook-Signature`; dedupe on (video uid + state + time) hash.                                                                                                      |

## 8. Admin (`admin` access; all mutations audit-logged)

**Dashboard & reports**

| Method | Path                               | Notes                                                                                                                  |
| ------ | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| GET    | `/admin/overview`                  | KPIs per PRD §5, `?from&to`; also `paidWithoutEnrollment` (orders that took money but gave no access; not range-bound) |
| GET    | `/admin/reports/revenue`           | `?from&to&groupBy=day\|week\|month`                                                                                    |
| GET    | `/admin/reports/enrollments`       | same params                                                                                                            |
| GET    | `/admin/reports/courses`           | popularity + completion, paginated                                                                                     |
| GET    | `/admin/reports/students/activity` | paginated                                                                                                              |
| GET    | `/admin/reports/refunds`           |                                                                                                                        |
| GET    | `/admin/exports/orders.csv`        | Streams CSV; formula-injection-safe cells                                                                              |

**Students**

| Method | Path                                     | Notes                                                        |
| ------ | ---------------------------------------- | ------------------------------------------------------------ |
| GET    | `/admin/students`                        | `?q&status&page&pageSize&sort`                               |
| GET    | `/admin/students/:userId`                | Profile, enrollments, orders, sessions                       |
| POST   | `/admin/students/:userId/suspend`        | `{ reason }` → revokes sessions                              |
| POST   | `/admin/students/:userId/reactivate`     |                                                              |
| POST   | `/admin/students/:userId/password-reset` | Sends reset email (admin never sees/sets password)           |
| DELETE | `/admin/students/:userId/sessions`       | Revoke all; `/sessions/:sessionId` for one                   |
| POST   | `/admin/enrollments`                     | `{ userId, courseId, reason, expiresAt? }` manual enrollment |
| POST   | `/admin/enrollments/:id/revoke`          | `{ reason }`                                                 |
| POST   | `/admin/enrollments/:id/extend`          | `{ expiresAt \| null }`                                      |
| GET    | `/admin/enrollments`                     | `?courseId&status&q`                                         |

**Courses & curriculum**

| Method                | Path                                       | Notes                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET/POST              | `/admin/courses`                           | list all statuses / create DRAFT                                                                                                                                                                                                                                                                                                                                       |
| GET/PATCH             | `/admin/courses/:courseId`                 | PATCH sends only changed fields. On a PUBLISHED course an edit that adds a publish-rule problem → 409 `PUBLISH_REQUIREMENTS_NOT_MET` (unpublish first); problems it already had, e.g. a FIXED_DATE end date that has since passed, do not block unrelated edits (access fields are re-checked when they change)                                                        |
| POST                  | `/admin/courses/:courseId/publish`         | Validates publish rules → 409 with reasons                                                                                                                                                                                                                                                                                                                             |
| POST                  | `/admin/courses/:courseId/unpublish`       | PUBLISHED or ARCHIVED → DRAFT                                                                                                                                                                                                                                                                                                                                          |
| POST                  | `/admin/courses/:courseId/archive`         |                                                                                                                                                                                                                                                                                                                                                                        |
| DELETE                | `/admin/courses/:courseId`                 | Only DRAFT; any orders, enrollments, certificates or lesson progress → 409 `HAS_FINANCIAL_HISTORY` (archive instead)                                                                                                                                                                                                                                                   |
| POST                  | `/admin/courses/:courseId/thumbnail`       | multipart, image ≤ 5 MB                                                                                                                                                                                                                                                                                                                                                |
| POST                  | `/admin/courses/:courseId/sections`        | `{ title }`                                                                                                                                                                                                                                                                                                                                                            |
| PATCH/DELETE          | `/admin/sections/:sectionId`               | delete only if empty                                                                                                                                                                                                                                                                                                                                                   |
| PUT                   | `/admin/courses/:courseId/sections/order`  | `{ sectionIds: [...] }` — must be exactly this course's sections                                                                                                                                                                                                                                                                                                       |
| POST                  | `/admin/sections/:sectionId/lessons`       | `{ title, type }`                                                                                                                                                                                                                                                                                                                                                      |
| PATCH                 | `/admin/lessons/:lessonId`                 | title, description, isPreview, isPublished, videoAssetId, `acknowledgeYoutubeRisk`. A new video clears the YouTube confirmation. On a PUBLISHED course: removing the last published lesson → 409 `ILLEGAL_STATE`; adding an unconfirmed YouTube lesson to a paid course → 409 `PUBLISH_REQUIREMENTS_NOT_MET` (send `acknowledgeYoutubeRisk: true` in the same request) |
| DELETE                | `/admin/lessons/:lessonId`                 | hard delete if no progress, else archive                                                                                                                                                                                                                                                                                                                               |
| PUT                   | `/admin/sections/:sectionId/lessons/order` | `{ lessonIds: [...] }`; moving between sections: `{ lessonId, targetSectionId, position }` via `POST /admin/lessons/:lessonId/move` — target must be same course                                                                                                                                                                                                       |
| POST                  | `/admin/lessons/:lessonId/resources`       | multipart; type/size validated: images ≤ 5 MB (re-encoded), PDFs up to `RESOURCE_MAX_MB` (default 50); larger → 413 `PAYLOAD_TOO_LARGE`                                                                                                                                                                                                                                |
| DELETE                | `/admin/resources/:resourceId`             |                                                                                                                                                                                                                                                                                                                                                                        |
| GET/POST/PATCH/DELETE | `/admin/categories[/:id]`                  |                                                                                                                                                                                                                                                                                                                                                                        |

**Videos**

| Method | Path                                        | Notes                                                                                                                                                                                                                                        |
| ------ | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/admin/videos`                             | `?page&pageSize&status&provider&q` → `{ data: AdminVideo[], meta }`. Never the Cloudflare uid; YouTube ids are shown                                                                                                                         |
| POST   | `/admin/videos/uploads`                     | `{ title, uploadLengthBytes, maxDurationSeconds? }` → `{ video, uploadUrl, protocol: "tus" \| "mock", expiresAt }`                                                                                                                           |
| POST   | `/admin/videos/youtube`                     | `{ title, urlOrId, durationSeconds? }` → asset (READY). 400 `INVALID_YOUTUBE_ID`; 409 `CONFLICT` if already in the library                                                                                                                   |
| GET    | `/admin/videos/:assetId`                    |                                                                                                                                                                                                                                              |
| PATCH  | `/admin/videos/:assetId`                    | `{ title?, durationSeconds? }` (length only for YouTube)                                                                                                                                                                                     |
| POST   | `/admin/videos/:assetId/refresh`            | Pull status from provider                                                                                                                                                                                                                    |
| POST   | `/admin/videos/:assetId/preview-playback`   | Admin preview of a library video, audit-logged                                                                                                                                                                                               |
| DELETE | `/admin/videos/:assetId`                    | Deletes here and at the provider. 409 `ILLEGAL_STATE` (details = lesson titles) while live lessons use it — the admin chooses another video for them first (changed from "unpublish lessons", so a live course never silently loses a video) |
| POST   | `/admin/lessons/:lessonId/preview-playback` | Admin preview, bypasses publish state and enrollment, audit-logged                                                                                                                                                                           |

Provider failures answer 502 `PROVIDER_ERROR` and change nothing.

**Orders, payments, refunds, coupons**

| Method         | Path                                 | Notes                                                       |
| -------------- | ------------------------------------ | ----------------------------------------------------------- |
| GET            | `/admin/orders`                      | `?q(orderNumber/email/gateway id)&status&from&to`           |
| GET            | `/admin/orders/:orderId`             | items, payments, refunds, redemption                        |
| GET            | `/admin/payments`                    | `?status=FAILED…`                                           |
| POST           | `/admin/payments/:paymentId/refunds` | `{ amountPaise, reason, revokeEnrollment, idempotencyKey }` |
| POST           | `/admin/payments/:paymentId/sync`    | Re-fetch state from Razorpay                                |
| GET/POST/PATCH | `/admin/coupons[/:id]`               | no delete if redeemed; disable instead                      |

**Content, support, settings, audit**

| Method    | Path                                                 | Notes                                                                                                               |
| --------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| GET/PUT   | `/admin/site`                                        | hero, featured courses, FAQs, footer, contact, social, SEO                                                          |
| GET/PUT   | `/admin/pages/:slug`                                 | rich text sanitized server-side                                                                                     |
| CRUD      | `/admin/testimonials`                                |                                                                                                                     |
| POST      | `/admin/media`                                       | images for hero/testimonials                                                                                        |
| GET/PATCH | `/admin/support/tickets[/:id]`, POST `/:id/messages` |                                                                                                                     |
| GET/PATCH | `/admin/settings`                                    | deviceLimit, completionThresholdPercent, refund policy defaults, feature flags (quizzes, certificates, assignments) |
| GET       | `/admin/audit-logs`                                  | paginated                                                                                                           |
| POST      | `/admin/announcements`                               | queue email to all/active students                                                                                  |

## 9. Quizzes & certificates (P2, behind flags)

| Method | Path                                | Access   | Notes                                                         |
| ------ | ----------------------------------- | -------- | ------------------------------------------------------------- |
| GET    | `/learn/lessons/:lessonId/quiz`     | enrolled | Questions + options **without** `isCorrect`                   |
| POST   | `/learn/quizzes/:quizId/attempts`   | enrolled | Start (attempt-limit enforced)                                |
| POST   | `/learn/attempts/:attemptId/submit` | owner    | `{ answers:[{questionId, optionId}] }` → server-graded result |
| GET    | `/me/quiz-attempts`                 | student  |                                                               |
| GET    | `/me/certificates`                  | student  |                                                               |
| CRUD   | `/admin/quizzes…`                   | admin    |                                                               |
| POST   | `/admin/certificates/:id/revoke`    | admin    | `{ reason }`                                                  |

A certificate follows course access (owner decision 2026-11-29): when the student's enrollment is revoked — a refund that removes access, or `POST /admin/enrollments/:id/revoke` — their certificate for that course is revoked in the same transaction (no `revokedBy`, reason "Revoked with the enrollment: …", audit-logged). If they get access again and the course is complete, a new certificate is issued. A certificate an admin revoked through the route above is never re-issued.

Shared Zod request/response schemas live in `packages/shared/src/schemas` and are the single source of truth for both apps.
