import { z } from 'zod';
import { idSchema } from './courses.js';
import type { PaginationMeta } from './pagination.js';
import { paginationQuerySchema } from './pagination.js';

// Notifications (PRD §4.15, docs/ARCHITECTURE.md §8). Auth emails are sent at once; everything
// else goes through the outbox (`notifications` table) and is delivered by the `email-outbox`
// job with retries (backoff 2^n minutes, at most 5 attempts):
// - enrollment confirmation for free and manual enrollments (a purchase already gets the
//   purchase confirmation email, which links to the course);
// - expiry reminders 7 days and 1 day before an enrollment ends (`expiry-reminders` job), each
//   at most once per enrollment and end date;
// - admin announcements. Students can opt out of announcements on their profile
//   (`announcementEmails`); transactional emails are always sent.

export const ANNOUNCEMENT_SUBJECT_MAX_LENGTH = 200;
export const ANNOUNCEMENT_BODY_MAX_LENGTH = 50_000;

/**
 * POST /admin/announcements → 201. Without `courseId` it goes to every active student with a
 * confirmed email; with `courseId`, to the students who can access that course now. Students
 * who opted out are skipped. `bodyHtml` is sanitized on the server (same allow-list as other
 * rich text).
 */
export const createAnnouncementRequestSchema = z
  .object({
    courseId: idSchema.optional(),
    subject: z
      .string()
      .trim()
      .min(3, 'Subject is required')
      .max(
        ANNOUNCEMENT_SUBJECT_MAX_LENGTH,
        `At most ${ANNOUNCEMENT_SUBJECT_MAX_LENGTH} characters`,
      ),
    bodyHtml: z
      .string()
      .trim()
      .min(1, 'Message is required')
      .max(ANNOUNCEMENT_BODY_MAX_LENGTH, `At most ${ANNOUNCEMENT_BODY_MAX_LENGTH} characters`),
  })
  .strict();
export type CreateAnnouncementRequest = z.infer<typeof createAnnouncementRequestSchema>;

export const adminAnnouncementSchema = z.object({
  id: z.string(),
  subject: z.string(),
  /** Sanitized HTML as stored. */
  bodyHtml: z.string(),
  course: z.object({ id: z.string(), title: z.string() }).nullable(),
  /** Emails queued (students who opted out are not counted). */
  recipientCount: z.number().int(),
  createdBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  createdAt: z.string(),
  /** Delivery so far, from the outbox. */
  delivery: z.object({
    queued: z.number().int(),
    sent: z.number().int(),
    failed: z.number().int(),
  }),
});
export type AdminAnnouncement = z.infer<typeof adminAnnouncementSchema>;

/** GET /admin/announcements — newest first. */
export const adminAnnouncementListQuerySchema = paginationQuerySchema.strict();
export type AdminAnnouncementListQuery = z.infer<typeof adminAnnouncementListQuerySchema>;

export interface AdminAnnouncementListResponse {
  data: AdminAnnouncement[];
  meta: PaginationMeta;
}
