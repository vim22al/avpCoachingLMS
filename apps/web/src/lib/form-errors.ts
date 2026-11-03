import type { ApiErrorDetail } from '@avp/shared';
import { ApiError } from './api-client';

/** Field name → first error message, as shown under each Field. */
export type FieldErrors = Partial<Record<string, string>>;

function firstPerPath(issues: Array<{ path: string; message: string }>): FieldErrors {
  const errors: FieldErrors = {};
  for (const { path, message } of issues) {
    const key = path === '' ? 'form' : path;
    errors[key] ??= message;
  }
  return errors;
}

/** Field errors from a failed Zod `safeParse` (client-side validation with the shared schemas). */
export function zodFieldErrors(error: {
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>;
}): FieldErrors {
  return firstPerPath(
    error.issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      message: issue.message,
    })),
  );
}

/** Field errors from a 400 VALIDATION_ERROR response (its `details` array). */
export function apiFieldErrors(error: unknown): FieldErrors {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_ERROR') return {};
  return firstPerPath(error.details satisfies ApiErrorDetail[]);
}

/**
 * The form-level message for a failed request, or null when every problem is already shown
 * next to one of the form's `shownFields`. Issues for the whole body (e.g. "Nothing to update")
 * or for a field the form doesn't render come out here, so a failed submit is never silent.
 */
export function formLevelError(error: unknown, shownFields: readonly string[]): string | null {
  if (!error) return null;
  const fieldErrors = apiFieldErrors(error);
  const paths = Object.keys(fieldErrors);
  const hiddenPath = paths.find((path) => !shownFields.includes(path));
  if (paths.length > 0 && hiddenPath === undefined) return null;
  return (hiddenPath !== undefined ? fieldErrors[hiddenPath] : undefined) ?? errorMessage(error);
}

/** A user-facing message for a failed request. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'RATE_LIMITED') {
      return 'Too many attempts. Please wait a moment and try again.';
    }
    return error.message;
  }
  return 'Something went wrong. Please try again.';
}
