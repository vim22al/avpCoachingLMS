import type { Request } from 'express';
import type { RequestMeta } from '../modules/auth/auth-context.js';

/** The request facts services may record (client IP honours `trust proxy`). */
export function requestMeta(req: Request): RequestMeta {
  return {
    ip: req.ip ?? null,
    userAgent: req.get('user-agent') ?? null,
    requestId: typeof req.id === 'string' ? req.id : null,
  };
}
