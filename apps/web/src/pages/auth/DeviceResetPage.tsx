import { oneTimeTokenSchema } from '@avp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleCheck } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button, ButtonLink } from '../../components/ui/Button';
import { confirmDeviceReset, requestDeviceReset } from '../../features/auth/api';
import { AuthCard, TEXT_LINK_CLASSES } from '../../features/auth/AuthCard';
import { EmailLinkRequestForm } from '../../features/auth/EmailLinkRequestForm';
import { refreshSignedInUser } from '../../features/auth/hooks';
import { useUrlToken } from '../../features/auth/useUrlToken';
import { usePageTitle } from '../../hooks/usePageTitle';
import { isApiError } from '../../lib/api-client';
import { errorMessage } from '../../lib/form-errors';

function DeviceResetRequest() {
  return (
    <AuthCard
      title="Sign out of all devices"
      description="Hit the device limit and can't reach your other devices? We'll email you a one-time link that signs your account out everywhere, so you can log in here."
      footer={
        <p>
          <Link to="/login" className={TEXT_LINK_CLASSES}>
            Back to log in
          </Link>
        </p>
      }
    >
      <EmailLinkRequestForm
        request={requestDeviceReset}
        submitLabel="Email me the link"
        sentMessage={(email) => (
          <p>
            If an account exists for <strong className="break-all">{email}</strong>, we've sent a
            link to sign out all devices. Open it on this device, then log in again.
          </p>
        )}
      />
    </AuthCard>
  );
}

function DeviceResetConfirm({ token, onRequestNew }: { token: string; onRequestNew: () => void }) {
  const queryClient = useQueryClient();
  const confirm = useMutation({
    mutationFn: () => confirmDeviceReset(token),
    // Only the link owner's sessions end; re-read whether this browser is still signed in.
    onSuccess: () => refreshSignedInUser(queryClient),
  });

  if (confirm.isSuccess) {
    return (
      <AuthCard title="All devices signed out" focusTitle>
        <div className="flex flex-col items-center gap-4 text-center">
          <CircleCheck aria-hidden="true" className="size-12 text-success" />
          <p role="status" className="text-sm text-ink">
            Every device has been signed out of your account. You can log in again now.
          </p>
          <ButtonLink to="/login" size="lg" className="w-full">
            Log in
          </ButtonLink>
        </div>
      </AuthCard>
    );
  }

  if (isApiError(confirm.error, 'INVALID_TOKEN', 'VALIDATION_ERROR')) {
    return <InvalidLink onRequestNew={onRequestNew} />;
  }

  return (
    <AuthCard
      title="Sign out of all devices?"
      description="This logs your account out on every phone, tablet and computer. Your courses and progress are not affected."
    >
      <div className="flex flex-col gap-4">
        {confirm.error && <Alert variant="error">{errorMessage(confirm.error)}</Alert>}
        <Button size="lg" loading={confirm.isPending} onClick={() => confirm.mutate()}>
          Sign out all devices
        </Button>
        <ButtonLink to="/" variant="ghost">
          Cancel
        </ButtonLink>
      </div>
    </AuthCard>
  );
}

// A button rather than a link to /device-reset: this page stays mounted when only the URL's
// query or fragment changes, so it switches to the request form itself.
function InvalidLink({ onRequestNew }: { onRequestNew: () => void }) {
  return (
    <AuthCard title="Link invalid or expired">
      <div className="flex flex-col gap-4 text-center">
        <p className="text-sm text-ink">
          This link is invalid, has already been used or has expired. You can ask for a new one.
        </p>
        <Button size="lg" className="w-full" onClick={onRequestNew}>
          Send a new link
        </Button>
      </div>
    </AuthCard>
  );
}

/** `/device-reset` asks for the email link; `/device-reset#token=…` (from the email) confirms it. */
export function DeviceResetPage() {
  usePageTitle('Sign out of all devices');
  const token = useUrlToken();
  const [requestingNew, setRequestingNew] = useState(false);
  const onRequestNew = () => setRequestingNew(true);

  if (token === null || requestingNew) return <DeviceResetRequest />;
  if (!oneTimeTokenSchema.safeParse(token).success) {
    return <InvalidLink onRequestNew={onRequestNew} />;
  }
  return <DeviceResetConfirm token={token} onRequestNew={onRequestNew} />;
}
