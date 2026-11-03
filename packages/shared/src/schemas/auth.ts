import { z } from 'zod';
import { ROLES } from '../constants/enums.js';

// Password policy (docs/SECURITY.md §2): length only, no composition rules, common passwords blocked.
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;
export const EMAIL_MAX_LENGTH = 254;
export const NAME_MAX_LENGTH = 120;

// Small bundled list, compared case-insensitively. Entries shorter than PASSWORD_MIN_LENGTH are
// pointless because the length rule already rejects them, so only 10+ character ones are listed.
const COMMON_PASSWORDS = new Set([
  '0000000000',
  '0123456789',
  '0987654321',
  '1111111111',
  '1234567890',
  '12345678910',
  '1234567890a',
  '123456789a',
  '123456789q',
  '1q2w3e4r5t',
  '1q2w3e4r5t6y',
  '1qaz2wsx3edc',
  'a123456789',
  'abc1234567',
  'abcd123456',
  'abcdefghij',
  'admin12345',
  'admin@1234',
  'administrator',
  'baseball123',
  'football123',
  'iloveyou12',
  'iloveyou123',
  'india12345',
  'india@1234',
  'letmein123',
  'monkey12345',
  'passw0rd123',
  'password01',
  'password12',
  'password123',
  'password1234',
  'password@123',
  'princess123',
  'q1w2e3r4t5',
  'q1w2e3r4t5y6',
  'qazwsxedcrfv',
  'qwerty1234',
  'qwerty12345',
  'qwerty123456',
  'qwertyuiop',
  'sunshine123',
  'superman123',
  'trustno1234',
  'welcome123',
  'welcome@123',
]);

export function isCommonPassword(password: string): boolean {
  return COMMON_PASSWORDS.has(password.toLowerCase());
}

// Never trimmed or normalised: the password is used exactly as typed.
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`)
  .refine((password) => !isCommonPassword(password), 'This password is too common');

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(EMAIL_MAX_LENGTH, `Email must be at most ${EMAIL_MAX_LENGTH} characters`)
  .pipe(z.email('Enter a valid email address'));

// Names appear in emails, receipts and certificates. Links, email addresses, markup and long
// digit runs (phone numbers) are not names, and would let a registrant place their own message
// in a site email sent to an address they do not own.
const NOT_A_NAME = /[<>@]|:\/\/|\bwww\.|\d{4,}/i;

export const personNameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(NAME_MAX_LENGTH, `Name must be at most ${NAME_MAX_LENGTH} characters`)
  .refine((name) => !NOT_A_NAME.test(name), 'Enter just your name (no links, emails or numbers)');

export const PHONE_MAX_LENGTH = 20;

// Digits with an optional leading +, spaces, hyphens and brackets (display only, never verified).
export const phoneSchema = z
  .string()
  .trim()
  .max(PHONE_MAX_LENGTH, `Phone must be at most ${PHONE_MAX_LENGTH} characters`)
  .regex(/^\+?[0-9][0-9 ()-]{5,}$/, 'Enter a valid phone number');

/** A one-time link token (32 random bytes, base64url) as sent in an emailed link. */
export const oneTimeTokenSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{43}$/, 'This link is invalid or has expired');

// Login checks credentials only; the password policy applies when a password is set.
const loginPasswordSchema = z
  .string()
  .min(1, 'Password is required')
  .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`);

// ─────────────── Request bodies (docs/API.md §3) ───────────────
// Every body is .strict(): unknown keys such as `role` are rejected, never silently dropped.

export const registerRequestSchema = z
  .object({ name: personNameSchema, email: emailSchema, password: passwordSchema })
  .strict();
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z
  .object({ email: emailSchema, password: loginPasswordSchema })
  .strict();
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const verifyEmailRequestSchema = z.object({ token: oneTimeTokenSchema }).strict();
export type VerifyEmailRequest = z.infer<typeof verifyEmailRequestSchema>;

export const forgotPasswordRequestSchema = z.object({ email: emailSchema }).strict();
export type ForgotPasswordRequest = z.infer<typeof forgotPasswordRequestSchema>;

export const resetPasswordRequestSchema = z
  .object({ token: oneTimeTokenSchema, password: passwordSchema })
  .strict();
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;

export const deviceResetRequestSchema = z.object({ email: emailSchema }).strict();
export type DeviceResetRequest = z.infer<typeof deviceResetRequestSchema>;

export const deviceResetConfirmSchema = z.object({ token: oneTimeTokenSchema }).strict();
export type DeviceResetConfirm = z.infer<typeof deviceResetConfirmSchema>;

/** PATCH /me/profile. `phone: null` (or an empty string) clears the phone number. */
export const updateProfileRequestSchema = z
  .object({
    name: personNameSchema.optional(),
    phone: z.union([z.literal('').transform(() => null), phoneSchema, z.null()]).optional(),
    /** False opts out of admin announcement emails (transactional emails are always sent). */
    announcementEmails: z.boolean().optional(),
  })
  .strict()
  .refine(
    (body) =>
      body.name !== undefined || body.phone !== undefined || body.announcementEmails !== undefined,
    {
      message: 'Nothing to update',
    },
  );
export type UpdateProfileRequest = z.infer<typeof updateProfileRequestSchema>;

export const changePasswordRequestSchema = z
  .object({ currentPassword: loginPasswordSchema, newPassword: passwordSchema })
  .strict()
  .refine((body) => body.currentPassword !== body.newPassword, {
    path: ['newPassword'],
    message: 'The new password must be different from the current one',
  });
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

// ─────────────── Responses (wrapped in the `{ data }` envelope) ───────────────

export const authUserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.enum(ROLES),
  emailVerified: z.boolean(),
});
export type AuthUser = z.infer<typeof authUserSchema>;

/** GET /auth/me (`user` is null when signed out). */
export const meResponseSchema = z.object({ user: authUserSchema.nullable() });
export type MeResponse = z.infer<typeof meResponseSchema>;

/** POST /auth/register (201), POST /auth/login. */
export const userResponseSchema = z.object({ user: authUserSchema });
export type UserResponse = z.infer<typeof userResponseSchema>;

/** The account owner's own view of the user, which adds the phone number. */
export const profileUserSchema = authUserSchema.extend({
  phone: z.string().nullable(),
  /** Receives admin announcement emails. Always sent; optional for older clients. */
  announcementEmails: z.boolean().optional(),
});
export type ProfileUser = z.infer<typeof profileUserSchema>;

/** GET /me/profile, PATCH /me/profile. */
export const profileResponseSchema = z.object({ user: profileUserSchema });
export type ProfileResponse = z.infer<typeof profileResponseSchema>;

/** GET /auth/csrf. */
export const csrfResponseSchema = z.object({ csrfToken: z.string() });
export type CsrfResponse = z.infer<typeof csrfResponseSchema>;

/** One row of GET /me/sessions. Dates are ISO-8601 strings. */
export const sessionListItemSchema = z.object({
  id: z.string(),
  deviceLabel: z.string(),
  // Coarse IP (e.g. last IPv4 octet masked) for the user's own recognition only.
  ipApprox: z.string().nullable(),
  createdAt: z.string(),
  lastSeenAt: z.string(),
  current: z.boolean(),
});
export type SessionListItem = z.infer<typeof sessionListItemSchema>;

/** One row of GET /me/devices: a signed-in device of the current user. */
export const deviceListItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  firstSeenAt: z.string(),
  lastSeenAt: z.string(),
  activeSessions: z.number().int(),
  current: z.boolean(),
});
export type DeviceListItem = z.infer<typeof deviceListItemSchema>;
