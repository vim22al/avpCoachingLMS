import type { CertificateVerification } from '@avp/shared';
import { certificateNumberSchema } from '@avp/shared';
import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, CircleX, Search } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Button } from '../components/ui/Button';
import { Container } from '../components/ui/Container';
import { ErrorState } from '../components/ui/ErrorState';
import { Field, Input } from '../components/ui/Input';
import { Skeleton } from '../components/ui/Skeleton';
import { certificateKeys, verifyCertificate, verifyPath } from '../features/certificates/api';
import { usePageTitle } from '../hooks/usePageTitle';
import { isApiError } from '../lib/api-client';
import { formatDate } from '../lib/dates';

function VerifyForm({ initial }: { initial: string }) {
  const navigate = useNavigate();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | undefined>();

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = certificateNumberSchema.safeParse(value);
    if (!parsed.success) {
      setError('Enter the number printed on the certificate, e.g. CERT-ABCD-EFGH-JKMN-PQRS.');
      return;
    }
    setError(undefined);
    void navigate(verifyPath(parsed.data));
  };

  return (
    <form role="search" noValidate onSubmit={submit} className="flex items-start gap-2">
      <Field label="Certificate number" error={error} className="flex-1">
        {(field) => (
          <Input
            {...field}
            value={value}
            maxLength={40}
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="CERT-XXXX-XXXX-XXXX-XXXX"
            className="font-mono"
            onChange={(event) => setValue(event.target.value)}
          />
        )}
      </Field>
      <Button type="submit" className="mt-7">
        <Search aria-hidden="true" className="size-4" />
        Verify
      </Button>
    </form>
  );
}

function Result({ result }: { result: CertificateVerification }) {
  const Icon = result.valid ? BadgeCheck : CircleX;
  return (
    <section
      aria-labelledby="verify-result"
      className={
        result.valid
          ? 'flex flex-col gap-4 rounded-xl border border-success/30 bg-success-light p-6'
          : 'flex flex-col gap-4 rounded-xl border border-danger/30 bg-danger-light p-6'
      }
    >
      <h2 id="verify-result" className="flex items-center gap-2 text-xl font-bold text-ink">
        <Icon
          aria-hidden="true"
          className={result.valid ? 'size-6 text-success' : 'size-6 text-danger'}
        />
        {result.valid ? 'Valid certificate' : 'This certificate has been revoked'}
      </h2>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted">Awarded to</dt>
          <dd className="font-semibold break-words text-ink">{result.studentName}</dd>
        </div>
        <div>
          <dt className="text-muted">Course</dt>
          <dd className="font-semibold break-words text-ink">{result.courseTitle}</dd>
        </div>
        <div>
          <dt className="text-muted">Issued on</dt>
          <dd className="font-semibold text-ink">{formatDate(result.issuedAt)}</dd>
        </div>
        <div>
          <dt className="text-muted">Certificate number</dt>
          <dd className="font-mono font-semibold break-all text-ink">{result.certificateNumber}</dd>
        </div>
      </dl>
      {!result.valid && (
        <p className="text-sm text-ink">
          It was issued but later withdrawn, so it no longer counts as proof of completion.
        </p>
      )}
    </section>
  );
}

function Verification({ certificateNumber }: { certificateNumber: string }) {
  const valid = certificateNumberSchema.safeParse(certificateNumber);
  const normalised = valid.success ? valid.data : certificateNumber;
  const verification = useQuery({
    queryKey: certificateKeys.verify(normalised),
    queryFn: () => verifyCertificate(normalised),
    enabled: valid.success,
    staleTime: 0,
    retry: (failures, error) => !isApiError(error, 'NOT_FOUND') && failures < 2,
  });

  if (!valid.success || isApiError(verification.error, 'NOT_FOUND')) {
    return (
      <section
        aria-labelledby="verify-result"
        className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-6"
      >
        <h2 id="verify-result" className="flex items-center gap-2 text-xl font-bold text-ink">
          <CircleX aria-hidden="true" className="size-6 text-danger" />
          No certificate found
        </h2>
        <p className="text-sm text-muted">
          There is no certificate with the number{' '}
          <span className="font-mono break-all text-ink">{certificateNumber}</span>. Check it
          against the certificate and try again.
        </p>
      </section>
    );
  }
  if (verification.isPending) {
    return (
      <div role="status">
        <span className="sr-only">Checking the certificate</span>
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  if (verification.isError) {
    return (
      <ErrorState
        title="We couldn't check this certificate"
        message="Check your connection and try again."
        onRetry={() => void verification.refetch()}
      />
    );
  }
  return <Result result={verification.data} />;
}

/** /verify and /verify/:number — public certificate verification (docs/API.md §4). */
export function VerifyCertificatePage() {
  const { number } = useParams();
  usePageTitle('Verify a certificate');

  return (
    <Container className="py-10 sm:py-14">
      <div className="mx-auto flex max-w-2xl flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-bold tracking-tight text-ink">Verify a certificate</h1>
          <p className="text-muted">
            Enter the number printed on a certificate of completion to check that it is genuine and
            still valid.
          </p>
        </div>
        <VerifyForm key={number ?? ''} initial={number ?? ''} />
        {number && <Verification key={number} certificateNumber={number} />}
      </div>
    </Container>
  );
}
