import {
  categorySlugSchema,
  MAX_PAGE,
  PUBLIC_COURSE_SORTS,
  type PublicCourseSort,
} from '@avp/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Search, SearchX } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { useSearchParams } from 'react-router';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Container } from '../../components/ui/Container';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Input, Select } from '../../components/ui/Input';
import { Pagination } from '../../components/ui/Pagination';
import { fetchCategories, fetchCourses, type CourseListParams } from '../../features/courses/api';
import {
  COURSE_GRID_CLASSES,
  CourseCard,
  CourseGridSkeleton,
} from '../../features/courses/CourseCard';
import { courseKeys } from '../../features/courses/query-keys';
import { useMetaDescription } from '../../hooks/useMetaDescription';
import { usePageTitle } from '../../hooks/usePageTitle';
import { cn } from '../../lib/cn';
import { pluralize } from '../../lib/duration';

export const COURSE_PAGE_SIZE = 12;

const SORT_LABELS: Record<PublicCourseSort, string> = {
  newest: 'Newest',
  popular: 'Most popular',
  price: 'Price: low to high',
  '-price': 'Price: high to low',
};

function isSort(value: string | null): value is PublicCourseSort {
  return (PUBLIC_COURSE_SORTS as readonly (string | null)[]).includes(value);
}

/** Reads the filters from the URL, ignoring anything malformed rather than failing. */
function readParams(searchParams: URLSearchParams): Required<Omit<CourseListParams, 'pageSize'>> {
  const sort = searchParams.get('sort');
  const page = Number(searchParams.get('page'));
  // A slug the API would reject (e.g. "web_dev") is dropped, so the page still loads.
  const category = categorySlugSchema.safeParse(searchParams.get('category'));
  return {
    q: searchParams.get('q')?.trim().slice(0, 100) ?? '',
    category: category.success ? category.data : '',
    sort: isSort(sort) ? sort : 'newest',
    page: Number.isInteger(page) && page > 1 ? Math.min(page, MAX_PAGE) : 1,
  };
}

export function CourseListPage() {
  usePageTitle('Courses');
  useMetaDescription('Browse all courses: search by topic, filter by category and compare prices.');
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);
  const filtered = params.q !== '' || params.category !== '';

  const courses = useQuery({
    queryKey: courseKeys.list({ ...params, pageSize: COURSE_PAGE_SIZE }),
    queryFn: () => fetchCourses({ ...params, pageSize: COURSE_PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
  const categories = useQuery({
    queryKey: courseKeys.categories,
    queryFn: fetchCategories,
    staleTime: 5 * 60_000,
  });

  /** Changes some filters; any change of filter goes back to page 1. */
  const update = (changes: Partial<Record<'q' | 'category' | 'sort', string>>) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value && !(key === 'sort' && value === 'newest')) next.set(key, value);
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
    return text ? `/courses?${text}` : '/courses';
  };

  return (
    <Container className="py-10">
      <h1 className="text-3xl font-bold text-ink">Courses</h1>
      <p className="mt-2 text-muted">Learn at your own pace with recorded video courses.</p>

      <div className="mt-8 flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 md:flex-row md:items-end">
        <SearchForm key={params.q} initial={params.q} onSearch={(q) => update({ q })} />
        <Field label="Category" className="md:w-56">
          {(field) => (
            <Select
              {...field}
              value={params.category}
              onChange={(event) => update({ category: event.target.value })}
            >
              <option value="">All categories</option>
              {categories.data?.map((category) => (
                <option key={category.id} value={category.slug}>
                  {category.name}
                </option>
              ))}
              {/* Keep an unknown slug from the URL selectable so the control matches the list. */}
              {params.category &&
                categories.data &&
                !categories.data.some((category) => category.slug === params.category) && (
                  <option value={params.category}>{params.category}</option>
                )}
            </Select>
          )}
        </Field>
        <Field label="Sort by" className="md:w-56">
          {(field) => (
            <Select
              {...field}
              value={params.sort}
              onChange={(event) => update({ sort: event.target.value })}
            >
              {PUBLIC_COURSE_SORTS.map((sort) => (
                <option key={sort} value={sort}>
                  {SORT_LABELS[sort]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      <section aria-labelledby="results-heading" className="mt-8">
        <h2 id="results-heading" className="sr-only">
          Results
        </h2>
        {courses.isPending ? (
          <CourseGridSkeleton count={6} />
        ) : courses.isError ? (
          <ErrorState
            title="We couldn't load the courses"
            message="Check your connection and try again."
            onRetry={() => void courses.refetch()}
          />
        ) : courses.data.data.length === 0 && courses.data.meta.total > 0 ? (
          // An old link to a page past the end (e.g. after courses were unpublished).
          <EmptyState
            icon={SearchX}
            title="This page is empty"
            description={`There are ${pluralize(courses.data.meta.total, 'course')} on earlier pages.`}
            action={
              <ButtonLink to={hrefForPage(courses.data.meta.totalPages)} variant="secondary">
                Go to the last page
              </ButtonLink>
            }
          />
        ) : courses.data.data.length === 0 ? (
          <EmptyState
            icon={SearchX}
            title={filtered ? 'No courses match your search' : 'No courses published yet'}
            description={
              filtered
                ? 'Try a different search term or category.'
                : 'New courses will appear here soon.'
            }
            action={
              filtered ? (
                <ButtonLink to="/courses" variant="secondary">
                  Clear filters
                </ButtonLink>
              ) : undefined
            }
          />
        ) : (
          <div
            className={cn('flex flex-col gap-8', courses.isPlaceholderData && 'opacity-60')}
            aria-busy={courses.isPlaceholderData || undefined}
          >
            <p className="text-sm text-muted" role="status">
              {pluralize(courses.data.meta.total, 'course')}
              {params.q && ` for “${params.q}”`}
            </p>
            <div className={COURSE_GRID_CLASSES}>
              {courses.data.data.map((course) => (
                <CourseCard key={course.id} course={course} />
              ))}
            </div>
            <Pagination
              label="Course pages"
              page={courses.data.meta.page}
              totalPages={courses.data.meta.totalPages}
              hrefForPage={hrefForPage}
            />
          </div>
        )}
      </section>
    </Container>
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
      <Field label="Search courses" className="flex-1">
        {(field) => (
          <Input
            {...field}
            type="search"
            name="q"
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
