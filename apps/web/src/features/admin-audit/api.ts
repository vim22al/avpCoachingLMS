import type { AdminAuditLogListResponse } from '@avp/shared';
import { apiRequest } from '../../lib/api-client';
import { queryString } from '../../lib/query-string';

// GET /admin/audit-logs — newest first; secret-looking metadata is redacted by the server.

export interface AuditLogFilters {
  actorUserId?: string;
  /** A prefix: `user.` matches every user action. */
  action?: string;
  entityType?: string;
  entityId?: string;
  /** `YYYY-MM-DD` (IST day), inclusive. */
  from?: string;
  /** `YYYY-MM-DD` (IST day), inclusive. */
  to?: string;
}

export interface AuditLogListParams extends AuditLogFilters {
  page?: number;
  pageSize?: number;
}

export function fetchAuditLogs(params: AuditLogListParams): Promise<AdminAuditLogListResponse> {
  return apiRequest<AdminAuditLogListResponse>(`/admin/audit-logs${queryString({ ...params })}`);
}

export const auditKeys = {
  list: (params: AuditLogListParams) => ['admin', 'audit-logs', params] as const,
};

/** Metadata as one compact line of JSON (empty for none). */
export function compactJson(value: unknown): string {
  if (value === null || value === undefined) return '';
  try {
    return JSON.stringify(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}
