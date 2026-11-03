import type { MyCertificate } from '@avp/shared';
import { useQuery } from '@tanstack/react-query';
import { Award } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '../../components/ui/Badge';
import { ButtonLink } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Skeleton } from '../../components/ui/Skeleton';
import { certificateKeys, fetchMyCertificates } from '../../features/certificates/api';
import { usePageTitle } from '../../hooks/usePageTitle';
import { isApiError } from '../../lib/api-client';
import { formatDate } from '../../lib/dates';

/** "Feature switched off" (the API answers 404 to every certificate route then). */
export function CertificatesUnavailable() {
  return (
    <EmptyState
      icon={Award}
      title="Certificates aren’t available"
      description="Certificates of completion are not offered at the moment."
      action={
        <ButtonLink to="/dashboard/courses" variant="secondary">
          My courses
        </ButtonLink>
      }
    />
  );
}

function CertificateRow({ certificate }: { certificate: MyCertificate }) {
  return (
    <li className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 sm:flex-row sm:items-center">
      <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary-light text-primary">
        <Award aria-hidden="true" className="size-6" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 className="font-semibold break-words text-ink">{certificate.course.title}</h2>
        <p className="text-sm text-muted">
          Issued {formatDate(certificate.issuedAt)} ·{' '}
          <span className="font-mono">{certificate.certificateNumber}</span>
        </p>
        {certificate.revoked && (
          <p>
            <Badge variant="danger">Revoked</Badge>
          </p>
        )}
      </div>
      <Link
        to={`/dashboard/certificates/${encodeURIComponent(certificate.id)}`}
        aria-label={`View the certificate for ${certificate.course.title}`}
        className="inline-flex min-h-11 items-center justify-center rounded-lg border border-border px-4 text-sm font-semibold text-ink hover:bg-background"
      >
        View
      </Link>
    </li>
  );
}

/** /dashboard/certificates — the student's certificates of completion, newest first. */
export function CertificatesPage() {
  usePageTitle('Certificates');
  const certificates = useQuery({
    queryKey: certificateKeys.mine,
    queryFn: fetchMyCertificates,
    retry: (failures, error) => !isApiError(error, 'NOT_FOUND') && failures < 2,
  });

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <h1 className="text-2xl font-bold text-ink">Certificates</h1>
      {certificates.isPending ? (
        <div role="status" className="flex flex-col gap-3">
          <span className="sr-only">Loading your certificates</span>
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : certificates.isError ? (
        isApiError(certificates.error, 'NOT_FOUND') ? (
          <CertificatesUnavailable />
        ) : (
          <ErrorState
            title="We couldn't load your certificates"
            message="Check your connection and try again."
            onRetry={() => void certificates.refetch()}
          />
        )
      ) : certificates.data.length === 0 ? (
        <EmptyState
          icon={Award}
          title="No certificates yet"
          description="Complete every lesson of a course to earn its certificate."
          action={<ButtonLink to="/dashboard/courses">Go to my courses</ButtonLink>}
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {certificates.data.map((certificate) => (
            <CertificateRow key={certificate.id} certificate={certificate} />
          ))}
        </ul>
      )}
    </div>
  );
}
