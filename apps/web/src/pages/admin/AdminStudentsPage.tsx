import type { AdminStudentListItem, AdminStudentSort, UserStatus } from '@avp/shared';
import { ADMIN_STUDENT_SORTS, MAX_PAGE, USER_STATUSES } from '@avp/shared';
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
import { adminStudentKeys, fetchAdminStudents } from '../../features/admin-students/api';
import { StudentStatusBadge } from '../../features/admin-students/labels';
import { usePageTitle } from '../../hooks/usePageTitle';
import { cn } from '../../lib/cn';
import { formatDateTime } from '../../lib/dates';

export const ADMIN_STUDENT_PAGE_SIZE = 20;

const SORT_LABELS: Record<AdminStudentSort, string> = {
  '-createdAt': 'Newest first',
  createdAt: 'Oldest first',
  name: 'Name A–Z',
  '-name': 'Name Z–A',
  '-lastLoginAt': 'Recently active',
  lastLoginAt: 'Least recently active',
};

function oneOf<T extends string>(values: readonly T[], value: string | null): T | undefined {
  return (values as readonly (string | null)[]).includes(value) ? (value as T) : undefined;
}

function readParams(searchParams: URLSearchParams) {
  const page = Number(searchParams.get('page'));
  const verified = searchParams.get('verified');
  return {
    q: searchParams.get('q')?.trim().slice(0, 100) ?? '',
    status: oneOf<UserStatus>(USER_STATUSES, searchParams.get('status')),
    verified: verified === 'true' ? true : verified === 'false' ? false : undefined,
    sort: oneOf<AdminStudentSort>(ADMIN_STUDENT_SORTS, searchParams.get('sort')) ?? '-createdAt',
    page: Number.isInteger(page) && page > 1 ? Math.min(page, MAX_PAGE) : 1,
  };
}

const columns: TableColumn<AdminStudentListItem>[] = [
  {
    key: 'name',
    header: 'Student',
    render: (row) => (
      <span className="flex flex-col">
        <Link
          to={`/admin/students/${encodeURIComponent(row.id)}`}
          className="font-semibold text-primary"
        >
          {row.name}
        </Link>
        <span className="text-xs break-all text-muted">{row.email}</span>
      </span>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    render: (row) => (
      <span className="inline-flex flex-wrap justify-end gap-1 md:justify-start">
        <StudentStatusBadge status={row.status} />
        {!row.emailVerified && <Badge variant="warning">Unverified</Badge>}
      </span>
    ),
  },
  {
    key: 'courses',
    header: 'Courses',
    render: (row) => (
      <span className="tabular-nums">
        {row.activeEnrollmentCount} active
        {row.enrollmentCount > row.activeEnrollmentCount && (
          <span className="block text-xs text-muted">{row.enrollmentCount} in total</span>
        )}
      </span>
    ),
  },
  {
    key: 'lastLoginAt',
    header: 'Last login',
    hideOnMobile: true,
    render: (row) => (row.lastLoginAt ? formatDateTime(row.lastLoginAt) : 'Never'),
  },
  {
    key: 'createdAt',
    header: 'Joined',
    hideOnMobile: true,
    render: (row) => formatDateTime(row.createdAt),
  },
];

/** /admin/students — every student account, with filters kept in the URL. */
export function AdminStudentsPage() {
  usePageTitle('Students');
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);
  const filtered = params.q !== '' || params.status !== undefined || params.verified !== undefined;
  const listParams = {
    q: params.q || undefined,
    status: params.status,
    verified: params.verified,
    sort: params.sort,
    page: params.page,
    pageSize: ADMIN_STUDENT_PAGE_SIZE,
  };
  const students = useQuery({
    queryKey: adminStudentKeys.list(listParams),
    queryFn: () => fetchAdminStudents(listParams),
    placeholderData: keepPreviousData,
  });

  const update = (changes: Partial<Record<'q' | 'status' | 'verified' | 'sort', string>>) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value && !(key === 'sort' && value === '-createdAt')) next.set(key, value);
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
    return text ? `/admin/students?${text}` : '/admin/students';
  };

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold text-ink">Students</h1>

      <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 lg:flex-row lg:items-end">
        <SearchForm key={params.q} initial={params.q} onSearch={(q) => update({ q })} />
        <Field label="Status" className="lg:w-40">
          {(field) => (
            <Select
              {...field}
              value={params.status ?? ''}
              onChange={(event) => update({ status: event.target.value })}
            >
              <option value="">All</option>
              <option value="ACTIVE">Active</option>
              <option value="SUSPENDED">Suspended</option>
            </Select>
          )}
        </Field>
        <Field label="Email" className="lg:w-40">
          {(field) => (
            <Select
              {...field}
              value={params.verified === undefined ? '' : String(params.verified)}
              onChange={(event) => update({ verified: event.target.value })}
            >
              <option value="">All</option>
              <option value="true">Verified</option>
              <option value="false">Not verified</option>
            </Select>
          )}
        </Field>
        <Field label="Sort" className="lg:w-48">
          {(field) => (
            <Select
              {...field}
              value={params.sort}
              onChange={(event) => update({ sort: event.target.value })}
            >
              {ADMIN_STUDENT_SORTS.map((sort) => (
                <option key={sort} value={sort}>
                  {SORT_LABELS[sort]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      {students.isError ? (
        <ErrorState
          title="We couldn't load the students"
          message="Check your connection and try again."
          onRetry={() => void students.refetch()}
        />
      ) : (
        <div
          className={cn('flex flex-col gap-6', students.isPlaceholderData && 'opacity-60')}
          aria-busy={students.isPlaceholderData || undefined}
        >
          <Table
            caption="Students"
            columns={columns}
            rows={students.data?.data ?? []}
            getRowKey={(row) => row.id}
            loading={students.isPending}
            emptyTitle={filtered ? 'No students match these filters' : 'No students yet'}
            emptyDescription={
              filtered
                ? 'Try a different search or filter.'
                : 'Students appear here as soon as they register.'
            }
            emptyAction={
              filtered ? (
                <ButtonLink to="/admin/students" variant="secondary">
                  Clear filters
                </ButtonLink>
              ) : undefined
            }
          />
          {students.data && (
            <Pagination
              label="Student list pages"
              page={students.data.meta.page}
              totalPages={students.data.meta.totalPages}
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
      <Field label="Name or email" className="flex-1">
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
