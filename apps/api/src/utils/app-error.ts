import type { ApiErrorBody, ApiErrorDetail, ErrorCode } from '@avp/shared';

/** Extra, code-specific fields placed next to `code`/`message` in the error envelope. */
export type ApiErrorExtra = Pick<ApiErrorBody['error'], 'devices'>;

/** An expected, client-safe error. Anything else is reported to clients as INTERNAL_ERROR. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: ApiErrorDetail[],
    readonly extra?: ApiErrorExtra,
  ) {
    super(message);
    this.name = 'AppError';
  }
}
