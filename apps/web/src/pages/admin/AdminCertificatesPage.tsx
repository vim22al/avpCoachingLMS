import type { AdminCertificate } from '@avp/shared';
import { CERTIFICATE_STATES, MAX_PAGE, revokeCertificateRequestSchema } from '@avp/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, Search } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Input, Select, Textarea } from '../../components/ui/Input';
import { Pagination } from '../../components/ui/Pagination';
import { Table, type TableColumn } from '../../components/ui/Table';
import {
  certificateKeys,
  fetchAdminCertificates,
  revokeCertificate,
  verifyPath,
  type CertificateState,
} from '../../features/certificates/api';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { isApiError } from '../../lib/api-client';
import { cn } from '../../lib/cn';
import { formatDate, formatDateTime } from '../../lib/dates';
import { apiFieldErrors, formLevelError } from '../../lib/form-errors';

export const ADMIN_CERTIFICATE_PAGE_SIZE = 20;

function readParams(searchParams: URLSearchParams) {
  const page = Number(searchParams.get('page'));
  const state = searchParams.get('state');
  return {
    q: searchParams.get('q')?.trim().slice(0, 100) ?? '',
    state: (CERTIFICATE_STATES as readonly (string | null)[]).includes(state)
      ? (state as CertificateState)
      : undefined,
    page: Number.isInteger(page) && page > 1 ? Math.min(page, MAX_PAGE) : 1,
  };
}

function RevokeDialog({
  certificate,
  onClose,
}: {
  certificate: AdminCertificate;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [reason, setReason] = useState('');
  const [clientError, setClientError] = useState<string | undefined>();
  const revoke = useMutation({
    mutationFn: (value: string) => revokeCertificate(certificate.id, value),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: certificateKeys.admin });
      toast({ variant: 'success', title: `Certificate ${certificate.certificateNumber} revoked` });
      onClose();
    },
  });
  const error = clientError ?? apiFieldErrors(revoke.error).reason;
  const formError = formLevelError(revoke.error, ['reason']);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = revokeCertificateRequestSchema.safeParse({ reason });
    if (!parsed.success) {
      setClientError(parsed.error.issues[0]?.message);
      return;
    }
    setClientError(undefined);
    revoke.mutate(parsed.data.reason);
  };

  return (
    <Dialog
      open
      role="alertdialog"
      title="Revoke this certificate?"
      initialFocus="textarea"
      description={
        <>
          {certificate.user.name}’s certificate for “{certificate.course.title}” (
          <span className="font-mono">{certificate.certificateNumber}</span>) will show as revoked
          on the public verification page at once. It is not re-issued automatically.
        </>
      }
      onClose={onClose}
    >
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {formError && <Alert variant="error">{formError}</Alert>}
        <Field
          label="Reason"
          required
          error={error}
          hint="Kept in the audit log; not shown to the student."
        >
          {(field) => (
            <Textarea
              {...field}
              rows={3}
              maxLength={200}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          )}
        </Field>
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" loading={revoke.isPending}>
            Revoke certificate
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function SearchForm({ initial, onSearch }: { initial: string; onSearch: (q: string) => void }) {
  const [value, setValue] = useState(initial);
  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSearch(value.trim());
  };
  return (
    <form role="search" onSubmit={onSubmit} className="flex flex-1 items-end gap-2">
      <Field label="Number, student name or email" className="flex-1">
        {(field) => (
          <Input
            {...field}
            type="search"
            maxLength={100}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        )}
      </Field>
      <Button type="submit" variant="secondary" aria-label="Search">
        <Search aria-hidden="true" className="size-5" />
      </Button>
    </form>
  );
}

/** /admin/certificates — issued certificates, with search and revocation. */
export function AdminCertificatesPage() {
  usePageTitle('Certificates');
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);
  const filtered = params.q !== '' || params.state !== undefined;
  const [revoking, setRevoking] = useState<AdminCertificate | null>(null);
  const listParams = {
    q: params.q || undefined,
    state: params.state,
    page: params.page,
    pageSize: ADMIN_CERTIFICATE_PAGE_SIZE,
  };
  const certificates = useQuery({
    queryKey: certificateKeys.adminList(listParams),
    queryFn: () => fetchAdminCertificates(listParams),
    placeholderData: keepPreviousData,
    retry: (failures, error) => !isApiError(error, 'NOT_FOUND') && failures < 2,
  });

  const update = (changes: Partial<Record<'q' | 'state', string>>) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      next.delete('page');
      return next;
    });
  };

  const hrefForPage = (page: number) => {
    const next = new URLSearchParams(searchParams);
    if (page > 1) next.set('page', String(page));
    else next.delete('page');
    const text = next.toString();
    return text ? `/admin/certificates?${text}` : '/admin/certificates';
  };

  const columns: TableColumn<AdminCertificate>[] = [
    {
      key: 'number',
      header: 'Certificate',
      render: (row) => (
        <span className="flex flex-col">
          <Link
            to={verifyPath(row.certificateNumber)}
            className="font-mono text-sm font-semibold break-all text-primary hover:underline"
          >
            {row.certificateNumber}
          </Link>
          <span className="text-xs text-muted">Issued {formatDate(row.issuedAt)}</span>
        </span>
      ),
    },
    {
      key: 'student',
      header: 'Student',
      render: (row) => (
        <span className="flex flex-col">
          <Link
            to={`/admin/students/${encodeURIComponent(row.user.id)}`}
            className="font-semibold text-primary hover:underline"
          >
            {row.user.name}
          </Link>
          <span className="text-xs break-all text-muted">{row.user.email}</span>
        </span>
      ),
    },
    { key: 'course', header: 'Course', render: (row) => row.course.title },
    {
      key: 'state',
      header: 'Status',
      render: (row) =>
        row.revokedAt ? (
          <span className="flex flex-col items-end gap-1 md:items-start">
            <Badge variant="danger">Revoked</Badge>
            <span className="text-xs text-muted">
              {formatDateTime(row.revokedAt)}
              {row.revokedBy && ` by ${row.revokedBy.name}`}
              {row.revokedReason && ` — ${row.revokedReason}`}
            </span>
          </span>
        ) : (
          <Badge variant="success">Valid</Badge>
        ),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (row) =>
        row.revokedAt ? null : (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setRevoking(row)}
            aria-label={`Revoke certificate ${row.certificateNumber}`}
          >
            Revoke
          </Button>
        ),
    },
  ];

  const disabled = isApiError(certificates.error, 'NOT_FOUND');

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold text-ink">Certificates</h1>

      {disabled ? (
        <EmptyState
          icon={Award}
          title="Certificates are switched off"
          description="Turn on the Certificates feature in Settings to issue and manage certificates. Certificates already issued can still be verified publicly."
          action={
            <ButtonLink to="/admin/settings" variant="secondary">
              Open settings
            </ButtonLink>
          }
        />
      ) : (
        <>
          <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 lg:flex-row lg:items-end">
            <SearchForm key={params.q} initial={params.q} onSearch={(q) => update({ q })} />
            <Field label="Status" className="lg:w-40">
              {(field) => (
                <Select
                  {...field}
                  value={params.state ?? ''}
                  onChange={(event) => update({ state: event.target.value })}
                >
                  <option value="">All</option>
                  <option value="valid">Valid</option>
                  <option value="revoked">Revoked</option>
                </Select>
              )}
            </Field>
          </div>

          {certificates.isError ? (
            <ErrorState
              title="We couldn't load the certificates"
              message="Check your connection and try again."
              onRetry={() => void certificates.refetch()}
            />
          ) : (
            <div
              className={cn('flex flex-col gap-6', certificates.isPlaceholderData && 'opacity-60')}
              aria-busy={certificates.isPlaceholderData || undefined}
            >
              <Table
                caption="Certificates"
                columns={columns}
                rows={certificates.data?.data ?? []}
                getRowKey={(row) => row.id}
                loading={certificates.isPending}
                emptyTitle={
                  filtered ? 'No certificates match these filters' : 'No certificates yet'
                }
                emptyDescription={
                  filtered
                    ? 'Try a different search or filter.'
                    : 'Certificates are issued when a student completes every lesson of a course.'
                }
                emptyAction={
                  filtered ? (
                    <ButtonLink to="/admin/certificates" variant="secondary">
                      Clear filters
                    </ButtonLink>
                  ) : undefined
                }
              />
              {certificates.data && (
                <Pagination
                  label="Certificate list pages"
                  page={certificates.data.meta.page}
                  totalPages={certificates.data.meta.totalPages}
                  hrefForPage={hrefForPage}
                />
              )}
            </div>
          )}
        </>
      )}

      {revoking && <RevokeDialog certificate={revoking} onClose={() => setRevoking(null)} />}
    </div>
  );
}
