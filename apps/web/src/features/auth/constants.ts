import { PASSWORD_MIN_LENGTH } from '@avp/shared';

/** Shown under every "new password" field (docs/SECURITY.md §2: length only, no composition rules). */
export const PASSWORD_HINT = `At least ${PASSWORD_MIN_LENGTH} characters. A short phrase is easy to remember; very common passwords are not allowed.`;
