import { forgotPasswordRequestSchema } from '@avp/shared';
import { useMutation } from '@tanstack/react-query';
import { MailCheck } from 'lucide-react';
import { useState, type SubmitEvent, type ReactNode } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Field, Input } from '../../components/ui/Input';
import { useFocusFirstInvalid } from '../../hooks/useFocusFirstInvalid';
import { useFocusOnMount } from '../../hooks/useFocusOnMount';
import {
  apiFieldErrors,
  formLevelError,
  zodFieldErrors,
  type FieldErrors,
} from '../../lib/form-errors';

interface EmailLinkRequestFormProps {
  /** Calls the endpoint; it always answers 204 so it never reveals whether an account exists. */
  request: (email: string) => Promise<void>;
  submitLabel: string;
  /** Shown once the request is accepted. */
  sentMessage: (email: string) => ReactNode;
}

// Replaces the form, so it takes focus (the submit button it replaces had it).
function SentMessage({ children }: { children: ReactNode }) {
  const ref = useFocusOnMount<HTMLDivElement>();
  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-success-light text-success">
        <MailCheck aria-hidden="true" className="size-6" />
      </span>
      <div ref={ref} tabIndex={-1} role="status" className="text-sm text-ink focus:outline-none">
        {children}
      </div>
    </div>
  );
}

/** "Enter your email and we'll send a link" — forgot password and device reset. */
export function EmailLinkRequestForm({
  request,
  submitLabel,
  sentMessage,
}: EmailLinkRequestFormProps) {
  const mutation = useMutation({ mutationFn: request });
  const [email, setEmail] = useState('');
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();

  const fieldErrors = { ...apiFieldErrors(mutation.error), ...clientErrors };
  const formError = formLevelError(mutation.error, ['email']);

  if (mutation.isSuccess) return <SentMessage>{sentMessage(mutation.variables)}</SentMessage>;

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Same rules as every email field (forgot-password and device-reset share the shape).
    const parsed = forgotPasswordRequestSchema.safeParse({ email });
    if (!parsed.success) {
      mutation.reset();
      setClientErrors(zodFieldErrors(parsed.error));
      focusFirstInvalid();
      return;
    }
    setClientErrors({});
    mutation.mutate(parsed.data.email, { onError: focusFirstInvalid });
  };

  return (
    <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      {formError && <Alert variant="error">{formError}</Alert>}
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
      <Button type="submit" size="lg" loading={mutation.isPending}>
        {submitLabel}
      </Button>
    </form>
  );
}
