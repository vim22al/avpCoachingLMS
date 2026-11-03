import type { AdminCourseListItem, AdminCourseSort, CourseStatus } from '@avp/shared';
import {
  ADMIN_COURSE_SORTS,
  COURSE_STATUSES,
  COURSE_TITLE_MAX_LENGTH,
  createCourseRequestSchema,
  MAX_PAGE,
} from '@avp/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Input, Select } from '../../components/ui/Input';
import { Pagination } from '../../components/ui/Pagination';
import { Table, type TableColumn } from '../../components/ui/Table';
import { createCourse, fetchAdminCourses } from '../../features/admin-courses/api';
import { storeCourse } from '../../features/admin-courses/hooks';
import { STATUS_LABELS, StatusBadge } from '../../features/admin-courses/labels';
import { adminCourseKeys } from '../../features/admin-courses/query-keys';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { cn } from '../../lib/cn';
import { formatDateTime } from '../../lib/dates';
import { apiFieldErrors, formLevelError, zodFieldErrors } from '../../lib/form-errors';
import { formatPrice } from '../../lib/money';

export const ADMIN_COURSE_PAGE_SIZE = 20;

const SORT_LABELS: Partial<Record<AdminCourseSort, string>> = {
  '-updatedAt': 'Recently updated',
  '-createdAt': 'Newest first',
  createdAt: 'Oldest first',
  title: 'Title A–Z',
  '-title': 'Title Z–A',
  '-publishedAt': 'Recently published',
  price: 'Price: low to high',
  '-price': 'Price: high to low',
};
const SORT_OPTIONS = ADMIN_COURSE_SORTS.filter((sort) => SORT_LABELS[sort] !== undefined);
const DEFAULT_SORT: AdminCourseSort = '-updatedAt';

function isStatus(value: string | null): value is CourseStatus {
  return (COURSE_STATUSES as readonly (string | null)[]).includes(value);
}

function isSort(value: string | null): value is AdminCourseSort {
  return (ADMIN_COURSE_SORTS as readonly (string | null)[]).includes(value);
}

/** Reads the filters from the URL, ignoring anything malformed. */
function readParams(searchParams: URLSearchParams) {
  const status = searchParams.get('status');
  const sort = searchParams.get('sort');
  const page = Number(searchParams.get('page'));
  return {
    q: searchParams.get('q')?.trim().slice(0, 100) ?? '',
    status: isStatus(status) ? status : undefined,
    sort: isSort(sort) ? sort : DEFAULT_SORT,
    page: Number.isInteger(page) && page > 1 ? Math.min(page, MAX_PAGE) : 1,
  };
}

const columns: TableColumn<AdminCourseListItem>[] = [
  {
    key: 'title',
    header: 'Course',
    render: (row) => (
      <span className="flex flex-col items-end gap-0.5 md:items-start">
        <Link
          to={`/admin/courses/${row.id}`}
          className="font-semibold text-primary hover:underline"
        >
          {row.title}
        </Link>
        <span className="text-xs text-muted">/courses/{row.slug}</span>
      </span>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    render: (row) => (
      <span className="inline-flex flex-wrap justify-end gap-1 md:justify-start">
        <StatusBadge status={row.status} />
        {row.visibility === 'UNLISTED' && <span className="text-xs text-muted">Unlisted</span>}
      </span>
    ),
  },
  { key: 'price', header: 'Price', render: (row) => formatPrice(row.pricePaise) },
  {
    key: 'lessonCount',
    header: 'Content',
    render: (row) => `${row.sectionCount} sections · ${row.lessonCount} published lessons`,
  },
  {
    key: 'updatedAt',
    header: 'Last updated',
    hideOnMobile: true,
    render: (row) => formatDateTime(row.updatedAt),
  },
];

export function AdminCoursesPage() {
  usePageTitle('Courses');
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);
  const [creating, setCreating] = useState(false);
  const filtered = params.q !== '' || params.status !== undefined;

  const listParams = { ...params, pageSize: ADMIN_COURSE_PAGE_SIZE };
  const courses = useQuery({
    queryKey: adminCourseKeys.list(listParams),
    queryFn: () => fetchAdminCourses(listParams),
    placeholderData: keepPreviousData,
  });

  // A page past the end (e.g. after deleting the last course on it) is not "no courses".
  const pastLastPage = courses.data?.data.length === 0 && courses.data.meta.total > 0;

  const update = (changes: Partial<Record<'q' | 'status' | 'sort', string>>) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value && !(key === 'sort' && value === DEFAULT_SORT)) next.set(key, value);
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
    return text ? `/admin/courses?${text}` : '/admin/courses';
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-ink">Courses</h1>
        <div className="flex flex-wrap gap-2">
          <ButtonLink to="/admin/categories" variant="secondary">
            Categories
          </ButtonLink>
          <Button onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" className="size-4" />
            New course
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 md:flex-row md:items-end">
        <SearchForm key={params.q} initial={params.q} onSearch={(q) => update({ q })} />
        <Field label="Status" className="md:w-44">
          {(field) => (
            <Select
              {...field}
              value={params.status ?? ''}
              onChange={(event) => update({ status: event.target.value })}
            >
              <option value="">All statuses</option>
              {COURSE_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABELS[status]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Sort by" className="md:w-52">
          {(field) => (
            <Select
              {...field}
              value={params.sort}
              onChange={(event) => update({ sort: event.target.value })}
            >
              {SORT_OPTIONS.map((sort) => (
                <option key={sort} value={sort}>
                  {SORT_LABELS[sort]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      {courses.isError ? (
        <ErrorState
          title="We couldn't load the courses"
          message="Check your connection and try again."
          onRetry={() => void courses.refetch()}
        />
      ) : (
        <div
          className={cn('flex flex-col gap-6', courses.isPlaceholderData && 'opacity-60')}
          aria-busy={courses.isPlaceholderData || undefined}
        >
          <Table
            caption="Courses"
            columns={columns}
            rows={courses.data?.data ?? []}
            getRowKey={(row) => row.id}
            loading={courses.isPending}
            emptyTitle={
              pastLastPage
                ? 'This page is empty'
                : filtered
                  ? 'No courses match these filters'
                  : 'No courses yet'
            }
            emptyDescription={
              pastLastPage
                ? 'The courses are on earlier pages (some may have been deleted).'
                : filtered
                  ? 'Try a different search or status.'
                  : 'Create your first course to start building its curriculum.'
            }
            emptyAction={
              pastLastPage && courses.data ? (
                <ButtonLink to={hrefForPage(courses.data.meta.totalPages)} variant="secondary">
                  Go to the last page
                </ButtonLink>
              ) : filtered ? (
                <ButtonLink to="/admin/courses" variant="secondary">
                  Clear filters
                </ButtonLink>
              ) : (
                <Button onClick={() => setCreating(true)}>
                  <Plus aria-hidden="true" className="size-4" />
                  New course
                </Button>
              )
            }
          />
          {courses.data && (
            <Pagination
              label="Course list pages"
              page={courses.data.meta.page}
              totalPages={courses.data.meta.totalPages}
              hrefForPage={hrefForPage}
            />
          )}
        </div>
      )}

      {creating && <NewCourseDialog onClose={() => setCreating(false)} />}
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
      <Field label="Search by title or slug" className="flex-1">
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

/** Asks only for a title; the course starts as a draft and is filled in on its editor page. */
function NewCourseDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  const [clientError, setClientError] = useState<string | undefined>();

  const create = useMutation({
    mutationFn: createCourse,
    onSuccess: async (course) => {
      storeCourse(queryClient, course);
      toast({ variant: 'success', title: 'Draft course created' });
      onClose();
      await navigate(`/admin/courses/${course.id}`);
    },
  });

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = createCourseRequestSchema.safeParse({ title });
    if (!parsed.success) {
      setClientError(zodFieldErrors(parsed.error).title);
      return;
    }
    setClientError(undefined);
    create.mutate({ title: parsed.data.title });
  };

  const error = clientError ?? apiFieldErrors(create.error).title;
  const formError = formLevelError(create.error, ['title']);

  return (
    <Dialog
      open
      title="New course"
      description="Give it a working title. You can change everything later; it stays a draft until you publish it."
      onClose={onClose}
    >
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        {formError && <Alert variant="error">{formError}</Alert>}
        <Field label="Title" required error={error}>
          {(field) => (
            <Input
              {...field}
              value={title}
              maxLength={COURSE_TITLE_MAX_LENGTH}
              onChange={(event) => setTitle(event.target.value)}
            />
          )}
        </Field>
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={create.isPending}>
            Create draft
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
