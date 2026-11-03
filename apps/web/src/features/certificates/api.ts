import type {
  AdminCertificate,
  AdminCertificateListResponse,
  CertificateDetail,
  CertificateVerification,
  MyCertificate,
} from '@avp/shared';
import type { CERTIFICATE_STATES } from '@avp/shared';
import { apiData, apiRequest } from '../../lib/api-client';
import { queryString } from '../../lib/query-string';

// Certificates of completion (docs/API.md §4 and §9), behind the `certificates` feature flag:
// the student and admin routes answer 404 while it is off. Public verification keeps working
// for certificates already issued.

const id = (value: string) => encodeURIComponent(value);

export function fetchMyCertificates(): Promise<MyCertificate[]> {
  return apiData<MyCertificate[]>('/me/certificates');
}

export function fetchMyCertificate(certificateId: string): Promise<CertificateDetail> {
  return apiData<CertificateDetail>(`/me/certificates/${id(certificateId)}`);
}

/** GET /certificates/:number — public; unknown numbers are 404. */
export function verifyCertificate(certificateNumber: string): Promise<CertificateVerification> {
  return apiData<CertificateVerification>(`/certificates/${id(certificateNumber)}`);
}

export type CertificateState = (typeof CERTIFICATE_STATES)[number];

export interface AdminCertificateListParams {
  q?: string;
  state?: CertificateState;
  page?: number;
  pageSize?: number;
}

export function fetchAdminCertificates(
  params: AdminCertificateListParams,
): Promise<AdminCertificateListResponse> {
  return apiRequest<AdminCertificateListResponse>(
    `/admin/certificates${queryString({ ...params })}`,
  );
}

export function revokeCertificate(
  certificateId: string,
  reason: string,
): Promise<AdminCertificate> {
  return apiData<AdminCertificate>(`/admin/certificates/${id(certificateId)}/revoke`, {
    method: 'POST',
    json: { reason },
  });
}

/** The web app's public verification page for a certificate number. */
export function verifyPath(certificateNumber?: string): string {
  return certificateNumber ? `/verify/${encodeURIComponent(certificateNumber)}` : '/verify';
}

export const certificateKeys = {
  mine: ['student', 'certificates'] as const,
  detail: (certificateId: string) => ['student', 'certificates', certificateId] as const,
  verify: (certificateNumber: string) => ['certificates', 'verify', certificateNumber] as const,
  admin: ['admin', 'certificates'] as const,
  adminList: (params: AdminCertificateListParams) =>
    ['admin', 'certificates', 'list', params] as const,
};
