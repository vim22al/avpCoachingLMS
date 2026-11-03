// Mirrors the Prisma enums in apps/api/prisma/schema.prisma.
// Kept here so the web app can use them without depending on the Prisma client.

export const ROLES = ['ADMIN', 'STUDENT'] as const;
export type Role = (typeof ROLES)[number];

export const USER_STATUSES = ['ACTIVE', 'SUSPENDED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const COURSE_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type CourseStatus = (typeof COURSE_STATUSES)[number];

export const COURSE_VISIBILITIES = ['PUBLIC', 'UNLISTED'] as const;
export type CourseVisibility = (typeof COURSE_VISIBILITIES)[number];

export const ACCESS_POLICIES = ['LIFETIME', 'DAYS_AFTER_ENROLLMENT', 'FIXED_DATE'] as const;
export type AccessPolicy = (typeof ACCESS_POLICIES)[number];

export const LESSON_TYPES = ['VIDEO', 'TEXT'] as const;
export type LessonType = (typeof LESSON_TYPES)[number];

export const VIDEO_PROVIDERS = ['CLOUDFLARE_STREAM', 'YOUTUBE'] as const;
export type VideoProvider = (typeof VIDEO_PROVIDERS)[number];

export const VIDEO_STATUSES = ['PENDING_UPLOAD', 'PROCESSING', 'READY', 'ERROR'] as const;
export type VideoStatus = (typeof VIDEO_STATUSES)[number];

export const ENROLLMENT_STATUSES = ['ACTIVE', 'EXPIRED', 'REVOKED'] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number];

export const PAYMENT_STATUSES = [
  'PENDING',
  'AUTHORIZED',
  'PAID',
  'FAILED',
  'REFUND_PENDING',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const ORDER_STATUSES = [
  'PENDING',
  'PAID',
  'FAILED',
  'CANCELLED',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ENROLLMENT_SOURCES = ['PURCHASE', 'FREE', 'MANUAL'] as const;
export type EnrollmentSource = (typeof ENROLLMENT_SOURCES)[number];

export const RESOURCE_KINDS = ['PDF', 'NOTES', 'IMAGE', 'ASSIGNMENT'] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

export const TICKET_STATUSES = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
