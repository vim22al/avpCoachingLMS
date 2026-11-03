import type { AdminTicketListItem, TicketStatus } from '@avp/shared';
import { ADMIN_TICKET_CATEGORIES, MAX_PAGE, TICKET_STATUSES } from '@avp/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Badge } from '../../components/ui/Badge';
import { Button, ButtonLink } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Input, Select } from '../../components/ui/Input';
import { Pagination } from '../../components/ui/Pagination';
import { Table, type TableColumn } from '../../components/ui/Table';
import {
  adminSupportKeys,
  adminTicketCategoryLabel,
  fetchAdminTickets,
  TICKET_STATUS_LABELS,
} from '../../features/admin-support/api';
import { TicketStatusBadge } from '../../features/student/labels';
import { usePageTitle } from '../../hooks/usePageTitle';
import { cn } from '../../lib/cn';
import { formatDateTime } from '../../lib/dates';

const PAGE_SIZE = 20;
const ID_PATTERN = /^[\w-]{1,64}$/;

function readParams(searchParams: URLSearchParams) {
  const status = searchParams.get('status');
  const category = searchParams.get('category');
  const userId = searchParams.get('userId');
  const page = Number(searchParams.get('page'));
  return {
    q: searchParams.get('q')?.trim().slice(0, 100) ?? '',
    status: (TICKET_STATUSES as readonly (string | null)[]).includes(status)
      ? (status as TicketStatus)
      : undefined,
    category: (ADMIN_TICKET_CATEGORIES as readonly (string | null)[]).includes(category)
      ? (category ?? undefined)
      : undefined,
    userId: userId && ID_PATTERN.test(userId) ? userId : undefined,
    page: Number.isInteger(page) && page > 1 ? Math.min(page, MAX_PAGE) : 1,
  };
}

const columns: TableColumn<AdminTicketListItem>[] = [
  {
    key: 'subject',
    header: 'Subject',
    render: (row) => (
      <span className="flex flex-col">
        <Link
          to={`/admin/support/${encodeURIComponent(row.id)}`}
          className="font-semibold break-words text-primary"
        >
          {row.subject}
        </Link>
        <span className="text-xs text-muted">
          {adminTicketCategoryLabel(row.category)} · {row.messageCount}{' '}
          {row.messageCount === 1 ? 'message' : 'messages'}
        </span>
      </span>
    ),
  },
  {
    key: 'from',
    header: 'From',
    render: (row) => (
      <span className="flex flex-col">
        <span>
          {row.name} {!row.user && <Badge>Visitor</Badge>}
        </span>
        <span className="text-xs break-all text-muted">{row.email}</span>
      </span>
    ),
  },
  { key: 'status', header: 'Status', render: (row) => <TicketStatusBadge status={row.status} /> },
  {
    key: 'updatedAt',
    header: 'Last activity',
    hideOnMobile: true,
    render: (row) => formatDateTime(row.updatedAt),
  },
];

/** /admin/support — the support inbox (student tickets and contact-form messages). */
export function AdminSupportPage() {
  usePageTitle('Support inbox');
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);
  const filtered = Boolean(params.q || params.status || params.category || params.userId);
  const listParams = {
    q: params.q || undefined,
    status: params.status,
    category: params.category,
    userId: params.userId,
    page: params.page,
    pageSize: PAGE_SIZE,
  };
  const tickets = useQuery({
    queryKey: adminSupportKeys.list(listParams),
    queryFn: () => fetchAdminTickets(listParams),
    placeholderData: keepPreviousData,
  });

  const update = (changes: Partial<Record<'q' | 'status' | 'category' | 'userId', string>>) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      next.delete('page');
      return next;
    });
  };

  const hrefForPage = (page: number) => {
    const next = new URLSearchParams(searchParams);
    if (page > 1) next.set('page', String(page));
    else next.delete('page');
    const text = next.toString();
    return text ? `/admin/support?${text}` : '/admin/support';
  };

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold text-ink">Support inbox</h1>
      {params.userId && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          Showing one student’s tickets.
          <Button variant="ghost" size="sm" onClick={() => update({ userId: '' })}>
            Show everyone’s
          </Button>
        </p>
      )}

      <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 lg:flex-row lg:items-end">
        <SearchForm key={params.q} initial={params.q} onSearch={(q) => update({ q })} />
        <Field label="Status" className="lg:w-44">
          {(field) => (
            <Select
              {...field}
              value={params.status ?? ''}
              onChange={(event) => update({ status: event.target.value })}
            >
              <option value="">All statuses</option>
              {TICKET_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {TICKET_STATUS_LABELS[status]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Category" className="lg:w-48">
          {(field) => (
            <Select
              {...field}
              value={params.category ?? ''}
              onChange={(event) => update({ category: event.target.value })}
            >
              <option value="">All categories</option>
              {ADMIN_TICKET_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {adminTicketCategoryLabel(category)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      {tickets.isError ? (
        <ErrorState
          title="We couldn't load the tickets"
          message="Check your connection and try again."
          onRetry={() => void tickets.refetch()}
        />
      ) : (
        <div
          className={cn('flex flex-col gap-6', tickets.isPlaceholderData && 'opacity-60')}
          aria-busy={tickets.isPlaceholderData || undefined}
        >
          <Table
            caption="Support tickets"
            columns={columns}
            rows={tickets.data?.data ?? []}
            getRowKey={(row) => row.id}
            loading={tickets.isPending}
            emptyTitle={filtered ? 'No tickets match these filters' : 'No tickets yet'}
            emptyDescription={
              filtered
                ? 'Try a different search, status or category.'
                : 'Questions from students and the contact form appear here.'
            }
            emptyAction={
              filtered ? (
                <ButtonLink to="/admin/support" variant="secondary">
                  Clear filters
                </ButtonLink>
              ) : undefined
            }
          />
          {tickets.data && (
            <Pagination
              label="Ticket list pages"
              page={tickets.data.meta.page}
              totalPages={tickets.data.meta.totalPages}
              hrefForPage={hrefForPage}
            />
          )}
        </div>
      )}
    </div>
  );
}

function SearchForm({ initial, onSearch }: { initial: string; onSearch: (q: string) => void }) {
  const [value, setValue] = useState(initial);
  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSearch(value.trim());
  };
  return (
    <form role="search" onSubmit={onSubmit} className="flex flex-1 items-end gap-2">
      <Field label="Subject, name or email" className="flex-1">
        {(field) => (
          <Input
            {...field}
            type="search"
            maxLength={100}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        )}
      </Field>
      <Button type="submit" variant="secondary" aria-label="Search">
        <Search aria-hidden="true" className="size-5" />
      </Button>
    </form>
  );
}
