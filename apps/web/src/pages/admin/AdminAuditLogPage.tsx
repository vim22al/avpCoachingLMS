import type { AdminAuditLog } from '@avp/shared';
import { MAX_PAGE } from '@avp/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button, ButtonLink } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Input } from '../../components/ui/Input';
import { Pagination } from '../../components/ui/Pagination';
import { Table, type TableColumn } from '../../components/ui/Table';
import {
  auditKeys,
  compactJson,
  fetchAuditLogs,
  type AuditLogFilters,
} from '../../features/admin-audit/api';
import { readDay } from '../../features/admin-orders/date-filters';
import { usePageTitle } from '../../hooks/usePageTitle';
import { cn } from '../../lib/cn';
import { formatDateTime } from '../../lib/dates';
import { errorMessage } from '../../lib/form-errors';

const PAGE_SIZE = 50;
const FILTER_KEYS = ['actorUserId', 'action', 'entityType', 'entityId', 'from', 'to'] as const;
type FilterKey = (typeof FILTER_KEYS)[number];
const ACTION_PATTERN = /^[a-z0-9_.-]*$/i;

function readParams(searchParams: URLSearchParams) {
  const text = (key: FilterKey, max: number) =>
    searchParams.get(key)?.trim().slice(0, max) || undefined;
  const action = text('action', 80);
  const page = Number(searchParams.get('page'));
  const filters: AuditLogFilters = {
    actorUserId: text('actorUserId', 64),
    action: action && ACTION_PATTERN.test(action) ? action : undefined,
    entityType: text('entityType', 60),
    entityId: text('entityId', 191),
    from: readDay(searchParams.get('from')),
    to: readDay(searchParams.get('to')),
  };
  return { filters, page: Number.isInteger(page) && page > 1 ? Math.min(page, MAX_PAGE) : 1 };
}

function filterHref(changes: Partial<Record<FilterKey, string>>): string {
  const search = new URLSearchParams(changes);
  return `/admin/audit-log?${search.toString()}`;
}

const columns: TableColumn<AdminAuditLog>[] = [
  {
    key: 'createdAt',
    header: 'When',
    render: (row) => <span className="whitespace-nowrap">{formatDateTime(row.createdAt)}</span>,
  },
  {
    key: 'action',
    header: 'Action',
    render: (row) => <span className="font-mono text-xs break-all">{row.action}</span>,
  },
  {
    key: 'entity',
    header: 'Item',
    render: (row) => (
      <span className="flex flex-col">
        <span>{row.entityType}</span>
        {row.entityId && (
          <Link
            to={filterHref({ entityType: row.entityType, entityId: row.entityId })}
            className="font-mono text-xs break-all text-primary hover:underline"
            title="Show this item's history"
          >
            {row.entityId}
          </Link>
        )}
      </span>
    ),
  },
  {
    key: 'actor',
    header: 'By',
    render: (row) =>
      row.actor ? (
        <Link
          to={filterHref({ actorUserId: row.actor.id })}
          className="flex flex-col text-primary hover:underline"
          title="Show this person's actions"
        >
          <span>{row.actor.name}</span>
          <span className="text-xs break-all text-muted">{row.actor.email}</span>
        </Link>
      ) : (
        <span className="text-muted">System or visitor</span>
      ),
  },
  {
    key: 'metadata',
    header: 'Details',
    render: (row) => {
      const json = compactJson(row.metadata);
      return json ? (
        <code className="block max-w-md font-mono text-xs break-all whitespace-pre-wrap text-ink">
          {json}
        </code>
      ) : (
        <span className="text-muted">—</span>
      );
    },
  },
  {
    key: 'ipAddress',
    header: 'IP',
    hideOnMobile: true,
    render: (row) => <span className="font-mono text-xs">{row.ipAddress ?? '—'}</span>,
  },
];

/** /admin/audit-log — who changed what, newest first (secrets are redacted by the server). */
export function AdminAuditLogPage() {
  usePageTitle('Audit log');
  const [searchParams, setSearchParams] = useSearchParams();
  const { filters, page } = readParams(searchParams);
  const filtered = Object.values(filters).some((value) => value !== undefined);
  const params = { ...filters, page, pageSize: PAGE_SIZE };
  const logs = useQuery({
    queryKey: auditKeys.list(params),
    queryFn: () => fetchAuditLogs(params),
    placeholderData: keepPreviousData,
  });

  const hrefForPage = (next: number) => {
    const search = new URLSearchParams(searchParams);
    if (next > 1) search.set('page', String(next));
    else search.delete('page');
    const text = search.toString();
    return text ? `/admin/audit-log?${text}` : '/admin/audit-log';
  };

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold text-ink">Audit log</h1>
      <FilterForm
        key={searchParams.toString()}
        initial={filters}
        onApply={(next) => {
          const search = new URLSearchParams();
          for (const key of FILTER_KEYS) {
            const value = next[key]?.trim();
            if (value) search.set(key, value);
          }
          setSearchParams(search);
        }}
      />
      {logs.isError ? (
        <ErrorState
          title="We couldn't load the audit log"
          message={errorMessage(logs.error)}
          onRetry={() => void logs.refetch()}
        />
      ) : (
        <div
          className={cn('flex flex-col gap-6', logs.isPlaceholderData && 'opacity-60')}
          aria-busy={logs.isPlaceholderData || undefined}
        >
          <Table
            caption="Audit log entries"
            columns={columns}
            rows={logs.data?.data ?? []}
            getRowKey={(row) => row.id}
            loading={logs.isPending}
            emptyTitle={filtered ? 'No entries match these filters' : 'No entries yet'}
            emptyDescription={
              filtered ? 'Try fewer filters or a wider date range.' : 'Admin actions appear here.'
            }
            emptyAction={
              filtered ? (
                <ButtonLink to="/admin/audit-log" variant="secondary">
                  Clear filters
                </ButtonLink>
              ) : undefined
            }
          />
          {logs.data && (
            <Pagination
              label="Audit log pages"
              page={logs.data.meta.page}
              totalPages={logs.data.meta.totalPages}
              hrefForPage={hrefForPage}
            />
          )}
        </div>
      )}
    </div>
  );
}

function FilterForm({
  initial,
  onApply,
}: {
  initial: AuditLogFilters;
  onApply: (filters: AuditLogFilters) => void;
}) {
  const [values, setValues] = useState<Record<FilterKey, string>>(() => ({
    actorUserId: initial.actorUserId ?? '',
    action: initial.action ?? '',
    entityType: initial.entityType ?? '',
    entityId: initial.entityId ?? '',
    from: initial.from ?? '',
    to: initial.to ?? '',
  }));
  const [problem, setProblem] = useState<string | null>(null);
  const set = (key: FilterKey, value: string) =>
    setValues((current) => ({ ...current, [key]: value }));

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ACTION_PATTERN.test(values.action.trim())) {
      setProblem('Action: letters, digits, dots, hyphens and underscores only.');
      return;
    }
    if (values.from && values.to && values.from > values.to) {
      setProblem('The start date must be on or before the end date.');
      return;
    }
    setProblem(null);
    onApply(values);
  };

  return (
    <form
      noValidate
      onSubmit={submit}
      aria-label="Filter the audit log"
      className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4"
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Action starts with" hint="E.g. user. or payment.refund">
          {(field) => (
            <Input
              {...field}
              maxLength={80}
              spellCheck={false}
              value={values.action}
              onChange={(event) => set('action', event.target.value)}
            />
          )}
        </Field>
        <Field label="Item type" hint="E.g. User, Course, Order">
          {(field) => (
            <Input
              {...field}
              maxLength={60}
              value={values.entityType}
              onChange={(event) => set('entityType', event.target.value)}
            />
          )}
        </Field>
        <Field label="Item id">
          {(field) => (
            <Input
              {...field}
              maxLength={191}
              spellCheck={false}
              value={values.entityId}
              onChange={(event) => set('entityId', event.target.value)}
            />
          )}
        </Field>
        <Field label="Done by (user id)">
          {(field) => (
            <Input
              {...field}
              maxLength={64}
              spellCheck={false}
              value={values.actorUserId}
              onChange={(event) => set('actorUserId', event.target.value)}
            />
          )}
        </Field>
        <Field label="From" hint="India Standard Time">
          {(field) => (
            <Input
              {...field}
              type="date"
              value={values.from}
              max={values.to || undefined}
              onChange={(event) => set('from', event.target.value)}
            />
          )}
        </Field>
        <Field label="To">
          {(field) => (
            <Input
              {...field}
              type="date"
              value={values.to}
              min={values.from || undefined}
              onChange={(event) => set('to', event.target.value)}
            />
          )}
        </Field>
      </div>
      {problem && <Alert variant="error">{problem}</Alert>}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="secondary">
          Apply filters
        </Button>
        <ButtonLink to="/admin/audit-log" variant="ghost">
          Clear
        </ButtonLink>
      </div>
    </form>
  );
}
