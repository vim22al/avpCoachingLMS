import { oneTimeTokenSchema, passwordSchema } from '@avp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleCheck } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Link } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Field } from '../../components/ui/Input';
import { PasswordInput } from '../../components/ui/PasswordInput';
import { resetPassword } from '../../features/auth/api';
import { AuthCard, TEXT_LINK_CLASSES } from '../../features/auth/AuthCard';
import { PASSWORD_HINT } from '../../features/auth/constants';
import { refreshSignedInUser } from '../../features/auth/hooks';
import { useUrlToken } from '../../features/auth/useUrlToken';
import { useFocusFirstInvalid } from '../../hooks/useFocusFirstInvalid';
import { usePageTitle } from '../../hooks/usePageTitle';
import { isApiError } from '../../lib/api-client';
import { apiFieldErrors, formLevelError, type FieldErrors } from '../../lib/form-errors';

function InvalidLink() {
  return (
    <AuthCard title="Link invalid or expired">
      <div className="flex flex-col gap-4 text-center">
        <p className="text-sm text-ink">
          This reset link is invalid, has already been used or has expired. Reset links work for 30
          minutes, and only the newest one works.
        </p>
        <ButtonLink to="/forgot-password" size="lg" className="w-full">
          Send a new link
        </ButtonLink>
      </div>
    </AuthCard>
  );
}

/** Opened from the emailed link `/reset-password#token=…`. */
export function ResetPasswordPage() {
  usePageTitle('Reset password');
  const token = useUrlToken();
  const queryClient = useQueryClient();
  const reset = useMutation({
    mutationFn: (password: string) => resetPassword(token ?? '', password),
    // Every session of the link's owner is revoked. This browser is signed out only if it was
    // signed in as that user, so re-read who (if anyone) is still signed in here.
    onSuccess: () => refreshSignedInUser(queryClient),
    onError: () => focusFirstInvalid(),
  });
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();

  if (!oneTimeTokenSchema.safeParse(token ?? '').success) return <InvalidLink />;

  const serverFieldErrors = apiFieldErrors(reset.error);
  if (isApiError(reset.error, 'INVALID_TOKEN') || serverFieldErrors.token) return <InvalidLink />;

  if (reset.isSuccess) {
    return (
      <AuthCard title="Password changed" focusTitle>
        <div className="flex flex-col items-center gap-4 text-center">
          <CircleCheck aria-hidden="true" className="size-12 text-success" />
          <p role="status" className="text-sm text-ink">
            Your password has been changed and every device has been signed out. Log in with your
            new password.
          </p>
          <ButtonLink to="/login" size="lg" className="w-full">
            Log in
          </ButtonLink>
        </div>
      </AuthCard>
    );
  }

  const fieldErrors = { ...serverFieldErrors, ...clientErrors };
  const formError = formLevelError(reset.error, ['password']);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const errors: FieldErrors = {};
    const parsed = passwordSchema.safeParse(password);
    if (!parsed.success) errors.password = parsed.error.issues[0]?.message;
    else if (confirm !== password) errors.confirm = 'The passwords do not match';
    setClientErrors(errors);
    if (Object.keys(errors).length > 0) {
      reset.reset();
      focusFirstInvalid();
      return;
    }
    reset.mutate(password);
  };

  return (
    <AuthCard
      title="Choose a new password"
      description="After the change, every device signed in to your account is logged out."
      footer={
        <p>
          <Link to="/login" className={TEXT_LINK_CLASSES}>
            Back to log in
          </Link>
        </p>
      }
    >
      <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        {formError && <Alert variant="error">{formError}</Alert>}
        <Field label="New password" hint={PASSWORD_HINT} error={fieldErrors.password} required>
          {(field) => (
            <PasswordInput
              {...field}
              name="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          )}
        </Field>
        <Field label="Confirm new password" error={fieldErrors.confirm} required>
          {(field) => (
            <PasswordInput
              {...field}
              name="confirm"
              autoComplete="new-password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
            />
          )}
        </Field>
        <Button type="submit" size="lg" loading={reset.isPending}>
          Change password
        </Button>
      </form>
    </AuthCard>
  );
}
