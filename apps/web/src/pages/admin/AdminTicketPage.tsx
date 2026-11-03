import type { AdminTicketDetail, TicketStatus } from '@avp/shared';
import {
  CONTACT_TICKET_CATEGORY,
  SUPPORT_MESSAGE_MAX_LENGTH,
  supportMessageRequestSchema,
  TICKET_STATUSES,
} from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Link, useParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardContent } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Select, Textarea } from '../../components/ui/Input';
import { Skeleton } from '../../components/ui/Skeleton';
import {
  adminSupportKeys,
  adminTicketCategoryLabel,
  fetchAdminTicket,
  replyAsSupport,
  TICKET_STATUS_LABELS,
  updateTicketStatus,
} from '../../features/admin-support/api';
import { TicketStatusBadge } from '../../features/student/labels';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { isApiError } from '../../lib/api-client';
import { cn } from '../../lib/cn';
import { formatDateTime } from '../../lib/dates';
import {
  apiFieldErrors,
  errorMessage,
  formLevelError,
  zodFieldErrors,
} from '../../lib/form-errors';

function useStoreTicket() {
  const queryClient = useQueryClient();
  return async (ticket: AdminTicketDetail) => {
    queryClient.setQueryData(adminSupportKeys.ticket(ticket.id), ticket);
    await queryClient.invalidateQueries({ queryKey: [...adminSupportKeys.all, 'list'] });
  };
}

function StatusForm({ ticket }: { ticket: AdminTicketDetail }) {
  const { toast } = useToast();
  const store = useStoreTicket();
  const [status, setStatus] = useState<TicketStatus>(ticket.status);
  const change = useMutation({
    mutationFn: (next: TicketStatus) => updateTicketStatus(ticket.id, next),
    onSuccess: async (updated) => {
      toast({
        variant: 'success',
        title: `Ticket marked ${TICKET_STATUS_LABELS[updated.status].toLowerCase()}`,
      });
      await store(updated);
    },
    onError: (error) =>
      toast({
        variant: 'error',
        title: 'Could not change the status',
        description: errorMessage(error),
      }),
  });

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (status !== ticket.status) change.mutate(status);
  };

  return (
    <form onSubmit={submit} className="flex items-end gap-2">
      <Field label="Status" className="w-44">
        {(field) => (
          <Select
            {...field}
            value={status}
            onChange={(event) => setStatus(event.target.value as TicketStatus)}
          >
            {TICKET_STATUSES.map((value) => (
              <option key={value} value={value}>
                {TICKET_STATUS_LABELS[value]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Button
        type="submit"
        variant="secondary"
        loading={change.isPending}
        disabled={status === ticket.status}
      >
        Update status
      </Button>
    </form>
  );
}

function ReplyForm({ ticket }: { ticket: AdminTicketDetail }) {
  const { toast } = useToast();
  const store = useStoreTicket();
  const [body, setBody] = useState('');
  const [notify, setNotify] = useState(true);
  const [status, setStatus] = useState<TicketStatus | ''>('');
  const [clientError, setClientError] = useState<string | undefined>();

  const reply = useMutation({
    mutationFn: (text: string) =>
      replyAsSupport(ticket.id, { body: text, notify, ...(status ? { status } : {}) }),
    onSuccess: async (updated) => {
      setBody('');
      setStatus('');
      toast({
        variant: 'success',
        title: 'Reply sent',
        description: notify ? `Emailed to ${updated.email}.` : 'Not emailed.',
      });
      await store(updated);
    },
  });

  const error = clientError ?? apiFieldErrors(reply.error).body;
  const formError = formLevelError(reply.error, ['body']);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = supportMessageRequestSchema.safeParse({ body });
    if (!parsed.success) {
      reply.reset();
      setClientError(zodFieldErrors(parsed.error).body);
      return;
    }
    setClientError(undefined);
    reply.mutate(parsed.data.body);
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold text-ink">Reply</h2>
      {formError && <Alert variant="error">{formError}</Alert>}
      <Field label="Your reply" required error={error}>
        {(field) => (
          <Textarea
            {...field}
            rows={5}
            value={body}
            maxLength={SUPPORT_MESSAGE_MAX_LENGTH}
            onChange={(event) => setBody(event.target.value)}
          />
        )}
      </Field>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <label className="flex items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            className="size-4"
            checked={notify}
            onChange={(event) => setNotify(event.target.checked)}
          />
          Email the reply to <span className="break-all">{ticket.email}</span>
        </label>
        <Field
          label="Then set status to"
          className="sm:w-52"
          hint={ticket.status === 'OPEN' ? 'Left as is, it becomes “In progress”.' : undefined}
        >
          {(field) => (
            <Select
              {...field}
              value={status}
              onChange={(event) => setStatus(event.target.value as TicketStatus | '')}
            >
              <option value="">Leave as is</option>
              {TICKET_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {TICKET_STATUS_LABELS[value]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <div>
        <Button type="submit" loading={reply.isPending}>
          Send reply
        </Button>
      </div>
    </form>
  );
}

function TicketView({ ticket }: { ticket: AdminTicketDetail }) {
  usePageTitle(ticket.subject);
  const contact = ticket.category === CONTACT_TICKET_CATEGORY || ticket.user === null;
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold break-words text-ink">{ticket.subject}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <TicketStatusBadge status={ticket.status} />
          {adminTicketCategoryLabel(ticket.category)} · opened {formatDateTime(ticket.createdAt)}
        </p>
      </div>

      <Card>
        <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex flex-col gap-1 text-sm">
            <span className="text-muted">From</span>
            <span className="flex flex-wrap items-center gap-2 font-medium text-ink">
              {ticket.user ? (
                <Link
                  to={`/admin/students/${encodeURIComponent(ticket.user.id)}`}
                  className="text-primary hover:underline"
                >
                  {ticket.name}
                </Link>
              ) : (
                ticket.name
              )}
              {contact && <Badge>Visitor, no account</Badge>}
            </span>
            <a href={`mailto:${ticket.email}`} className="break-all text-primary hover:underline">
              {ticket.email}
            </a>
          </div>
          <StatusForm key={ticket.status} ticket={ticket} />
        </CardContent>
      </Card>

      <ol aria-label="Messages" className="flex flex-col gap-3">
        {ticket.messages.map((message) => (
          <li
            key={message.id}
            className={cn(
              'rounded-xl border p-4',
              message.fromSupport
                ? 'border-primary/20 bg-primary-light'
                : 'border-border bg-surface',
            )}
          >
            <p className="mb-2 text-xs font-semibold text-muted">
              {message.fromSupport
                ? `Support${message.author ? ` (${message.author.name})` : ''}`
                : (message.author?.name ?? ticket.name)}{' '}
              · {formatDateTime(message.createdAt)}
            </p>
            {/* Plain text, rendered escaped by React. */}
            <p className="break-words whitespace-pre-line text-ink">{message.body}</p>
          </li>
        ))}
      </ol>

      {ticket.status === 'CLOSED' ? (
        <Alert variant="info">This ticket is closed. Change its status to reply again.</Alert>
      ) : (
        <ReplyForm ticket={ticket} />
      )}
    </div>
  );
}

/** /admin/support/:ticketId — the thread, a reply box and the status. */
export function AdminTicketPage() {
  const { ticketId = '' } = useParams();
  const ticket = useQuery({
    queryKey: adminSupportKeys.ticket(ticketId),
    queryFn: () => fetchAdminTicket(ticketId),
  });

  return (
    <div className="flex flex-col gap-4">
      <Link to="/admin/support" className="inline-flex items-center gap-1 text-sm text-muted">
        <ChevronLeft aria-hidden="true" className="size-4" />
        Support inbox
      </Link>
      {ticket.isPending ? (
        <div role="status" className="flex flex-col gap-3">
          <span className="sr-only">Loading the ticket</span>
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : ticket.isError ? (
        isApiError(ticket.error, 'NOT_FOUND') ? (
          <EmptyState title="Ticket not found" description="It may have been mistyped." />
        ) : (
          <ErrorState
            title="We couldn't load the ticket"
            message="Check your connection and try again."
            onRetry={() => void ticket.refetch()}
          />
        )
      ) : (
        <TicketView ticket={ticket.data} />
      )}
    </div>
  );
}
