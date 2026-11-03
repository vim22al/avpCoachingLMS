import type { SupportTicketCategory, SupportTicketSummary } from '@avp/shared';
import {
  createSupportTicketRequestSchema,
  SUPPORT_MESSAGE_MAX_LENGTH,
  SUPPORT_SUBJECT_MAX_LENGTH,
  SUPPORT_TICKET_CATEGORIES,
} from '@avp/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Input, Select, Textarea } from '../../components/ui/Input';
import { Pagination } from '../../components/ui/Pagination';
import { Table, type TableColumn } from '../../components/ui/Table';
import { createTicket, fetchMyTickets } from '../../features/student/api';
import {
  TICKET_CATEGORY_LABELS,
  TicketStatusBadge,
  ticketCategoryLabel,
} from '../../features/student/labels';
import { studentKeys } from '../../features/student/query-keys';
import { useFocusFirstInvalid } from '../../hooks/useFocusFirstInvalid';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { formatDateTime } from '../../lib/dates';
import { pluralize } from '../../lib/duration';
import {
  apiFieldErrors,
  formLevelError,
  zodFieldErrors,
  type FieldErrors,
} from '../../lib/form-errors';

const FORM_FIELDS = ['subject', 'category', 'message'];

function NewTicketForm({ onCancel }: { onCancel: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState<SupportTicketCategory>('GENERAL');
  const [message, setMessage] = useState('');
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();

  const create = useMutation({
    mutationFn: createTicket,
    onSuccess: (ticket) => {
      queryClient.setQueryData(studentKeys.ticket(ticket.id), ticket);
      void queryClient.invalidateQueries({ queryKey: studentKeys.tickets });
      void queryClient.invalidateQueries({ queryKey: studentKeys.dashboard });
      toast({ variant: 'success', title: 'Ticket sent', description: 'We will reply here.' });
      void navigate(`/dashboard/support/${encodeURIComponent(ticket.id)}`);
    },
    onError: () => focusFirstInvalid(),
  });

  const errors = { ...apiFieldErrors(create.error), ...clientErrors };
  const formError = formLevelError(create.error, FORM_FIELDS);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = createSupportTicketRequestSchema.safeParse({ subject, category, message });
    if (!parsed.success) {
      create.reset();
      setClientErrors(zodFieldErrors(parsed.error));
      focusFirstInvalid();
      return;
    }
    setClientErrors({});
    create.mutate(parsed.data);
  };

  return (
    <section
      aria-labelledby="new-ticket-heading"
      className="rounded-xl border border-border bg-surface p-4 sm:p-6"
    >
      <h2 id="new-ticket-heading" className="mb-4 text-lg font-semibold text-ink">
        New support ticket
      </h2>
      <form ref={formRef} noValidate onSubmit={submit} className="flex max-w-2xl flex-col gap-4">
        {formError && <Alert variant="error">{formError}</Alert>}
        <Field label="Subject" required error={errors.subject}>
          {(field) => (
            <Input
              {...field}
              value={subject}
              maxLength={SUPPORT_SUBJECT_MAX_LENGTH}
              onChange={(event) => setSubject(event.target.value)}
            />
          )}
        </Field>
        <Field label="Topic" error={errors.category}>
          {(field) => (
            <Select
              {...field}
              value={category}
              onChange={(event) => setCategory(event.target.value as SupportTicketCategory)}
            >
              {SUPPORT_TICKET_CATEGORIES.map((value) => (
                <option key={value} value={value}>
                  {TICKET_CATEGORY_LABELS[value]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field
          label="Message"
          required
          error={errors.message}
          hint="Tell us what happened and which course it is about. Never share your password."
        >
          {(field) => (
            <Textarea
              {...field}
              rows={6}
              value={message}
              maxLength={SUPPORT_MESSAGE_MAX_LENGTH}
              onChange={(event) => setMessage(event.target.value)}
            />
          )}
        </Field>
        <div className="flex flex-col-reverse gap-3 sm:flex-row">
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" loading={create.isPending}>
            Send ticket
          </Button>
        </div>
      </form>
    </section>
  );
}

function pageFrom(value: string | null): number {
  const page = Number(value);
  return Number.isInteger(page) && page > 1 ? page : 1;
}

const columns: TableColumn<SupportTicketSummary>[] = [
  {
    key: 'subject',
    header: 'Subject',
    render: (row) => (
      <Link
        to={`/dashboard/support/${encodeURIComponent(row.id)}`}
        className="font-medium text-primary hover:underline"
      >
        {row.subject}
      </Link>
    ),
  },
  { key: 'category', header: 'Topic', render: (row) => ticketCategoryLabel(row.category) },
  { key: 'status', header: 'Status', render: (row) => <TicketStatusBadge status={row.status} /> },
  {
    key: 'messageCount',
    header: 'Messages',
    hideOnMobile: true,
    render: (row) => pluralize(row.messageCount, 'message'),
  },
  { key: 'updatedAt', header: 'Last update', render: (row) => formatDateTime(row.updatedAt) },
];

/** /dashboard/support — the student's support tickets and a form for a new one. */
export function SupportPage() {
  usePageTitle('Support');
  const [searchParams] = useSearchParams();
  const page = pageFrom(searchParams.get('page'));
  const [creating, setCreating] = useState(false);
  const tickets = useQuery({
    queryKey: studentKeys.ticketList(page),
    queryFn: () => fetchMyTickets(page),
    placeholderData: keepPreviousData,
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">Support</h1>
          <p className="mt-1 text-muted">Questions about a course, payment or your account.</p>
        </div>
        {!creating && (
          <Button onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" className="size-4" />
            New ticket
          </Button>
        )}
      </div>

      {creating && <NewTicketForm onCancel={() => setCreating(false)} />}

      {tickets.isError ? (
        <ErrorState
          title="We couldn't load your tickets"
          message="Check your connection and try again."
          onRetry={() => void tickets.refetch()}
        />
      ) : (
        <>
          <Table
            caption="Your support tickets"
            columns={columns}
            rows={tickets.data?.data ?? []}
            getRowKey={(row) => row.id}
            loading={tickets.isPending}
            emptyTitle="No tickets yet"
            emptyDescription="If something isn't working, open a ticket and we'll help."
          />
          {tickets.data && (
            <Pagination
              page={tickets.data.meta.page}
              totalPages={tickets.data.meta.totalPages}
              hrefForPage={(target) =>
                target > 1 ? `/dashboard/support?page=${target}` : '/dashboard/support'
              }
              label="Ticket pages"
            />
          )}
        </>
      )}
    </div>
  );
}
