# Testing Strategy

Status: Draft v0.1

## 1. Layers & tools

| Layer              | Tool                                            | Scope                                                                                                                                  | DB                                                              |
| ------------------ | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Unit               | Vitest                                          | Pure logic: pricing/coupons, payment state machine, progress crediting, YouTube ID parser, sanitizer config, access rules, Zod schemas | none                                                            |
| API integration    | Vitest + Supertest                              | Real Express app + real MySQL test database (Docker), mock providers                                                                   | `lms_test`; each file uses unique data and deletes its own rows |
| Frontend component | Vitest + React Testing Library (jsdom)          | Forms, validation messages, loading/empty/error states, player controls                                                                | MSW-style fetch mocks                                           |
| End-to-end         | Playwright                                      | Full browser flows against built app + test DB + mock Razorpay/Stream                                                                  | seeded                                                          |
| Manual / staging   | Real Cloudflare Stream & Razorpay **test mode** | Provider integration verification (cannot be automated without credentials)                                                            | staging DB                                                      |

Mock providers (`MockVideoProvider`, `MockPaymentGateway`, `ConsoleEmailProvider`) are selectable only when `NODE_ENV !== 'production'`. No live financial transactions in automated tests.

## 2. Required test cases (from the brief)

**Auth:** registration; duplicate email; login; logout; invalid password (generic error); password reset (token single-use, expiry, all sessions revoked); admin authorization (every `/admin` route rejects anonymous and students — enumerated automatically); session idle & absolute expiry; CSRF missing/invalid rejected; `role` in register body rejected; rate limit triggers; device limit reached / recovered.

**Courses:** create; update; publish (rule violations → 409); unpublish; visibility (DRAFT/ARCHIVED hidden from public list and detail; UNLISTED hidden from list but reachable by slug); section & lesson reorder (foreign IDs rejected, positions contiguous); lesson cannot be moved to another course; delete blocked with financial history.

**Enrollment:** purchase enrollment; duplicate prevention (concurrent double-call test); expired; revoked; manual with reason; free course; archived course remains accessible to enrollees.

**Video:** anonymous playback of paid lesson denied; non-enrolled denied; enrolled allowed; expired denied; revoked denied; PROCESSING video → 409; invalid YouTube IDs/URLs rejected (table-driven incl. `javascript:`, foreign hosts, 10/12-char IDs); public course response contains no `videoAsset`, `providerVideoId`, `storageKey` (deep key scan); Stream webhook bad signature/old timestamp rejected.

**Payments:** correct signature accepted; invalid signature rejected; amount/order mismatch on fetched payment rejected; duplicate webhook processed once; webhook-before-verify and verify-before-webhook converge to same state; `payment.failed` after PAID doesn't downgrade; payment failure recorded; refund full/partial, over-refund rejected, duplicate refund (same idempotency key) rejected; enrollment created exactly once; coupon limits under concurrency.

**Progress:** throttling; position > duration rejected/clamped; credited time capped by wall clock; completion at threshold; course % recalculated after lesson unpublish.

**Student isolation:** student B cannot read A's profile, orders, order status, progress (read/write), sessions, resources, playback, quiz attempts — each returns 404.

**Security misc:** stack traces absent in prod error responses; `no-store` on authenticated responses; uploaded file with PDF extension but PNG bytes rejected; path-traversal filenames harmless; CSV injection escaped; rich text `<script>`/`onerror` stripped.

## 3. End-to-end scenario (Playwright)

Admin logs in → creates course → section → lesson → attaches test video (mock provider marks READY) → publishes → student registers & verifies (token read from console email provider) → buys course via mock checkout (server verifies mock signature) → enrollment visible → opens lesson → playback authorized → simulated playback heartbeats → reload resumes at saved position → admin sees enrollment and order. Runs at desktop and mobile (Pixel 7) viewports; includes an axe accessibility scan on key pages.

## 4. Commands

```bash
docker compose up -d mysql
npm run test            # unit + integration (all workspaces)
npm run test:e2e        # Playwright
npm run typecheck && npm run lint
```

**How the e2e run is set up** (`apps/web/playwright.config.ts`): Playwright starts its own API on
port 3100 (`npm run e2e:server -w @avp/api`) and its own Vite server on port 5180, so the dev
servers on 3000/5173 can keep running. The API uses its own database, `lms_e2e`: every run
applies the migrations (`prisma migrate deploy` — nothing is wiped), adds the default settings,
the e2e admin (`e2e-admin@example.com`, only in `lms_e2e`) and a device limit of 20, and turns
rate limits off. Tests use unique names, so data piles up between runs; drop `lms_e2e` by hand to
start clean. Mock video, mock payments and the console email provider are used; the API log is
copied to `apps/web/e2e/.output/api.log`, where the tests read verification links.

| Spec                            | What it covers                                                                                                                                                                                     |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `learning-flow.spec.ts`         | The §3 scenario (admin builds and publishes a paid course with a mock video → student registers, verifies, buys with the mock gateway → plays, pauses, reloads and resumes → admin sees the order) |
| `a11y.spec.ts`                  | axe scans (WCAG 2.0/2.1/2.2 A + AA tags) of the public pages and six admin pages                                                                                                                   |
| `auth.spec.ts`, `smoke.spec.ts` | Register/login/logout, health, no horizontal overflow, navigation                                                                                                                                  |

Every spec runs on desktop Chrome and a Pixel 7 viewport, one test at a time.

## 5. Gates

Each phase ends with typecheck, lint, unit + integration green. E2E green before Phase 12. Provider integrations are reported as **"verified"** only after a manual run with real test-mode credentials, with date and steps recorded here.
