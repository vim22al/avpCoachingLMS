import { z } from 'zod';
import {
  ENROLLMENT_SOURCES,
  ENROLLMENT_STATUSES,
  ORDER_STATUSES,
  TICKET_STATUSES,
  USER_STATUSES,
} from '../constants/enums.js';
import { SUPPORT_TICKET_CATEGORIES, supportMessageRequestSchema } from './account.js';
import { idSchema } from './courses.js';
import type { PaginationMeta } from './pagination.js';
import { paginationQuerySchema } from './pagination.js';
import type { AdminOrderListItem } from './payments.js';

// Admin dashboard contracts (docs/API.md §8, docs/PRD.md §4.13 and §5): overview KPIs,
// students, support inbox, settings, leads and the audit log viewer.

const optionalSearch = z
  .string()
  .trim()
  .max(100)
  .optional()
  .transform((value) => value || undefined);

const booleanQuery = z
  .enum(['true', 'false'])
  .optional()
  .transform((value) => (value === undefined ? undefined : value === 'true'));

/**
 * A range bound: an ISO instant with offset (`2026-11-01T00:00:00+05:30`) or a calendar date
 * (`2026-11-01`). Dates are days in India Standard Time (Asia/Kolkata): `from` is that day's
 * 00:00 IST and `to` includes the whole day (it becomes the next day's 00:00 IST, exclusive).
 */
export const rangeBoundSchema = z.union([
  z.iso.date({ message: 'Use a date (YYYY-MM-DD) or an ISO date and time' }),
  z.iso.datetime({ offset: true, message: 'Use a date (YYYY-MM-DD) or an ISO date and time' }),
]);

/** The time zone admin reports use for calendar days (PRD A10). UTC+05:30, no DST. */
export const REPORT_TIME_ZONE = 'Asia/Kolkata';
/** Longest range the overview accepts. */
export const MAX_REPORT_RANGE_DAYS = 731;

const userRefSchema = z.object({ id: z.string(), name: z.string(), email: z.string() });
export type AdminUserRef = z.infer<typeof userRefSchema>;

// ─────────────── Overview (PRD §5) ───────────────

/** GET /admin/overview — default range: the last 30 IST days including today. */
export const adminOverviewQuerySchema = z
  .object({ from: rangeBoundSchema.optional(), to: rangeBoundSchema.optional() })
  .strict();
export type AdminOverviewQuery = z.infer<typeof adminOverviewQuerySchema>;

export interface AdminOverview {
  /** The resolved range: `from` inclusive, `to` exclusive (UTC instants). */
  range: { from: string; to: string; timeZone: typeof REPORT_TIME_ZONE };
  currency: string;
  sales: {
    /** Σ Order.totalPaise of orders created in range, any status (informational). */
    orderValuePaise: number;
    ordersCreated: number;
    /** Σ Payment.amountPaise of payments that reached PAID, by capture time. */
    grossSalesPaise: number;
    capturedPayments: number;
    /** Σ Refund.amountPaise with status PROCESSED, by processed time. */
    refundsPaise: number;
    refundsProcessed: number;
    /** Gross sales − refunds. Before Razorpay fees and GST on fees. */
    netCollectedPaise: number;
    /** Σ Order.discountPaise of orders paid in range (including ones refunded later). */
    discountsGivenPaise: number;
    /** Not computed: fees and settlements are not stored (see the Razorpay dashboard). */
    settlementPaise: null;
  };
  orders: {
    /** Orders with an amount due that were paid in range. */
    paidOrders: number;
    /** Zero-total orders (100 % coupons) completed in range. */
    freeOrders: number;
    /** Payment attempts created in range that failed. */
    failedPayments: number;
    /**
     * Of the orders with an amount due created in range, the percentage paid so far
     * (one decimal). Null when no such orders exist. Not part of PRD §5.
     */
    checkoutConversionPercent: number | null;
  };
  enrollments: {
    newEnrollments: number;
    bySource: Record<(typeof ENROLLMENT_SOURCES)[number], number>;
  };
  students: {
    /** STUDENT accounts created in range. */
    newStudents: number;
    /** Distinct students whose lesson progress changed in range (watched or completed). */
    activeLearners: number;
    /** All STUDENT accounts now (not range-bound). */
    totalStudents: number;
    suspendedStudents: number;
  };
  /** Metrics of PRD §5 that are deliberately not computed. */
  notComputed: string[];
  /**
   * Orders that hold money (PAID or PARTIALLY_REFUNDED) but never produced an enrollment: the
   * student paid and got no access from that order — e.g. a second payment for a course they
   * already had, or a course whose access period ended before the payment was captured. An
   * admin refunds or enrolls them by hand. Not range-bound; `orders` is the newest few.
   */
  paidWithoutEnrollment: { count: number; orders: AdminOrderListItem[] };
  /** Newest orders (any status), not range-bound. */
  recentOrders: AdminOrderListItem[];
  /** Newest student accounts, not range-bound. */
  recentSignups: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    createdAt: string;
  }[];
}

// ─────────────── Students ───────────────

export const ADMIN_STUDENT_SORTS = [
  'createdAt',
  '-createdAt',
  'name',
  '-name',
  'lastLoginAt',
  '-lastLoginAt',
] as const;
export type AdminStudentSort = (typeof ADMIN_STUDENT_SORTS)[number];

/** GET /admin/students — `q` matches name or email. */
export const adminStudentListQuerySchema = paginationQuerySchema
  .extend({
    q: optionalSearch,
    status: z.enum(USER_STATUSES).optional(),
    verified: booleanQuery,
    sort: z.enum(ADMIN_STUDENT_SORTS).default('-createdAt'),
  })
  .strict();
export type AdminStudentListQuery = z.infer<typeof adminStudentListQuerySchema>;

export const adminStudentListItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  status: z.enum(USER_STATUSES),
  emailVerified: z.boolean(),
  createdAt: z.string(),
  lastLoginAt: z.string().nullable(),
  /** Every enrollment ever (any status). */
  enrollmentCount: z.number().int(),
  /** Enrollments that give access now. */
  activeEnrollmentCount: z.number().int(),
});
export type AdminStudentListItem = z.infer<typeof adminStudentListItemSchema>;

export interface AdminStudentListResponse {
  data: AdminStudentListItem[];
  meta: PaginationMeta;
}

export const adminStudentEnrollmentSchema = z.object({
  id: z.string(),
  course: z.object({ id: z.string(), title: z.string(), slug: z.string() }),
  source: z.enum(ENROLLMENT_SOURCES),
  /** Effective status (an ACTIVE row past its end date shows as EXPIRED). */
  status: z.enum(ENROLLMENT_STATUSES),
  enrolledAt: z.string(),
  expiresAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  /** Why an admin revoked it (null when not revoked or no reason was recorded). */
  revokedReason: z.string().nullable().optional(),
  /** The reason typed for a MANUAL enrollment (null for other sources). */
  manualReason: z.string().nullable().optional(),
  completedLessons: z.number().int(),
  totalLessons: z.number().int(),
  progressPercent: z.number().int().min(0).max(100),
});
export type AdminStudentEnrollment = z.infer<typeof adminStudentEnrollmentSchema>;

export const adminStudentSessionSchema = z.object({
  id: z.string(),
  deviceLabel: z.string(),
  /** Coarse IP (IPv4 /24, IPv6 /48). */
  ipApprox: z.string().nullable(),
  createdAt: z.string(),
  lastSeenAt: z.string(),
});
export type AdminStudentSession = z.infer<typeof adminStudentSessionSchema>;

export const adminStudentDetailSchema = adminStudentListItemSchema.extend({
  phone: z.string().nullable(),
  enrollments: z.array(adminStudentEnrollmentSchema),
  orders: z.object({
    total: z.number().int(),
    recent: z.array(
      z.object({
        id: z.string(),
        orderNumber: z.string(),
        status: z.enum(ORDER_STATUSES),
        totalPaise: z.number().int(),
        currency: z.string(),
        courseTitles: z.array(z.string()),
        createdAt: z.string(),
        paidAt: z.string().nullable(),
      }),
    ),
  }),
  /** Live sessions, most recently used first. */
  sessions: z.array(adminStudentSessionSchema),
  /** Signed-in devices (count toward the device limit). */
  devices: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      firstSeenAt: z.string(),
      lastSeenAt: z.string(),
      activeSessions: z.number().int(),
    }),
  ),
  supportTickets: z.object({ total: z.number().int(), open: z.number().int() }),
});
export type AdminStudentDetail = z.infer<typeof adminStudentDetailSchema>;

const reasonSchema = z
  .string()
  .trim()
  .min(3, 'Give a short reason (at least 3 characters)')
  .max(200, 'At most 200 characters');

/** POST /admin/students/:userId/suspend — signs the student out everywhere. */
export const suspendStudentRequestSchema = z.object({ reason: reasonSchema }).strict();
export type SuspendStudentRequest = z.infer<typeof suspendStudentRequestSchema>;

/** POST /admin/students/:userId/reactivate */
export const reactivateStudentRequestSchema = z
  .object({ reason: reasonSchema.optional() })
  .strict();
export type ReactivateStudentRequest = z.infer<typeof reactivateStudentRequestSchema>;

/** DELETE /admin/students/:userId/sessions[/:sessionId] */
export interface RevokeSessionsResponse {
  revokedSessions: number;
}

/** POST /admin/students/:userId/{password-reset,device-reset,resend-verification} */
export interface StudentEmailActionResponse {
  /** False when the email provider refused the message (the link was still created). */
  emailSent: boolean;
}

// ─────────────── Support inbox ───────────────

/** Tickets created by the public contact form (no account needed). */
export const CONTACT_TICKET_CATEGORY = 'CONTACT';
export const ADMIN_TICKET_CATEGORIES = [
  ...SUPPORT_TICKET_CATEGORIES,
  CONTACT_TICKET_CATEGORY,
] as const;

/** GET /admin/support/tickets — `q` matches subject, name or email. */
export const adminTicketListQuerySchema = paginationQuerySchema
  .extend({
    status: z.enum(TICKET_STATUSES).optional(),
    category: z.enum(ADMIN_TICKET_CATEGORIES).optional(),
    userId: idSchema.optional(),
    q: optionalSearch,
  })
  .strict();
export type AdminTicketListQuery = z.infer<typeof adminTicketListQuerySchema>;

export const adminTicketListItemSchema = z.object({
  id: z.string(),
  subject: z.string(),
  category: z.string(),
  status: z.enum(TICKET_STATUSES),
  /** Name and email given on the ticket (from the account, or typed on the contact form). */
  name: z.string(),
  email: z.string(),
  /** The student account, or null for a contact-form ticket. */
  user: userRefSchema.nullable(),
  messageCount: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminTicketListItem = z.infer<typeof adminTicketListItemSchema>;

export interface AdminTicketListResponse {
  data: AdminTicketListItem[];
  meta: PaginationMeta;
}

export const adminTicketDetailSchema = adminTicketListItemSchema.extend({
  messages: z.array(
    z.object({
      id: z.string(),
      body: z.string(),
      fromSupport: z.boolean(),
      author: z.object({ id: z.string(), name: z.string() }).nullable(),
      createdAt: z.string(),
    }),
  ),
});
export type AdminTicketDetail = z.infer<typeof adminTicketDetailSchema>;

/**
 * POST /admin/support/tickets/:ticketId/messages → 201. `notify` emails the reply to the
 * ticket's address. `status` defaults to IN_PROGRESS for an OPEN ticket, else unchanged.
 */
export const adminTicketReplyRequestSchema = supportMessageRequestSchema
  .extend({
    notify: z.boolean().default(true),
    status: z.enum(TICKET_STATUSES).optional(),
  })
  .strict();
export type AdminTicketReplyRequest = z.input<typeof adminTicketReplyRequestSchema>;

/** PATCH /admin/support/tickets/:ticketId */
export const updateTicketRequestSchema = z.object({ status: z.enum(TICKET_STATUSES) }).strict();
export type UpdateTicketRequest = z.infer<typeof updateTicketRequestSchema>;

// ─────────────── Settings ───────────────

export const DEVICE_LIMIT_MIN = 1;
export const DEVICE_LIMIT_MAX = 20;
export const COMPLETION_THRESHOLD_MIN = 50;
export const COMPLETION_THRESHOLD_MAX = 100;

export const featureFlagsSchema = z
  .object({ quizzes: z.boolean(), certificates: z.boolean(), assignments: z.boolean() })
  .strict();
export type FeatureFlags = z.infer<typeof featureFlagsSchema>;

/** GET /admin/settings — platform settings (never part of the public GET /site). */
export const adminSettingsSchema = z
  .object({
    /** Active devices per account (PRD §4.3). */
    deviceLimit: z.number().int().min(DEVICE_LIMIT_MIN).max(DEVICE_LIMIT_MAX),
    /** % of a video watched that marks it complete (PRD §4.8). */
    completionThresholdPercent: z
      .number()
      .int()
      .min(COMPLETION_THRESHOLD_MIN)
      .max(COMPLETION_THRESHOLD_MAX),
    /** Default for refunds that do not say: a full refund revokes the enrollment (D6). */
    revokeEnrollmentOnFullRefund: z.boolean(),
    /** P2 features; all off by default. */
    features: featureFlagsSchema,
  })
  .strict();
export type AdminSettings = z.infer<typeof adminSettingsSchema>;

export const SETTINGS_DEFAULTS: AdminSettings = {
  deviceLimit: 2,
  completionThresholdPercent: 90,
  revokeEnrollmentOnFullRefund: true,
  features: { quizzes: false, certificates: false, assignments: false },
};

/**
 * Feature flags whose screens exist in the web app. A flag missing here can be stored but turns
 * on nothing a user can see yet (assignments are planned, not built).
 */
export const FEATURE_FLAGS_WITH_UI = [
  'quizzes',
  'certificates',
] as const satisfies readonly (keyof FeatureFlags)[];

/**
 * GET and PATCH /admin/settings response: the settings plus `featureFlagsWithUi`. Optional in
 * the type only for older clients; the API always sends it. Never sent back in a PATCH.
 */
export const adminSettingsResponseSchema = adminSettingsSchema.extend({
  featureFlagsWithUi: z.array(z.enum(['quizzes', 'certificates', 'assignments'])).optional(),
});
export type AdminSettingsResponse = z.infer<typeof adminSettingsResponseSchema>;

/** PATCH /admin/settings — only the fields sent change. */
export const updateAdminSettingsRequestSchema = adminSettingsSchema
  .extend({ features: featureFlagsSchema.partial().strict() })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'Send at least one setting');
export type UpdateAdminSettingsRequest = z.infer<typeof updateAdminSettingsRequestSchema>;

// ─────────────── Leads ───────────────

/** GET /admin/leads — `q` matches email or name. */
export const adminLeadListQuerySchema = paginationQuerySchema
  .extend({ q: optionalSearch })
  .strict();
export type AdminLeadListQuery = z.infer<typeof adminLeadListQuerySchema>;

export const adminLeadSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminLead = z.infer<typeof adminLeadSchema>;

export interface AdminLeadListResponse {
  data: AdminLead[];
  meta: PaginationMeta;
}

// ─────────────── Audit log ───────────────

/** GET /admin/audit-logs — newest first. `action` is a prefix (`user.` → every user action). */
export const adminAuditLogQuerySchema = paginationQuerySchema
  .extend({
    actorUserId: idSchema.optional(),
    action: z
      .string()
      .trim()
      .max(80)
      .regex(/^[a-z0-9_.-]*$/i, 'Letters, digits, dots, hyphens and underscores only')
      .optional()
      .transform((value) => value || undefined),
    entityType: z
      .string()
      .trim()
      .max(60)
      .optional()
      .transform((value) => value || undefined),
    entityId: z
      .string()
      .trim()
      .max(191)
      .optional()
      .transform((value) => value || undefined),
    from: rangeBoundSchema.optional(),
    to: rangeBoundSchema.optional(),
  })
  .strict();
export type AdminAuditLogQuery = z.infer<typeof adminAuditLogQuerySchema>;

export const adminAuditLogSchema = z.object({
  id: z.string(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  /** Null for anonymous or system actions (or a deleted account). */
  actor: userRefSchema.nullable(),
  /** Small summary; values under secret-looking keys are always shown as "[REDACTED]". */
  metadata: z.unknown().nullable(),
  ipAddress: z.string().nullable(),
  requestId: z.string().nullable(),
  createdAt: z.string(),
});
export type AdminAuditLog = z.infer<typeof adminAuditLogSchema>;

export interface AdminAuditLogListResponse {
  data: AdminAuditLog[];
  meta: PaginationMeta;
}
