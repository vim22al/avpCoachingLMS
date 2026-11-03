import type {
  AdminEnrollment,
  AdminStudentDetail,
  AdminStudentListResponse,
  AdminStudentSort,
  CreateManualEnrollmentRequest,
  ExtendEnrollmentRequest,
  RevokeEnrollmentRequest,
  RevokeSessionsResponse,
  StudentEmailActionResponse,
  UserStatus,
} from '@avp/shared';
import { apiData, apiRequest } from '../../lib/api-client';
import { queryString } from '../../lib/query-string';

// Admin students and enrollments (docs/API.md §8). Admin accounts are out of reach (404).
// Mutations are CSRF-protected by apiRequest and audit-logged by the server.

const id = (value: string) => encodeURIComponent(value);

export interface AdminStudentListParams {
  q?: string;
  status?: UserStatus;
  verified?: boolean;
  sort?: AdminStudentSort;
  page?: number;
  pageSize?: number;
}

export function fetchAdminStudents(
  params: AdminStudentListParams,
): Promise<AdminStudentListResponse> {
  return apiRequest<AdminStudentListResponse>(
    `/admin/students${queryString({ ...params, sort: params.sort === '-createdAt' ? undefined : params.sort })}`,
  );
}

export function fetchAdminStudent(userId: string): Promise<AdminStudentDetail> {
  return apiData<AdminStudentDetail>(`/admin/students/${id(userId)}`);
}

export function suspendStudent(userId: string, reason: string): Promise<AdminStudentDetail> {
  return apiData<AdminStudentDetail>(`/admin/students/${id(userId)}/suspend`, {
    method: 'POST',
    json: { reason },
  });
}

export function reactivateStudent(userId: string, reason?: string): Promise<AdminStudentDetail> {
  return apiData<AdminStudentDetail>(`/admin/students/${id(userId)}/reactivate`, {
    method: 'POST',
    json: reason ? { reason } : {},
  });
}

/** Signs the student out of one session, or of all of them when no session id is given. */
export function revokeStudentSessions(
  userId: string,
  sessionId?: string,
): Promise<RevokeSessionsResponse> {
  const path = sessionId
    ? `/admin/students/${id(userId)}/sessions/${id(sessionId)}`
    : `/admin/students/${id(userId)}/sessions`;
  return apiData<RevokeSessionsResponse>(path, { method: 'DELETE' });
}

export type StudentEmailAction = 'password-reset' | 'device-reset' | 'resend-verification';

export function sendStudentEmail(
  userId: string,
  action: StudentEmailAction,
): Promise<StudentEmailActionResponse> {
  return apiData<StudentEmailActionResponse>(`/admin/students/${id(userId)}/${action}`, {
    method: 'POST',
  });
}

// ─────────────── Enrollments ───────────────

export function createManualEnrollment(
  input: CreateManualEnrollmentRequest,
): Promise<AdminEnrollment> {
  return apiData<AdminEnrollment>('/admin/enrollments', { method: 'POST', json: input });
}

export function revokeEnrollment(
  enrollmentId: string,
  input: RevokeEnrollmentRequest,
): Promise<AdminEnrollment> {
  return apiData<AdminEnrollment>(`/admin/enrollments/${id(enrollmentId)}/revoke`, {
    method: 'POST',
    json: input,
  });
}

export function extendEnrollment(
  enrollmentId: string,
  input: ExtendEnrollmentRequest,
): Promise<AdminEnrollment> {
  return apiData<AdminEnrollment>(`/admin/enrollments/${id(enrollmentId)}/extend`, {
    method: 'POST',
    json: input,
  });
}

export const adminStudentKeys = {
  all: ['admin', 'students'] as const,
  list: (params: AdminStudentListParams) => ['admin', 'students', 'list', params] as const,
  detail: (userId: string) => ['admin', 'students', 'detail', userId] as const,
  courseOptions: ['admin', 'students', 'course-options'] as const,
};
