import type { SupportTicketDetail } from '@avp/shared';
import { SUPPORT_MESSAGE_MAX_LENGTH, supportMessageRequestSchema } from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, SearchX } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Link, useParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button, ButtonLink } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Textarea } from '../../components/ui/Input';
import { Skeleton } from '../../components/ui/Skeleton';
import { fetchTicket, replyToTicket } from '../../features/student/api';
import { TicketStatusBadge, ticketCategoryLabel } from '../../features/student/labels';
import { studentKeys } from '../../features/student/query-keys';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { isApiError } from '../../lib/api-client';
import { cn } from '../../lib/cn';
import { formatDateTime } from '../../lib/dates';
import { apiFieldErrors, formLevelError, zodFieldErrors } from '../../lib/form-errors';

function ReplyForm({ ticket }: { ticket: SupportTicketDetail }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [body, setBody] = useState('');
  const [clientError, setClientError] = useState<string | undefined>();

  const reply = useMutation({
    mutationFn: (text: string) => replyToTicket(ticket.id, { body: text }),
    onSuccess: (updated) => {
      queryClient.setQueryData(studentKeys.ticket(updated.id), updated);
      void queryClient.invalidateQueries({ queryKey: [...studentKeys.tickets, 'list'] });
      setBody('');
      toast({ variant: 'success', title: 'Reply sent' });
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
      {formError && <Alert variant="error">{formError}</Alert>}
      <Field label="Your reply" required error={error}>
        {(field) => (
          <Textarea
            {...field}
            rows={4}
            value={body}
            maxLength={SUPPORT_MESSAGE_MAX_LENGTH}
            onChange={(event) => setBody(event.target.value)}
          />
        )}
      </Field>
      <div>
        <Button type="submit" loading={reply.isPending}>
          Send reply
        </Button>
      </div>
    </form>
  );
}

function Thread({ ticket }: { ticket: SupportTicketDetail }) {
  usePageTitle(ticket.subject);
  const closed = ticket.status === 'CLOSED';
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold break-words text-ink">{ticket.subject}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <TicketStatusBadge status={ticket.status} />
          {ticketCategoryLabel(ticket.category)} · opened {formatDateTime(ticket.createdAt)}
        </p>
      </div>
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
              {message.fromSupport ? 'Support' : 'You'} · {formatDateTime(message.createdAt)}
            </p>
            {/* Plain text, rendered escaped by React. */}
            <p className="whitespace-pre-line break-words text-ink">{message.body}</p>
          </li>
        ))}
      </ol>
      {closed ? (
        <Alert variant="info">
          This ticket is closed.{' '}
          <Link to="/dashboard/support" className="font-semibold underline">
            Open a new ticket
          </Link>{' '}
          if you still need help.
        </Alert>
      ) : (
        <ReplyForm ticket={ticket} />
      )}
    </div>
  );
}

/** /dashboard/support/:ticketId — one ticket's messages and a reply box. */
export function SupportTicketPage() {
  const { ticketId = '' } = useParams();
  const ticket = useQuery({
    queryKey: studentKeys.ticket(ticketId),
    queryFn: () => fetchTicket(ticketId),
  });

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link
          to="/dashboard/support"
          className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary hover:underline"
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
          All tickets
        </Link>
      </div>
      {ticket.isPending ? (
        <div role="status" className="flex flex-col gap-3">
          <span className="sr-only">Loading the ticket</span>
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : ticket.isError ? (
        isApiError(ticket.error, 'NOT_FOUND') ? (
          <>
            <h1 className="sr-only">Ticket not found</h1>
            <EmptyState
              icon={SearchX}
              title="We couldn't find that ticket"
              action={<ButtonLink to="/dashboard/support">Back to support</ButtonLink>}
            />
          </>
        ) : (
          <ErrorState
            title="We couldn't load this ticket"
            message="Check your connection and try again."
            onRetry={() => void ticket.refetch()}
          />
        )
      ) : (
        <Thread ticket={ticket.data} />
      )}
    </div>
  );
}
