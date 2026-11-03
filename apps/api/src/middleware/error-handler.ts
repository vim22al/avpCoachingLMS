import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import type { ApiErrorBody, ApiErrorDetail, ErrorCode } from '@avp/shared';
import { isDatabaseBusyError } from '../lib/transaction.js';
import { AppError, type ApiErrorExtra } from '../utils/app-error.js';

interface HttpErrorLike {
  status?: unknown;
  type?: unknown;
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
