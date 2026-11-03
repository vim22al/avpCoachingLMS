import { leadRequestSchema } from '@avp/shared';
import { useMutation } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Field, Input } from '../../components/ui/Input';
import { errorMessage, zodFieldErrors } from '../../lib/form-errors';
import { submitLead } from './api';
import { Honeypot } from './Honeypot';

/** Footer sign-up for course news (POST /leads). */
export function NewsletterForm() {
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [clientError, setClientError] = useState<string | undefined>();

  const signUp = useMutation({ mutationFn: submitLead });

  if (signUp.isSuccess) {
    return (
      <Alert variant="success" title="Thanks for signing up">
        We'll email you when there's something new.
      </Alert>
    );
  }

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = leadRequestSchema.safeParse({ email, website });
    if (!parsed.success) {
      signUp.reset();
      setClientError(zodFieldErrors(parsed.error).email ?? 'Enter a valid email address');
      return;
    }
    setClientError(undefined);
    signUp.mutate({ email: parsed.data.email, website });
  };

  return (
    <form noValidate onSubmit={submit} className="relative flex flex-col gap-2">
      <Field
        label="Get news about new courses"
        error={clientError ?? (signUp.isError ? errorMessage(signUp.error) : undefined)}
      >
        {(field) => (
          <div className="flex gap-2">
            <Input
              {...field}
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <Button type="submit" loading={signUp.isPending} className="shrink-0">
              Sign up
            </Button>
          </div>
        )}
      </Field>
      <Honeypot value={website} onChange={setWebsite} />
    </form>
  );
}
