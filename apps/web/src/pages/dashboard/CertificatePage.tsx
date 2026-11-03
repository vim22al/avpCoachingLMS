import type { CertificateDetail } from '@avp/shared';
import { useQuery } from '@tanstack/react-query';
import { Award, ChevronLeft, Printer } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/ErrorState';
import { Skeleton } from '../../components/ui/Skeleton';
import { certificateKeys, fetchMyCertificate, verifyPath } from '../../features/certificates/api';
import { usePageTitle } from '../../hooks/usePageTitle';
import { isApiError } from '../../lib/api-client';
import { formatDate } from '../../lib/dates';

function verifyUrl(certificateNumber: string): string {
  return `${window.location.origin}${verifyPath(certificateNumber)}`;
}

/** The certificate itself: what is printed (or saved as PDF from the print dialog). */
function CertificateSheet({ certificate }: { certificate: CertificateDetail }) {
  const url = verifyUrl(certificate.certificateNumber);
  return (
    <article
      aria-label="Certificate of completion"
      className="mx-auto flex w-full max-w-4xl flex-col items-center gap-6 rounded-xl border-8 border-double border-primary/40 bg-white px-6 py-10 text-center shadow-sm sm:px-12 sm:py-14 print:max-w-none print:rounded-none print:shadow-none"
    >
      <Award aria-hidden="true" className="size-12 text-primary" />
      <p className="text-sm font-semibold tracking-[0.3em] text-muted uppercase">
        Certificate of completion
      </p>
      <p className="text-base text-muted">This certifies that</p>
      <p className="text-3xl font-bold break-words text-ink sm:text-4xl">
        {certificate.studentName}
      </p>
      <p className="text-base text-muted">has successfully completed the course</p>
      <p className="text-2xl font-semibold break-words text-primary sm:text-3xl">
        {certificate.course.title}
      </p>
      <dl className="mt-4 grid w-full gap-4 text-sm sm:grid-cols-3">
        <div className="flex flex-col gap-1">
          <dt className="text-muted">Issued on</dt>
          <dd className="font-semibold text-ink">{formatDate(certificate.issuedAt)}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-muted">Issued by</dt>
          <dd className="font-semibold break-words text-ink">{certificate.issuerName}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-muted">Certificate number</dt>
          <dd className="font-mono font-semibold break-all text-ink">
            {certificate.certificateNumber}
          </dd>
        </div>
      </dl>
      <p className="text-xs break-all text-muted">
        Verify this certificate at <span className="font-medium text-ink">{url}</span>
      </p>
    </article>
  );
}

/**
 * /dashboard/certificates/:certificateId — a printable certificate. "Print / Save as PDF" opens
 * the browser's print dialog; the print styles leave out the dashboard around it.
 */
export function CertificatePage() {
  const { certificateId = '' } = useParams();
  const certificate = useQuery({
    queryKey: certificateKeys.detail(certificateId),
    queryFn: () => fetchMyCertificate(certificateId),
    retry: (failures, error) => !isApiError(error, 'NOT_FOUND') && failures < 2,
  });
  usePageTitle(certificate.data ? `Certificate: ${certificate.data.course.title}` : 'Certificate');

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link
          to="/dashboard/certificates"
          className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary hover:underline"
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
          All certificates
        </Link>
        {certificate.data && !certificate.data.revoked && (
          <Button onClick={() => window.print()}>
            <Printer aria-hidden="true" className="size-4" />
            Print / Save as PDF
          </Button>
        )}
      </div>

      {certificate.isPending ? (
        <div role="status">
          <span className="sr-only">Loading the certificate</span>
          <Skeleton className="mx-auto h-96 w-full max-w-4xl" />
        </div>
      ) : certificate.isError ? (
        isApiError(certificate.error, 'NOT_FOUND') ? (
          <ErrorState
            title="Certificate not found"
            message="It may have been removed, or certificates are not offered at the moment."
          />
        ) : (
          <ErrorState
            title="We couldn't load the certificate"
            message="Check your connection and try again."
            onRetry={() => void certificate.refetch()}
          />
        )
      ) : (
        <>
          {certificate.data.revoked && (
            <Alert variant="error" title="This certificate was revoked" className="print:hidden">
              {certificate.data.revokedAt &&
                `Revoked on ${formatDate(certificate.data.revokedAt)}. `}
              It is no longer valid. Contact support if you think this is a mistake.
            </Alert>
          )}
          <CertificateSheet certificate={certificate.data} />
        </>
      )}
    </div>
  );
}
