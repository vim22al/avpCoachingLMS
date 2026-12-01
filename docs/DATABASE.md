# Database Design

Status: Draft v0.1 (proposed — becomes `apps/api/prisma/schema.prisma` in Phase 3) · Engine: MySQL 8.0+/8.4 LTS, InnoDB, `utf8mb4_0900_ai_ci`

## 1. Conventions

- Primary keys: `String @id @default(uuid(7))` (time-ordered UUIDv7 → good index locality), stored as `CHAR(36)`. IDs are opaque but **never** used as authorization.
- Human-facing numbers: `Order.orderNumber` (`ORD-2026-7F3K9QX2`: random, so orders cannot be guessed or counted), `Certificate.certificateNumber` (random, unguessable).
- Timestamps: `DateTime @db.DateTime(3)` in UTC; `createdAt @default(now())`, `updatedAt @updatedAt`.
- Money: `Int` **paise** (max ≈ ₹2.1 crore per value — ample for course prices). Aggregations done in SQL and returned as strings/BigInt-safe numbers. Never floats.
- Soft lifecycle instead of deletes for anything referenced by financial or learning history (`status`, `archivedAt`).
- Delete policy written explicitly on every relation (`onDelete: Restrict | Cascade | SetNull`).
- **Partial unique workaround**: MySQL has no partial unique indexes, so "one ACTIVE enrollment per user+course" uses a nullable `activeKey String? @unique` set to `"{userId}:{courseId}"` while ACTIVE and `NULL` otherwise (MySQL allows many NULLs in a unique index). Same pattern for active certificates.
- Ordered children (`position Int`) are indexed but **not** unique, because MySQL has no deferrable constraints and swap-reorders inside a transaction would collide; the service validates and rewrites positions 0..n-1 atomically.

## 2. Enums

```prisma
enum Role              { ADMIN STUDENT }
enum UserStatus        { ACTIVE SUSPENDED }
enum CourseStatus      { DRAFT PUBLISHED ARCHIVED }
enum CourseVisibility  { PUBLIC UNLISTED }
enum AccessPolicy      { LIFETIME DAYS_AFTER_ENROLLMENT FIXED_DATE }
enum LessonType        { VIDEO TEXT }
enum VideoProviderName { CLOUDFLARE_STREAM YOUTUBE }
enum VideoStatus       { PENDING_UPLOAD PROCESSING READY ERROR }
enum ResourceKind      { PDF NOTES IMAGE ASSIGNMENT }
enum EnrollmentStatus  { ACTIVE EXPIRED REVOKED }
enum EnrollmentSource  { PURCHASE FREE MANUAL }
enum OrderStatus       { PENDING PAID FAILED CANCELLED PARTIALLY_REFUNDED REFUNDED }
enum PaymentStatus     { PENDING AUTHORIZED PAID FAILED REFUND_PENDING PARTIALLY_REFUNDED REFUNDED }
enum RefundStatus      { PENDING PROCESSED FAILED }
enum CouponType        { PERCENT FIXED }
enum RedemptionStatus  { RESERVED CONFIRMED RELEASED }
enum NotificationStatus{ QUEUED SENDING SENT FAILED }
enum TicketStatus      { OPEN IN_PROGRESS RESOLVED CLOSED }
enum WebhookProvider   { RAZORPAY CLOUDFLARE_STREAM }
enum WebhookStatus     { RECEIVED PROCESSED IGNORED FAILED }
```

## 3. Proposed schema

```prisma
// ───────────── Identity ─────────────
model User {
  id              String     @id @default(uuid(7))
  email           String     @unique @db.VarChar(254)   // stored lower-cased
  passwordHash    String     @db.VarChar(255)
  name            String     @db.VarChar(120)
  phone           String?    @db.VarChar(20)
  role            Role       @default(STUDENT)
  status          UserStatus @default(ACTIVE)
  emailVerifiedAt DateTime?
  lastLoginAt     DateTime?
  createdAt       DateTime   @default(now())
  updatedAt       DateTime   @updatedAt

  sessions        UserSession[]
  devices         UserDevice[]
  enrollments     Enrollment[]
  progress        LessonProgress[]
  orders          Order[]
  // …tokens, redemptions, attempts, certificates, tickets, notifications
  @@index([role, status, createdAt])
  @@index([name])
}

model UserDevice {
  id          String    @id @default(uuid(7))
  userId      String
  user        User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  keyHash     String    @unique @db.Char(64)      // sha256 of device cookie
  label       String    @db.VarChar(100)          // "Chrome on Windows" from UA, display only
  firstSeenAt DateTime  @default(now())
  lastSeenAt  DateTime  @default(now())
  revokedAt   DateTime?
  sessions    UserSession[]
  @@index([userId, revokedAt])
}

model UserSession {
  id            String     @id @default(uuid(7))
  userId        String
  user          User       @relation(fields: [userId], references: [id], onDelete: Cascade)
  deviceId      String?
  device        UserDevice? @relation(fields: [deviceId], references: [id], onDelete: SetNull)
  tokenHash     String     @unique @db.Char(64)
  csrfSecret    String     @db.Char(64)
  ipAddress     String?    @db.VarChar(45)
  userAgent     String?    @db.VarChar(255)
  createdAt     DateTime   @default(now())
  lastSeenAt    DateTime   @default(now())
  idleExpiresAt DateTime
  expiresAt     DateTime                         // absolute
  revokedAt     DateTime?
  revokedReason String?    @db.VarChar(50)       // LOGOUT | USER_REVOKED | ADMIN_REVOKED | PASSWORD_RESET | SUSPENDED
  @@index([userId, revokedAt, expiresAt])
}

model PasswordResetToken {
  id        String    @id @default(uuid(7))
  userId    String
  user      User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  tokenHash String    @unique @db.Char(64)
  expiresAt DateTime                               // 30 min
  usedAt    DateTime?
  createdAt DateTime  @default(now())
  @@index([userId, createdAt])
}

model EmailVerificationToken { /* same shape as PasswordResetToken, 24 h expiry */ }

// ───────────── Catalogue ─────────────
model Course {
  id                    String           @id @default(uuid(7))
  slug                  String           @unique @db.VarChar(160)
  title                 String           @db.VarChar(200)
  subtitle              String?          @db.VarChar(300)
  shortDescription      String           @db.VarChar(500)
  descriptionHtml       String           @db.MediumText       // sanitized on write
  thumbnailKey          String?          @db.VarChar(255)
  status                CourseStatus     @default(DRAFT)
  visibility            CourseVisibility @default(PUBLIC)
  pricePaise            Int              @default(0)
  salePricePaise        Int?
  currency              String           @default("INR") @db.Char(3)
  accessPolicy          AccessPolicy     @default(LIFETIME)
  accessDays            Int?
  accessEndsAt          DateTime?
  allowRepurchase       Boolean          @default(true)
  learningOutcomes      Json             // string[]
  requirements          Json             // string[]
  targetAudience        Json             // string[]
  faqs                  Json             // {q,a}[]
  seoTitle              String?          @db.VarChar(70)
  seoDescription        String?          @db.VarChar(170)
  isFeatured            Boolean          @default(false)
  featuredPosition      Int?
  publishedAt           DateTime?
  archivedAt            DateTime?
  createdAt             DateTime         @default(now())
  updatedAt             DateTime         @updatedAt
  sections              CourseSection[]
  lessons               Lesson[]
  categories            CourseCategoryAssignment[]
  enrollments           Enrollment[]
  orderItems            OrderItem[]
  @@index([status, visibility, publishedAt])
  @@index([isFeatured, featuredPosition])
  @@fulltext([title, shortDescription])        // MySQL FULLTEXT for course search
}

model CourseCategory {
  id        String @id @default(uuid(7))
  name      String @db.VarChar(80)
  slug      String @unique @db.VarChar(80)
  position  Int    @default(0)
  courses   CourseCategoryAssignment[]
}

model CourseCategoryAssignment {
  courseId   String
  categoryId String
  course     Course         @relation(fields: [courseId], references: [id], onDelete: Cascade)
  category   CourseCategory @relation(fields: [categoryId], references: [id], onDelete: Restrict)
  @@id([courseId, categoryId])
  @@index([categoryId])
}

model CourseSection {
  id        String   @id @default(uuid(7))
  courseId  String
  course    Course   @relation(fields: [courseId], references: [id], onDelete: Restrict)
  title     String   @db.VarChar(200)
  position  Int
  lessons   Lesson[]
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  @@index([courseId, position])
}

model Lesson {
  id                        String     @id @default(uuid(7))
  courseId                  String     // denormalised; service guarantees == section.courseId
  sectionId                 String
  course                    Course     @relation(fields: [courseId], references: [id], onDelete: Restrict)
  section                   CourseSection @relation(fields: [sectionId], references: [id], onDelete: Restrict)
  title                     String     @db.VarChar(200)
  descriptionHtml           String?    @db.MediumText
  type                      LessonType @default(VIDEO)
  position                  Int
  isPreview                 Boolean    @default(false)
  isPublished               Boolean    @default(false)
  videoAssetId              String?
  videoAsset                VideoAsset? @relation(fields: [videoAssetId], references: [id], onDelete: SetNull)
  youtubeRiskAcknowledgedAt DateTime?
  archivedAt                DateTime?  // soft delete when progress exists
  createdAt                 DateTime   @default(now())
  updatedAt                 DateTime   @updatedAt
  resources                 LessonResource[]
  progress                  LessonProgress[]
  quiz                      Quiz?
  @@index([sectionId, position])
  @@index([courseId, isPublished])
}

model VideoAsset {
  id                String            @id @default(uuid(7))
  provider          VideoProviderName
  providerVideoId   String            @db.VarChar(64)
  title             String            @db.VarChar(200)
  status            VideoStatus       @default(PENDING_UPLOAD)
  durationSeconds   Int?
  thumbnailUrl      String?           @db.VarChar(500)
  requireSignedUrls Boolean           @default(true)
  errorReason       String?           @db.VarChar(255)
  uploadExpiresAt   DateTime?
  readyAt           DateTime?
  createdById       String
  createdBy         User              @relation(fields: [createdById], references: [id], onDelete: Restrict)
  createdAt         DateTime          @default(now())
  updatedAt         DateTime          @updatedAt
  lessons           Lesson[]
  @@unique([provider, providerVideoId])
  @@index([status])
}

model LessonResource {
  id               String       @id @default(uuid(7))
  lessonId         String
  lesson           Lesson       @relation(fields: [lessonId], references: [id], onDelete: Restrict)
  title            String       @db.VarChar(200)
  kind             ResourceKind
  storageKey       String       @unique @db.VarChar(255)   // server-generated: resources/{courseId}/{uuid}.{ext}
  originalFilename String       @db.VarChar(255)            // sanitized, display only
  mimeType         String       @db.VarChar(100)            // detected from magic bytes
  sizeBytes        Int
  isDownloadable   Boolean      @default(true)
  position         Int          @default(0)
  createdAt        DateTime     @default(now())
  @@index([lessonId, position])
}

// ───────────── Learning ─────────────
model Enrollment {
  id            String           @id @default(uuid(7))
  userId        String
  courseId      String
  orderId       String?
  user          User             @relation(fields: [userId], references: [id], onDelete: Restrict)
  course        Course           @relation(fields: [courseId], references: [id], onDelete: Restrict)
  order         Order?           @relation(fields: [orderId], references: [id], onDelete: Restrict)
  source        EnrollmentSource
  status        EnrollmentStatus @default(ACTIVE)
  activeKey     String?          @unique @db.VarChar(80)   // "{userId}:{courseId}" while ACTIVE
  enrolledAt    DateTime         @default(now())
  expiresAt     DateTime?
  revokedAt     DateTime?
  revokedReason String?          @db.VarChar(255)
  manualReason  String?          @db.VarChar(255)
  grantedById   String?          // admin for MANUAL / revoke actor recorded in AuditLog
  createdAt     DateTime         @default(now())
  updatedAt     DateTime         @updatedAt
  @@index([userId, status])
  @@index([courseId, status])
  @@index([status, expiresAt])
}

model LessonProgress {
  id                 String    @id @default(uuid(7))
  userId             String
  lessonId           String
  user               User      @relation(fields: [userId], references: [id], onDelete: Restrict)
  lesson             Lesson    @relation(fields: [lessonId], references: [id], onDelete: Restrict)
  positionSeconds    Int       @default(0)
  furthestSeconds    Int       @default(0)
  watchedSeconds     Int       @default(0)    // server-credited, capped
  lastHeartbeatAt    DateTime?
  completed          Boolean   @default(false)
  completedAt        DateTime?
  createdAt          DateTime  @default(now())
  updatedAt          DateTime  @updatedAt
  @@unique([userId, lessonId])
  @@index([userId, updatedAt])
}

// ───────────── Commerce ─────────────
model Order {
  id             String      @id @default(uuid(7))
  orderNumber    String      @unique @db.VarChar(30)
  userId         String
  user           User        @relation(fields: [userId], references: [id], onDelete: Restrict)
  status         OrderStatus @default(PENDING)
  subtotalPaise  Int
  discountPaise  Int         @default(0)
  totalPaise     Int
  currency       String      @default("INR") @db.Char(3)
  couponId       String?
  coupon         Coupon?     @relation(fields: [couponId], references: [id], onDelete: Restrict)
  gatewayOrderId String?     @unique @db.VarChar(64)   // Razorpay order_id
  paidAt         DateTime?
  createdAt      DateTime    @default(now())
  updatedAt      DateTime    @updatedAt
  items          OrderItem[]
  payments       Payment[]
  enrollments    Enrollment[]
  redemption     CouponRedemption?
  @@index([userId, createdAt])
  @@index([status, createdAt])
}

model OrderItem {
  id                 String @id @default(uuid(7))
  orderId            String
  courseId           String
  order              Order  @relation(fields: [orderId], references: [id], onDelete: Restrict)
  course             Course @relation(fields: [courseId], references: [id], onDelete: Restrict)
  courseTitleSnapshot String @db.VarChar(200)
  unitPricePaise     Int
  discountPaise      Int    @default(0)
  finalPricePaise    Int
  @@index([courseId])
  @@index([orderId])
}

model Payment {
  id                  String        @id @default(uuid(7))
  orderId             String
  order               Order         @relation(fields: [orderId], references: [id], onDelete: Restrict)
  gateway             String        @default("RAZORPAY") @db.VarChar(20)
  gatewayPaymentId    String        @unique @db.VarChar(64)
  status              PaymentStatus @default(PENDING)
  amountPaise         Int
  amountRefundedPaise Int           @default(0)
  currency            String        @db.Char(3)
  method              String?       @db.VarChar(30)    // upi | card | netbanking | wallet
  errorCode           String?       @db.VarChar(100)
  errorDescription    String?       @db.VarChar(255)
  signatureVerifiedAt DateTime?
  webhookConfirmedAt  DateTime?
  capturedAt          DateTime?
  createdAt           DateTime      @default(now())
  updatedAt           DateTime      @updatedAt
  refunds             Refund[]
  @@index([orderId])
  @@index([status, createdAt])
}

model Refund {
  id              String       @id @default(uuid(7))
  paymentId       String
  payment         Payment      @relation(fields: [paymentId], references: [id], onDelete: Restrict)
  gatewayRefundId String?      @unique @db.VarChar(64)
  idempotencyKey  String       @unique @db.VarChar(64)
  amountPaise     Int
  status          RefundStatus @default(PENDING)
  reason          String       @db.VarChar(255)
  revokeEnrollment Boolean
  gatewayResponse Json?        // sanitized subset: id, status, amount, speed, created_at
  requestedById   String
  requestedBy     User         @relation(fields: [requestedById], references: [id], onDelete: Restrict)
  processedAt     DateTime?
  createdAt       DateTime     @default(now())
  updatedAt       DateTime     @updatedAt
  @@index([paymentId])
  @@index([status, processedAt])
}

model Coupon {
  id                 String     @id @default(uuid(7))
  code               String     @unique @db.VarChar(40)   // upper-cased
  type               CouponType
  percentOff         Int?       // 1–100
  amountOffPaise     Int?
  maxDiscountPaise   Int?
  minOrderPaise      Int        @default(0)
  startsAt           DateTime?
  expiresAt          DateTime?
  maxRedemptions     Int?
  perUserLimit       Int        @default(1)
  redeemedCount      Int        @default(0)   // CONFIRMED + RESERVED, maintained in tx
  appliesToAllCourses Boolean   @default(true)
  isActive           Boolean    @default(true)
  createdAt          DateTime   @default(now())
  updatedAt          DateTime   @updatedAt
  courses            CouponCourse[]
  redemptions        CouponRedemption[]
}

model CouponCourse {               // course restrictions (added beyond the brief's list; required for "course-specific restrictions")
  couponId String
  courseId String
  coupon   Coupon @relation(fields: [couponId], references: [id], onDelete: Cascade)
  course   Course @relation(fields: [courseId], references: [id], onDelete: Restrict)
  @@id([couponId, courseId])
}

model CouponRedemption {
  id            String           @id @default(uuid(7))
  couponId      String
  userId        String
  orderId       String           @unique
  coupon        Coupon           @relation(fields: [couponId], references: [id], onDelete: Restrict)
  user          User             @relation(fields: [userId], references: [id], onDelete: Restrict)
  order         Order            @relation(fields: [orderId], references: [id], onDelete: Restrict)
  status        RedemptionStatus @default(RESERVED)
  discountPaise Int
  createdAt     DateTime         @default(now())
  updatedAt     DateTime         @updatedAt
  @@index([couponId, userId, status])
}

// ───────────── Quizzes & certificates (feature-flagged) ─────────────
model Quiz         { id String @id; lessonId String @unique (Cascade); title; passingPercent Int; maxAttempts Int?; isPublished Boolean; questions QuizQuestion[]; attempts QuizAttempt[] }
model QuizQuestion { id; quizId (Cascade); prompt Text; position Int; options QuizOption[]; @@index([quizId, position]) }
model QuizOption   { id; questionId (Cascade); text; isCorrect Boolean; position Int }   // isCorrect never in student projections
model QuizAttempt  { id; quizId (Restrict); userId (Restrict); attemptNumber Int; startedAt; submittedAt?; scorePercent Int?; passed Boolean?; @@unique([quizId, userId, attemptNumber]) }
model QuizAnswer   { id; attemptId (Cascade); questionId (Restrict); optionId (Restrict); isCorrect Boolean; @@unique([attemptId, questionId]) }
model Certificate  { id; certificateNumber String @unique; userId (Restrict); courseId (Restrict); activeKey String? @unique; issuedAt; revokedAt?; revokedReason?; revokedById? }

// ───────────── Content, support, ops ─────────────
model SiteSetting  { key String @id @db.VarChar(80); value Json; updatedById String?; updatedAt DateTime @updatedAt }
model PageContent  { id; slug String @unique;   // home | about | contact | privacy | terms | refund | support
                     title; bodyHtml MediumText?; blocks Json?; seoTitle?; seoDescription?; isPublished Boolean; updatedById?; updatedAt }
model Testimonial  { id; authorName; authorTitle?; quote Text; avatarKey?; rating Int?; courseId? (SetNull); isPublished Boolean; position Int }
model SupportTicket        { id; userId? (Restrict); email; name; subject; category; status TicketStatus; createdAt; updatedAt; messages SupportTicketMessage[]; @@index([status, createdAt]) @@index([userId, createdAt]) }
model SupportTicketMessage { id; ticketId (Cascade); authorId? (Restrict); isFromAdmin Boolean; body Text; createdAt }   // added for replies
model Notification { id; userId? (Restrict); channel String; template String; subject; payload Json /* never raw tokens */; status NotificationStatus; attempts Int; lastError?; sendAfter DateTime; sentAt?; providerMessageId?; @@index([status, sendAfter]) }
model AuditLog     { id; actorUserId? (SetNull); action String; entityType String; entityId String?; metadata Json?; ipAddress?; requestId?; createdAt; @@index([entityType, entityId]) @@index([actorUserId, createdAt]) @@index([action, createdAt]) }
model WebhookEvent { id; provider WebhookProvider; eventId String; eventType String; status WebhookStatus; attempts Int; error?; payload Json /* sanitized */; receivedAt; processedAt?; @@unique([provider, eventId]) @@index([status, receivedAt]) }
```

(Quiz/content/ops models are shown in shorthand; field types, lengths and delete policies follow the same conventions and will be written out fully in `schema.prisma`.)

## 4. Relationships explained

| Relationship                             | Cardinality                      | On delete                                   | Why                                                                                                                                                                   |
| ---------------------------------------- | -------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User → UserSession                       | 1:N                              | Cascade                                     | Sessions have no historical value; users are suspended, not deleted, in practice.                                                                                     |
| User → UserDevice → UserSession          | 1:N:N                            | Cascade / SetNull                           | Device groups sessions for the device limit; revoking a device revokes its sessions (service).                                                                        |
| User → Password/EmailVerification tokens | 1:N                              | Cascade                                     | Ephemeral.                                                                                                                                                            |
| Course → CourseSection → Lesson          | 1:N:N                            | Restrict                                    | Prevent accidental loss of curriculum that has progress/enrollments; service deletes empty sections and unused lessons explicitly.                                    |
| Lesson.courseId (denormalised)           | N:1                              | Restrict                                    | Fast authorization ("does this lesson belong to course X?") and per-course queries; service keeps it equal to `section.courseId`; moves between courses are rejected. |
| Lesson → VideoAsset                      | N:1                              | SetNull                                     | An asset can be reused/replaced; deleting an asset leaves the lesson unplayable (unpublished by service) rather than deleted.                                         |
| Lesson → LessonResource                  | 1:N                              | Restrict                                    | Storage object must be deleted first (service does both).                                                                                                             |
| Course ↔ CourseCategory                  | M:N via CourseCategoryAssignment | Cascade from course, Restrict from category | Category in use cannot be deleted silently.                                                                                                                           |
| User/Course → Enrollment                 | N:M with history                 | Restrict                                    | Enrollment history is retained forever; `activeKey` enforces one ACTIVE per pair.                                                                                     |
| Order → Enrollment                       | 1:N (0..1 in practice)           | Restrict                                    | Traceability purchase → access.                                                                                                                                       |
| User/Lesson → LessonProgress             | unique pair                      | Restrict                                    | One row per student+lesson; never deleted on expiry.                                                                                                                  |
| User → Order → OrderItem → Course        | 1:N:N                            | Restrict everywhere                         | **Financial history is never cascade-deleted.** OrderItem snapshots title and price.                                                                                  |
| Order → Payment                          | 1:N                              | Restrict                                    | Multiple Razorpay attempts per order (failed then succeeded).                                                                                                         |
| Payment → Refund                         | 1:N                              | Restrict                                    | Partial refunds; audit trail.                                                                                                                                         |
| Coupon → CouponRedemption ← Order (1:1)  |                                  | Restrict                                    | One redemption per order; usage counting per user.                                                                                                                    |
| Coupon ↔ Course                          | M:N via CouponCourse             | Cascade from coupon                         | Course restrictions.                                                                                                                                                  |
| Lesson → Quiz → Question → Option        | 1:0..1:N:N                       | Cascade inside quiz                         | Quiz content is a unit; attempts Restrict so history survives.                                                                                                        |
| User/Course → Certificate                | N:M                              | Restrict                                    | `activeKey` = one valid certificate per user+course; revocation keeps the row.                                                                                        |
| User → AuditLog                          | 1:N                              | SetNull                                     | Audit rows outlive any account.                                                                                                                                       |
| WebhookEvent (provider, eventId)         | unique                           | —                                           | Idempotent processing of duplicate deliveries.                                                                                                                        |

## 5. Integrity rules enforced in services (not expressible in MySQL/Prisma)

- `salePricePaise < pricePaise` and both ≥ 0 (also MySQL `CHECK` constraints added via raw SQL in the migration).
- `accessDays` required iff `accessPolicy = DAYS_AFTER_ENROLLMENT`; `accessEndsAt` iff `FIXED_DATE`.
- `Lesson.courseId = CourseSection.courseId`.
- Coupon: exactly one of `percentOff` / `amountOffPaise` per type.
- `Payment.amountRefundedPaise ≤ amountPaise`.
- Position sequences contiguous after each reorder.

## 6. Indexing & search notes

- Course search matches `title` and `shortDescription` with `LIKE '%text%'` (wildcards in the query are escaped; `catalogue.service.ts`). That reads every published course, which is fine for a catalogue of hundreds. The `FULLTEXT(title, shortDescription)` index exists but is not used yet: switch to `MATCH … AGAINST` in natural-language mode (keeping `LIKE` for words shorter than the FULLTEXT minimum) once the catalogue grows.
- Student search: `email` unique index (prefix match) + `name` index.
- Reports aggregate with indexed `(status, createdAt)` / `(status, processedAt)`.

## 7. Migrations & seed

- `prisma migrate dev` locally, `prisma migrate deploy` in production (never `migrate reset` or `db push` against production).
- `seed.ts` (`npx prisma db seed`; refuses `NODE_ENV=production`): default `SiteSetting` rows, empty unpublished policy pages and the starter categories, all upserted. It creates no users, courses or orders.
- `npm run admin:create -- --email … ` CLI: prompts for password interactively (never in shell history/env), creates the ADMIN, writes AuditLog.
- There is no production seed: a fresh production database starts with `migrate deploy` and `admin:create`; settings fall back to their built-in defaults until an admin saves them, and pages and categories are created in the admin area.
