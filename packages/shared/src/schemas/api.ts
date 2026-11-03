import { z } from 'zod';

/** Machine-readable error codes returned in the API error envelope (docs/API.md §1). */
export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'INVALID_CREDENTIALS',
  'SESSION_EXPIRED',
  'CSRF_INVALID',
  'EMAIL_NOT_VERIFIED',
  'ACCOUNT_SUSPENDED',
  'DEVICE_LIMIT_REACHED',
  // A one-time link token (email verification, password reset, device reset) is unknown,
  // already used or expired. Deliberately one code for all three cases.
  'INVALID_TOKEN',
  // Paid lesson playback: no enrollment, an enrollment past its end date, or a revoked one.
  'ENROLLMENT_REQUIRED',
  'ENROLLMENT_EXPIRED',
  'ENROLLMENT_REVOKED',
  // The user already has current access to the course.
  'ALREADY_ENROLLED',
  // Access ended (or was taken away) and this course does not allow enrolling again.
  'REPURCHASE_NOT_ALLOWED',
  'NOT_FOUND',
  'CONFLICT',
  // The lesson's video is missing, still uploading/processing, or failed.
  'VIDEO_NOT_READY',
  // A course cannot be published yet; `details` lists every unmet rule (path = rule id).
  'PUBLISH_REQUIREMENTS_NOT_MET',
  // The action is not allowed in the entity's current state (e.g. archiving an archived course).
  'ILLEGAL_STATE',
  'SECTION_NOT_EMPTY',
  // Orders, enrollments or certificates reference the course: archive it instead of deleting.
  'HAS_FINANCIAL_HISTORY',
  'PAYLOAD_TOO_LARGE',
  // An upload whose bytes are not an accepted type (or disagree with its name/declared type).
  'UNSUPPORTED_MEDIA_TYPE',
  'INVALID_YOUTUBE_ID',
  // A coupon code is unknown, disabled, outside its dates, used up, below its minimum amount
  // or not valid for the course. The message says which (codes are not secret).
  'INVALID_COUPON',
  // Checkout verification failed: bad signature, or the gateway's payment does not match the
  // order (order id, amount, currency). Nothing was changed.
  'PAYMENT_VERIFICATION_FAILED',
  'RATE_LIMITED',
  // An outside provider (video service, payment gateway) failed or could not be reached; safe
  // to retry.
  'PROVIDER_ERROR',
  // Quizzes: questions or options students have answered cannot be deleted (unpublish instead).
  'HAS_ATTEMPTS',
  // Quizzes: the student has used every attempt the quiz allows.
  'ATTEMPT_LIMIT_REACHED',
  // The database is momentarily overloaded (all connections busy, a lock wait ran out, or a
  // deadlock kept recurring). Nothing was changed; retry after the Retry-After seconds.
  'SERVICE_BUSY',
  'INTERNAL_ERROR',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const apiErrorDetailSchema = z.object({
  path: z.string(),
  message: z.string(),
});
export type ApiErrorDetail = z.infer<typeof apiErrorDetailSchema>;

/** A signed-in device listed in a DEVICE_LIMIT_REACHED error (labels only, never IPs). */
export const deviceLimitDeviceSchema = z.object({
  label: z.string(),
  lastSeenAt: z.string(),
});
export type DeviceLimitDevice = z.infer<typeof deviceLimitDeviceSchema>;

export const apiErrorBodySchema = z.object({
  error: z.object({
    // Kept as string so newer server codes don't break older clients.
    code: z.string(),
    message: z.string(),
    details: z.array(apiErrorDetailSchema).optional(),
    requestId: z.string().optional(),
    // Only on DEVICE_LIMIT_REACHED.
    devices: z.array(deviceLimitDeviceSchema).optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>;

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;
