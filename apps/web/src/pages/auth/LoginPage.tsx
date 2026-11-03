import type { DeviceLimitDevice } from '@avp/shared';
import { loginRequestSchema } from '@avp/shared';
import { MonitorSmartphone } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Field, Input } from '../../components/ui/Input';
import { PasswordInput } from '../../components/ui/PasswordInput';
import { AuthCard, TEXT_LINK_CLASSES } from '../../features/auth/AuthCard';
import { useLogin } from '../../features/auth/hooks';
import { useFocusFirstInvalid } from '../../hooks/useFocusFirstInvalid';
import { usePageTitle } from '../../hooks/usePageTitle';
import { isApiError } from '../../lib/api-client';
import { formatDateTime } from '../../lib/dates';
import {
  apiFieldErrors,
  formLevelError,
  zodFieldErrors,
  type FieldErrors,
} from '../../lib/form-errors';
import { safeNextPath } from '../../lib/safe-next';

function DeviceLimitNotice({ devices }: { devices: DeviceLimitDevice[] }) {
  return (
    <div role="alert" className="rounded-lg border border-warning/30 bg-warning-light p-4 text-sm">
      <p className="flex items-center gap-2 font-semibold text-ink">
        <MonitorSmartphone aria-hidden="true" className="size-5 text-warning" />
        You're signed in on too many devices
      </p>
      <p className="mt-1 text-ink">
        Your account is already in use on the maximum number of devices. To log in here, free up a
        device first:
      </p>
      {devices.length > 0 && (
        <ul aria-label="Signed-in devices" className="mt-3 flex flex-col gap-2">
          {devices.map((device, index) => (
            <li
              key={`${device.label}-${index}`}
              className="flex flex-wrap justify-between gap-x-4 rounded-md bg-surface px-3 py-2"
            >
              <span className="font-medium text-ink">{device.label}</span>
              <span className="text-muted">Last active {formatDateTime(device.lastSeenAt)}</span>
            </li>
          ))}
        </ul>
      )}
      <ul className="mt-3 list-disc space-y-1 pl-5 text-ink">
        <li>Log out on one of those devices, or remove it under Devices in your account there.</li>
        <li>Or get an email link that signs you out everywhere.</li>
      </ul>
      <ButtonLink to="/device-reset" variant="secondary" className="mt-4 w-full">
        Email me a sign-out link
      </ButtonLink>
    </div>
  );
}

export function LoginPage() {
  usePageTitle('Log in');
  const [searchParams] = useSearchParams();
  const next = safeNextPath(searchParams.get('next'));
  const login = useLogin();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();

  const serverFieldErrors = apiFieldErrors(login.error);
  const fieldErrors = { ...serverFieldErrors, ...clientErrors };
  const deviceLimit = isApiError(login.error, 'DEVICE_LIMIT_REACHED') ? login.error : null;
  // INVALID_CREDENTIALS is deliberately generic: it never says which of the two was wrong.
  const formError = deviceLimit ? null : formLevelError(login.error, ['email', 'password']);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = loginRequestSchema.safeParse({ email, password });
    if (!parsed.success) {
      login.reset();
      setClientErrors(zodFieldErrors(parsed.error));
      focusFirstInvalid();
      return;
    }
    setClientErrors({});
    // On success the cached user changes and RedirectIfAuthenticated moves on to `next`.
    login.mutate(parsed.data, { onError: focusFirstInvalid });
  };

  const registerLink = next ? `/register?next=${encodeURIComponent(next)}` : '/register';

  return (
    <AuthCard
      title="Log in"
      description={next ? 'Log in to continue.' : 'Welcome back. Log in to keep learning.'}
      footer={
        <p>
          New here?{' '}
          <Link to={registerLink} className={TEXT_LINK_CLASSES}>
            Create an account
          </Link>
        </p>
      }
    >
      <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        {formError && <Alert variant="error">{formError}</Alert>}
        {deviceLimit && <DeviceLimitNotice devices={deviceLimit.devices} />}

        <Field label="Email" error={fieldErrors.email} required>
          {(field) => (
            <Input
              {...field}
              type="email"
              name="email"
              autoComplete="email"
              inputMode="email"
              autoCapitalize="none"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          )}
        </Field>

        <Field label="Password" error={fieldErrors.password} required>
          {(field) => (
            <PasswordInput
              {...field}
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          )}
        </Field>

        <div className="-mt-1 text-right text-sm">
          <Link to="/forgot-password" className={TEXT_LINK_CLASSES}>
            Forgot password?
          </Link>
        </div>

        <Button type="submit" size="lg" loading={login.isPending}>
          Log in
        </Button>
      </form>
    </AuthCard>
  );
}
