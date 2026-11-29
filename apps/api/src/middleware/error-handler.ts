import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import type { ApiErrorBody, ApiErrorDetail, ErrorCode } from '@avp/shared';
import { isDatabaseBusyError } from '../lib/transaction.js';
import { AppError, type ApiErrorExtra } from '../utils/app-error.js';

interface HttpErrorLike {
  status?: unknown;
  type?: unknown;
  expose?: unknown;
}

/**
 * The status of a request error raised by Express itself, or null: the router's URIError for a
 * malformed %-escape in a path parameter (status 400), or a body parser's http-error (`type`
 * like `charset.unsupported`, `expose` set for 4xx). Other errors that merely carry a `status`
 * (e.g. a provider's answer) are not the client's fault and stay 500.
 */
function clientErrorStatus(err: unknown): number | null {
  const httpError = err as HttpErrorLike;
  const status = typeof httpError.status === 'number' ? httpError.status : null;
  if (status === null || status < 400 || status > 499) return null;
  if (err instanceof URIError) return status;
  return httpError.expose === true && typeof httpError.type === 'string' ? status : null;
}

const BUSY_RETRY_AFTER_SECONDS = 2;

export function sendError(
  res: Parameters<RequestHandler>[1],
  requestId: string,
  status: number,
  code: ErrorCode,
  message: string,
  details?: ApiErrorDetail[],
  extra?: ApiErrorExtra,
): void {
  const body: ApiErrorBody = {
    error: { code, message, requestId, ...(details ? { details } : {}), ...extra },
  };
  res.status(status).json(body);
}

// Always a string: request-logger's genReqId only produces strings.
export function requestIdOf(req: Parameters<RequestHandler>[0]): string {
  return typeof req.id === 'string' ? req.id : '';
}

export const apiNotFound: RequestHandler = (req, res) => {
  sendError(res, requestIdOf(req), 404, 'NOT_FOUND', 'Route not found');
};

export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  // A download route (CSV exports) may have set its attachment header before failing: the
  // error is JSON for the page, not a file named "….csv".
  res.removeHeader('Content-Disposition');
  const requestId = requestIdOf(req);

  if (err instanceof AppError) {
    sendError(res, requestId, err.status, err.code, err.message, err.details, err.extra);
    return;
  }

  if (err instanceof ZodError) {
    const details = err.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    sendError(res, requestId, 400, 'VALIDATION_ERROR', 'Request validation failed', details);
    return;
  }

  // Errors raised by Express's body parsers.
  const httpError = err as HttpErrorLike;
  if (httpError.type === 'entity.too.large') {
    sendError(res, requestId, 413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
    return;
  }
  if (httpError.type === 'entity.parse.failed') {
    sendError(res, requestId, 400, 'VALIDATION_ERROR', 'Malformed JSON body');
    return;
  }
  // Any other bad request Express rejects (malformed URL escape, unsupported charset or content
  // encoding, aborted body): the client's fault, so 4xx and a warning, not a 500 error alert.
  const clientStatus = clientErrorStatus(err);
  if (clientStatus !== null) {
    req.log.warn({ err }, 'Bad request');
    if (clientStatus === 415) {
      sendError(res, requestId, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported body encoding');
    } else {
      sendError(res, requestId, 400, 'VALIDATION_ERROR', 'Malformed request');
    }
    return;
  }

  // Overload (pool exhausted, lock wait or deadlock that kept recurring): nothing was written,
  // so the client may simply try again shortly.
  if (isDatabaseBusyError(err)) {
    req.log.warn({ err }, 'Database busy');
    res.setHeader('Retry-After', String(BUSY_RETRY_AFTER_SECONDS));
    sendError(res, requestId, 503, 'SERVICE_BUSY', 'The server is busy. Please try again.');
    return;
  }

  req.log.error({ err }, 'Unhandled error');
  sendError(res, requestId, 500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
};
