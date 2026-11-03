import type { ContactRequest } from '@avp/shared';
import { CONTACT_MESSAGE_MAX_LENGTH, contactRequestSchema } from '@avp/shared';
import { useMutation } from '@tanstack/react-query';
import { Clock, Mail, MapPin, Phone } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Container } from '../components/ui/Container';
import { Field, Input, Textarea } from '../components/ui/Input';
import { useAuth } from '../features/auth/hooks';
import { submitContact } from '../features/site/api';
import { Honeypot } from '../features/site/Honeypot';
import { useSite } from '../features/site/hooks';
import { useFocusFirstInvalid } from '../hooks/useFocusFirstInvalid';
import { useFocusOnMount } from '../hooks/useFocusOnMount';
import { useMetaDescription } from '../hooks/useMetaDescription';
import { usePageTitle } from '../hooks/usePageTitle';
import {
  apiFieldErrors,
  formLevelError,
  zodFieldErrors,
  type FieldErrors,
} from '../lib/form-errors';

const SHOWN_FIELDS = ['name', 'email', 'subject', 'message'];

function ContactDetails() {
  const contact = useSite()?.contact;
  if (!contact || !(contact.email || contact.phone || contact.address || contact.hours)) {
    return null;
  }
  return (
    <aside aria-labelledby="contact-details-heading" className="flex flex-col gap-3">
      <h2 id="contact-details-heading" className="text-lg font-semibold text-ink">
        Other ways to reach us
      </h2>
      <address className="flex flex-col gap-3 text-sm text-ink not-italic">
        {contact.email && (
          <a
            href={`mailto:${contact.email}`}
            className="inline-flex items-center gap-2 break-all text-primary hover:underline"
          >
            <Mail aria-hidden="true" className="size-4 shrink-0" />
            {contact.email}
          </a>
        )}
        {contact.phone && (
          <a
            href={`tel:${contact.phone.replace(/[^\d+]/g, '')}`}
            className="inline-flex items-center gap-2 text-primary hover:underline"
          >
            <Phone aria-hidden="true" className="size-4 shrink-0" />
            {contact.phone}
          </a>
        )}
        {contact.address && (
          <span className="inline-flex items-start gap-2 whitespace-pre-line">
            <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted" />
            {contact.address}
          </span>
        )}
        {contact.hours && (
          <span className="inline-flex items-center gap-2">
            <Clock aria-hidden="true" className="size-4 shrink-0 text-muted" />
            {contact.hours}
          </span>
        )}
      </address>
    </aside>
  );
}

function SentMessage({ email }: { email: string }) {
  const headingRef = useFocusOnMount<HTMLHeadingElement>();
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-success/30 bg-success-light p-6">
      <h2 ref={headingRef} tabIndex={-1} className="text-lg font-semibold text-ink">
        Thanks — your message is on its way
      </h2>
      <p className="text-ink">
        We'll reply to <strong className="break-all">{email}</strong>, usually within one working
        day.
      </p>
    </div>
  );
}

/** /contact — a visitor's message becomes a support ticket (POST /contact). */
export function ContactPage() {
  usePageTitle('Contact us');
  useMetaDescription('Questions about a course, a payment or your account? Send us a message.');
  const { user } = useAuth();
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();
  // null = not typed in yet, so a signed-in student's name and email show until they edit them.
  const [values, setValues] = useState<{
    name: string | null;
    email: string | null;
    subject: string;
    message: string;
  }>({ name: null, email: null, subject: '', message: '' });
  const [website, setWebsite] = useState('');
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const send = useMutation({ mutationFn: (input: ContactRequest) => submitContact(input) });

  const shown = {
    ...values,
    name: values.name ?? user?.name ?? '',
    email: values.email ?? user?.email ?? '',
  };
  const set = (key: keyof typeof values, value: string) =>
    setValues((current) => ({ ...current, [key]: value }));

  const errors: FieldErrors = { ...apiFieldErrors(send.error), ...clientErrors };
  const formError = formLevelError(send.error, SHOWN_FIELDS);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = contactRequestSchema.safeParse({ ...shown, website });
    if (!parsed.success) {
      send.reset();
      setClientErrors(zodFieldErrors(parsed.error));
      focusFirstInvalid();
      return;
    }
    setClientErrors({});
    send.mutate({ ...parsed.data, website });
  };

  return (
    <Container className="py-10 sm:py-14">
      <div className="grid gap-10 lg:grid-cols-[1fr_20rem]">
        <div className="flex max-w-2xl flex-col gap-6">
          <div className="flex flex-col gap-2">
            <h1 className="text-3xl font-bold tracking-tight text-ink">Contact us</h1>
            <p className="text-muted">
              Questions about a course, a payment or your account? Send us a message and we'll get
              back to you by email.
            </p>
          </div>
          {send.isSuccess ? (
            <SentMessage email={shown.email} />
          ) : (
            <form
              ref={formRef}
              noValidate
              onSubmit={submit}
              className="relative flex flex-col gap-4"
            >
              {formError && <Alert variant="error">{formError}</Alert>}
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Your name" required error={errors.name}>
                  {(field) => (
                    <Input
                      {...field}
                      autoComplete="name"
                      value={shown.name}
                      onChange={(event) => set('name', event.target.value)}
                    />
                  )}
                </Field>
                <Field label="Email" required error={errors.email}>
                  {(field) => (
                    <Input
                      {...field}
                      type="email"
                      autoComplete="email"
                      value={shown.email}
                      onChange={(event) => set('email', event.target.value)}
                    />
                  )}
                </Field>
              </div>
              <Field label="Subject" required error={errors.subject}>
                {(field) => (
                  <Input
                    {...field}
                    maxLength={200}
                    value={shown.subject}
                    onChange={(event) => set('subject', event.target.value)}
                  />
                )}
              </Field>
              <Field label="Message" required error={errors.message}>
                {(field) => (
                  <Textarea
                    {...field}
                    rows={6}
                    maxLength={CONTACT_MESSAGE_MAX_LENGTH}
                    value={shown.message}
                    onChange={(event) => set('message', event.target.value)}
                  />
                )}
              </Field>
              <Honeypot value={website} onChange={setWebsite} />
              <div>
                <Button type="submit" loading={send.isPending}>
                  Send message
                </Button>
              </div>
            </form>
          )}
        </div>
        <ContactDetails />
      </div>
    </Container>
  );
}
