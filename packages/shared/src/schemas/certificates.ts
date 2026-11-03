import { z } from 'zod';
import { idSchema } from './courses.js';
import type { PaginationMeta } from './pagination.js';
import { paginationQuerySchema } from './pagination.js';

// Certificates of completion (PRD §4.14, docs/API.md §4 and §9), behind the `certificates`
// feature flag. A certificate is issued once per student and course, when the student has
// completed every published lesson (100 %). Numbers are random (`CERT-XXXX-XXXX-XXXX-XXXX`,
// 80 bits), so they cannot be guessed or counted. Revoked certificates stay on record and are
// never re-issued automatically.
//
// Flag off: the student and admin routes answer 404 and nothing new is issued, but public
// verification keeps working for certificates already handed out.

/** Format of a certificate number (Crockford base32 groups). */
export const CERTIFICATE_NUMBER_PATTERN = /^CERT(-[0-9A-HJKMNP-TV-Z]{4}){4}$/;

/** A certificate number from a URL; normalised to upper case. */
export const certificateNumberSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(CERTIFICATE_NUMBER_PATTERN, 'Invalid certificate number');

const courseRef = z.object({ id: z.string(), title: z.string(), slug: z.string() });

/** GET /me/certificates — the student's certificates, newest first. */
export const myCertificateSchema = z.object({
  id: z.string(),
  certificateNumber: z.string(),
  course: courseRef,
  issuedAt: z.string(),
  revoked: z.boolean(),
  revokedAt: z.string().nullable(),
});
export type MyCertificate = z.infer<typeof myCertificateSchema>;

/** GET /me/certificates/:certificateId — what the printable certificate page shows. */
export const certificateDetailSchema = myCertificateSchema.extend({
  studentName: z.string(),
  /** The site's brand name (site settings), shown as the issuer. */
  issuerName: z.string(),
  /** Path of the public verification API for this number (the web app links its own page). */
  verificationPath: z.string(),
});
export type CertificateDetail = z.infer<typeof certificateDetailSchema>;

/**
 * GET /certificates/:number (public) — only what a verifier needs. `valid` is false for a
 * revoked certificate. Unknown numbers → 404.
 */
export const certificateVerificationSchema = z.object({
  valid: z.boolean(),
  certificateNumber: z.string(),
  studentName: z.string(),
  courseTitle: z.string(),
  issuedAt: z.string(),
  revoked: z.boolean(),
});
export type CertificateVerification = z.infer<typeof certificateVerificationSchema>;

// ─────────────── Admin ───────────────

export const CERTIFICATE_STATES = ['valid', 'revoked'] as const;

/** GET /admin/certificates — `q` matches the number, student name or email. */
export const adminCertificateListQuerySchema = paginationQuerySchema
  .extend({
    q: z
      .string()
      .trim()
      .max(100)
      .optional()
      .transform((value) => value || undefined),
    courseId: idSchema.optional(),
    userId: idSchema.optional(),
    state: z.enum(CERTIFICATE_STATES).optional(),
  })
  .strict();
export type AdminCertificateListQuery = z.infer<typeof adminCertificateListQuerySchema>;

export const adminCertificateSchema = z.object({
  id: z.string(),
  certificateNumber: z.string(),
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  course: courseRef,
  issuedAt: z.string(),
  revokedAt: z.string().nullable(),
  revokedReason: z.string().nullable(),
  revokedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
});
export type AdminCertificate = z.infer<typeof adminCertificateSchema>;

export interface AdminCertificateListResponse {
  data: AdminCertificate[];
  meta: PaginationMeta;
}

/** POST /admin/certificates/:certificateId/revoke (audit-logged). */
export const revokeCertificateRequestSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(3, 'Give a short reason (at least 3 characters)')
      .max(200, 'At most 200 characters'),
  })
  .strict();
export type RevokeCertificateRequest = z.infer<typeof revokeCertificateRequestSchema>;
