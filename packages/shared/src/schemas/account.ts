import { z } from 'zod';
import { ORDER_STATUSES, TICKET_STATUSES } from '../constants/enums.js';
import type { PaginationMeta } from './pagination.js';
import { paginationQuerySchema } from './pagination.js';
import { recentLessonSchema } from './learning.js';

// The student's own account extras (docs/API.md §5/§6, PRD §4.7): dashboard, purchase history
// and support tickets. Everything is derived from the session user; no route accepts a userId.

// ─────────────── Orders (read-only; created by checkout in Phase 8) ───────────────

export const myOrderItemSchema = z.object({
  courseId: z.string(),
  /** The course title when the order was placed. */
  courseTitle: z.string(),
  /** The course's current slug (for links); always sent, optional for older clients. */
  courseSlug: z.string().optional(),
  unitPricePaise: z.number().int(),
  discountPaise: z.number().int(),
  finalPricePaise: z.number().int(),
});
export type MyOrderItem = z.infer<typeof myOrderItemSchema>;

export const myOrderSchema = z.object({
  id: z.string(),
  orderNumber: z.string(),
  status: z.enum(ORDER_STATUSES),
  subtotalPaise: z.number().int(),
  discountPaise: z.number().int(),
  totalPaise: z.number().int(),
  currency: z.string(),
  createdAt: z.string(),
  paidAt: z.string().nullable(),
  items: z.array(myOrderItemSchema),
});
export type MyOrder = z.infer<typeof myOrderSchema>;

/** GET /me/orders */
export const myOrderListQuerySchema = paginationQuerySchema.strict();
export type MyOrderListQuery = z.infer<typeof myOrderListQuerySchema>;

export interface MyOrderListResponse {
  data: MyOrder[];
  meta: PaginationMeta;
}

// ─────────────── Dashboard ───────────────

/** GET /me/dashboard */
export const dashboardResponseSchema = z.object({
  counts: z.object({
    /** Courses the student can study now. */
    activeCourses: z.number().int(),
    /** Active courses with every published lesson completed. */
    completedCourses: z.number().int(),
    /** Active courses started but not finished. */
    inProgressCourses: z.number().int(),
    openTickets: z.number().int(),
  }),
  /** The most recently watched lesson of a course the student can still open. */
  continueLearning: z
    .object({
      courseId: z.string(),
      courseSlug: z.string(),
      courseTitle: z.string(),
      lessonId: z.string(),
      lessonTitle: z.string(),
      positionSeconds: z.number().int(),
      progressPercent: z.number().int().min(0).max(100),
    })
    .nullable(),
  recentLessons: z.array(recentLessonSchema),
  recentPurchases: z.array(myOrderSchema),
});
export type DashboardResponse = z.infer<typeof dashboardResponseSchema>;

// ─────────────── Support tickets (student side; the admin inbox is Phase 9) ───────────────

export const SUPPORT_TICKET_CATEGORIES = [
  'GENERAL',
  'ACCESS',
  'PAYMENT',
  'TECHNICAL',
  'OTHER',
] as const;
export type SupportTicketCategory = (typeof SUPPORT_TICKET_CATEGORIES)[number];

export const SUPPORT_SUBJECT_MAX_LENGTH = 200;
export const SUPPORT_MESSAGE_MAX_LENGTH = 5000;

const messageBodySchema = z
  .string()
  .trim()
  .min(1, 'Write a message')
  .max(SUPPORT_MESSAGE_MAX_LENGTH, `At most ${SUPPORT_MESSAGE_MAX_LENGTH} characters`);

/** POST /me/support-tickets */
export const createSupportTicketRequestSchema = z
  .object({
    subject: z
      .string()
      .trim()
      .min(3, 'Subject must be at least 3 characters')
      .max(SUPPORT_SUBJECT_MAX_LENGTH, `At most ${SUPPORT_SUBJECT_MAX_LENGTH} characters`),
    category: z.enum(SUPPORT_TICKET_CATEGORIES),
    message: messageBodySchema,
  })
  .strict();
export type CreateSupportTicketRequest = z.infer<typeof createSupportTicketRequestSchema>;

/** POST /me/support-tickets/:id/messages */
export const supportMessageRequestSchema = z.object({ body: messageBodySchema }).strict();
export type SupportMessageRequest = z.infer<typeof supportMessageRequestSchema>;

/** GET /me/support-tickets */
export const myTicketListQuerySchema = paginationQuerySchema
  .extend({ status: z.enum(TICKET_STATUSES).optional() })
  .strict();
export type MyTicketListQuery = z.infer<typeof myTicketListQuerySchema>;

export const supportTicketSummarySchema = z.object({
  id: z.string(),
  subject: z.string(),
  category: z.string(),
  status: z.enum(TICKET_STATUSES),
  messageCount: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SupportTicketSummary = z.infer<typeof supportTicketSummarySchema>;

/** Plain text (rendered escaped). Support staff are shown as "Support", never by name. */
export const supportTicketMessageSchema = z.object({
  id: z.string(),
  body: z.string(),
  fromSupport: z.boolean(),
  createdAt: z.string(),
});
export type SupportTicketMessage = z.infer<typeof supportTicketMessageSchema>;

/** GET /me/support-tickets/:id, POST /me/support-tickets (201), POST …/messages (201). */
export const supportTicketDetailSchema = supportTicketSummarySchema.extend({
  messages: z.array(supportTicketMessageSchema),
});
export type SupportTicketDetail = z.infer<typeof supportTicketDetailSchema>;

export interface MyTicketListResponse {
  data: SupportTicketSummary[];
  meta: PaginationMeta;
}
