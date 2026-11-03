import { registerRequestSchema } from '@avp/shared';
import { MailCheck } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Field, Input } from '../../components/ui/Input';
import { PasswordInput } from '../../components/ui/PasswordInput';
import { AuthCard, TEXT_LINK_CLASSES } from '../../features/auth/AuthCard';
import { PASSWORD_HINT } from '../../features/auth/constants';
import { useRegister } from '../../features/auth/hooks';
import { useFocusFirstInvalid } from '../../hooks/useFocusFirstInvalid';
import { usePageTitle } from '../../hooks/usePageTitle';
import { isApiError } from '../../lib/api-client';
import {
  apiFieldErrors,
  formLevelError,
  zodFieldErrors,
  type FieldErrors,
} from '../../lib/form-errors';
import { safeNextPath } from '../../lib/safe-next';

export function RegisterPage() {
  usePageTitle('Create your account');
  const [searchParams] = useSearchParams();
  const next = safeNextPath(searchParams.get('next'));
  const loginLink = next ? `/login?next=${encodeURIComponent(next)}` : '/login';
  const register = useRegister();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();

  const serverFieldErrors = apiFieldErrors(register.error);
  const fieldErrors = { ...serverFieldErrors, ...clientErrors };
  // Owner decision D8: an existing email gets an explicit "already registered" answer.
  const alreadyRegistered = isApiError(register.error, 'CONFLICT');
  const formError = alreadyRegistered
    ? null
    : formLevelError(register.error, ['name', 'email', 'password']);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = registerRequestSchema.safeParse({ name, email, password });
    if (!parsed.success) {
      register.reset();
      setClientErrors(zodFieldErrors(parsed.error));
      focusFirstInvalid();
      return;
    }
    setClientErrors({});
    register.mutate(parsed.data, { onError: focusFirstInvalid });
  };

  if (register.isSuccess) {
    return (
      <AuthCard title="Check your email" focusTitle>
        <div className="flex flex-col items-center gap-4 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-success-light text-success">
            <MailCheck aria-hidden="true" className="size-6" />
          </span>
          <p className="text-sm text-ink" role="status">
            Your account is ready. We've sent a verification link to{' '}
            <strong className="break-all">{register.data.email}</strong>. You can log in now and
            verify your email before buying a course.
          </p>
          <ButtonLink to={loginLink} size="lg" className="w-full">
            Log in
          </ButtonLink>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Create your account"
      description="Free to join. Preview lessons and buy courses when you're ready."
      footer={
        <p>
          Already have an account?{' '}
          <Link to={loginLink} className={TEXT_LINK_CLASSES}>
            Log in
          </Link>
        </p>
      }
    >
      <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        {formError && <Alert variant="error">{formError}</Alert>}
        {alreadyRegistered && (
          <Alert variant="error" title="This email is already registered">
            <Link to={loginLink} className={TEXT_LINK_CLASSES}>
              Log in instead
            </Link>{' '}
            or{' '}
            <Link to="/forgot-password" className={TEXT_LINK_CLASSES}>
              reset your password
            </Link>
            .
          </Alert>
        )}

        <Field label="Full name" error={fieldErrors.name} required>
          {(field) => (
            <Input
              {...field}
              name="name"
              autoComplete="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>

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

        <Field label="Password" hint={PASSWORD_HINT} error={fieldErrors.password} required>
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

        <Button type="submit" size="lg" loading={register.isPending}>
          Create account
        </Button>
      </form>
    </AuthCard>
  );
}
