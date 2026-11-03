import { oneTimeTokenSchema } from '@avp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, LinkIcon } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Spinner } from '../../components/ui/Spinner';
import { verifyEmail } from '../../features/auth/api';
import { AuthCard } from '../../features/auth/AuthCard';
import { homePathFor } from '../../features/auth/guards';
import { useAuth } from '../../features/auth/hooks';
import { authKeys } from '../../features/auth/query-keys';
import { ResendVerificationButton } from '../../features/auth/ResendVerificationButton';
import { useUrlToken } from '../../features/auth/useUrlToken';
import { usePageTitle } from '../../hooks/usePageTitle';
import { isApiError } from '../../lib/api-client';
import { errorMessage } from '../../lib/form-errors';

/** Opened from the emailed link `/verify-email#token=…`; verifies straight away. */
export function VerifyEmailPage() {
  usePageTitle('Verify your email');
  const token = useUrlToken();
  const tokenIsWellFormed = oneTimeTokenSchema.safeParse(token ?? '').success;
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const verify = useMutation({
    mutationFn: verifyEmail,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.me }),
  });

  // Tokens are single-use, so make sure it is only ever sent once (StrictMode re-runs effects).
  const sent = useRef(false);
  const { mutate } = verify;
  useEffect(() => {
    if (sent.current || !token || !tokenIsWellFormed) return;
    sent.current = true;
    mutate(token);
  }, [token, tokenIsWellFormed, mutate]);

  if (verify.isSuccess) {
    return (
      <AuthCard title="Email verified" focusTitle>
        <div className="flex flex-col items-center gap-4 text-center">
          <CircleCheck aria-hidden="true" className="size-12 text-success" />
          <p role="status" className="text-sm text-ink">
            Thanks! Your email address is confirmed. You can now buy courses.
          </p>
          {user ? (
            <ButtonLink to={homePathFor(user)} size="lg" className="w-full">
              Go to your dashboard
            </ButtonLink>
          ) : (
            <ButtonLink to="/login" size="lg" className="w-full">
              Log in
            </ButtonLink>
          )}
        </div>
      </AuthCard>
    );
  }

  const linkProblem =
    !token || !tokenIsWellFormed || isApiError(verify.error, 'INVALID_TOKEN', 'VALIDATION_ERROR');

  if (linkProblem) {
    const alreadyVerified = user?.emailVerified === true;
    return (
      <AuthCard title={alreadyVerified ? 'Email already verified' : 'Link invalid or expired'}>
        <div className="flex flex-col items-center gap-4 text-center">
          <LinkIcon aria-hidden="true" className="size-10 text-muted" />
          {alreadyVerified ? (
            <p className="text-sm text-ink">Your email address is already confirmed.</p>
          ) : (
            <p className="text-sm text-ink">
              This verification link is invalid, has already been used or has expired. Links work
              for 24 hours, and only the newest one works.
            </p>
          )}
          {user && !alreadyVerified && <ResendVerificationButton size="lg" className="w-full" />}
          {user ? (
            <ButtonLink to={homePathFor(user)} variant="ghost" className="w-full">
              Go to your dashboard
            </ButtonLink>
          ) : (
            <>
              <p className="text-sm text-muted">Log in to get a new link.</p>
              <ButtonLink to="/login?next=%2Fdashboard" size="lg" className="w-full">
                Log in
              </ButtonLink>
            </>
          )}
        </div>
      </AuthCard>
    );
  }

  if (verify.isError) {
    return (
      <AuthCard title="Verify your email">
        <div className="flex flex-col gap-4">
          <Alert variant="error">{errorMessage(verify.error)}</Alert>
          <Button
            size="lg"
            onClick={() => {
              if (token) verify.mutate(token);
            }}
          >
            Try again
          </Button>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Verifying your email">
      <div className="flex justify-center py-6 text-primary">
        <Spinner size="lg" label="Verifying your email" />
      </div>
    </AuthCard>
  );
}
