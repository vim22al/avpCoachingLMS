import type { AdminFeaturedCourse, AdminSite } from '@avp/shared';
import { MAX_FEATURED_COURSES, MAX_PAGE_SIZE } from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Select } from '../../components/ui/Input';
import { Skeleton } from '../../components/ui/Skeleton';
import {
  adminContentKeys,
  fetchAdminSite,
  updateFeaturedCourses,
} from '../../features/admin-content/api';
import { ContentHeader } from '../../features/admin-content/ContentNav';
import { fetchAdminCourses } from '../../features/admin-courses/api';
import { moveItem, ReorderButtons, useReorderFocus } from '../../features/admin-courses/reorder';
import { siteKeys } from '../../features/site/query-keys';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard';
import { errorMessage } from '../../lib/form-errors';

type Item = Pick<AdminFeaturedCourse, 'id' | 'title' | 'shownPublicly'>;

function FeaturedEditor({ site }: { site: AdminSite }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [saved, setSaved] = useState<Item[]>(site.featuredCourses);
  const [items, setItems] = useState<Item[]>(site.featuredCourses);
  const [adding, setAdding] = useState('');
  const focusAfterMove = useReorderFocus(items);

  // Only published, public courses can be featured (the API refuses the others).
  const courses = useQuery({
    queryKey: adminContentKeys.courseOptions,
    queryFn: () =>
      fetchAdminCourses({ status: 'PUBLISHED', pageSize: MAX_PAGE_SIZE, sort: 'title' }),
    staleTime: 60_000,
  });
  const options = (courses.data?.data ?? []).filter(
    (course) => course.visibility === 'PUBLIC' && !items.some((item) => item.id === course.id),
  );

  const dirty =
    JSON.stringify(saved.map((item) => item.id)) !== JSON.stringify(items.map((item) => item.id));
  const leaveGuard = useUnsavedChangesGuard(dirty);

  const save = useMutation({
    mutationFn: () => updateFeaturedCourses(items.map((item) => item.id)),
    onSuccess: async (updated) => {
      queryClient.setQueryData(adminContentKeys.site, updated);
      setSaved(updated.featuredCourses);
      setItems(updated.featuredCourses);
      toast({ variant: 'success', title: 'Featured courses saved' });
      await queryClient.invalidateQueries({ queryKey: siteKeys.site });
    },
  });

  const add = () => {
    const course = courses.data?.data.find((option) => option.id === adding);
    if (!course) return;
    setItems((current) => [
      ...current,
      { id: course.id, title: course.title, shownPublicly: true },
    ]);
    setAdding('');
  };

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      {leaveGuard}
      <p className="text-sm text-muted">
        Shown on the home page in this order. With none chosen, the newest courses are shown.
      </p>
      {save.isError && <Alert variant="error">{errorMessage(save.error)}</Alert>}
      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border bg-surface p-6 text-center text-sm text-muted">
          No featured courses.
        </p>
      ) : (
        <ol
          aria-label="Featured courses"
          className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface"
        >
          {items.map((item, index) => (
            <li key={item.id} className="flex flex-wrap items-center gap-2 p-3">
              <span className="w-6 text-sm text-muted tabular-nums">{index + 1}.</span>
              <span className="flex min-w-0 flex-1 flex-col">
                <Link
                  to={`/admin/courses/${encodeURIComponent(item.id)}`}
                  className="font-semibold text-ink hover:text-primary"
                >
                  {item.title}
                </Link>
                {!item.shownPublicly && (
                  <span>
                    <Badge variant="warning">Hidden: no longer published and public</Badge>
                  </span>
                )}
              </span>
              <ReorderButtons
                itemKey={`featured-${item.id}`}
                label={item.title}
                index={index}
                count={items.length}
                busy={save.isPending}
                onMove={(delta) => {
                  focusAfterMove(`featured-${item.id}`, delta < 0 ? 'up' : 'down');
                  setItems((current) => moveItem(current, index, delta));
                }}
              />
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Remove ${item.title}`}
                onClick={() =>
                  setItems((current) => current.filter((other) => other.id !== item.id))
                }
              >
                <Trash2 aria-hidden="true" className="size-4" />
              </Button>
            </li>
          ))}
        </ol>
      )}

      {items.length < MAX_FEATURED_COURSES && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          {courses.isPending ? (
            <Skeleton className="h-11 w-full sm:w-80" />
          ) : courses.isError ? (
            <Alert variant="error">Could not load the courses.</Alert>
          ) : (
            <Field
              label="Add a course"
              hint={
                options.length === 0
                  ? 'Every published, public course is already featured.'
                  : undefined
              }
              className="sm:w-80"
            >
              {(field) => (
                <Select
                  {...field}
                  value={adding}
                  onChange={(event) => setAdding(event.target.value)}
                >
                  <option value="">Choose a course…</option>
                  {options.map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.title}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          <Button variant="secondary" onClick={add} disabled={!adding}>
            <Plus aria-hidden="true" className="size-4" />
            Add
          </Button>
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <Button loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>
          Save featured courses
        </Button>
        <Button
          variant="secondary"
          disabled={!dirty || save.isPending}
          onClick={() => setItems(saved)}
        >
          Discard changes
        </Button>
      </div>
    </div>
  );
}

/** /admin/content/featured — which courses the home page features, in order. */
export function AdminFeaturedCoursesPage() {
  usePageTitle('Featured courses');
  const site = useQuery({ queryKey: adminContentKeys.site, queryFn: fetchAdminSite });
  return (
    <div className="flex flex-col gap-6">
      <ContentHeader />
      {site.isPending ? (
        <Skeleton className="h-48 w-full max-w-3xl" />
      ) : site.isError ? (
        <ErrorState
          title="We couldn't load the featured courses"
          message="Check your connection and try again."
          onRetry={() => void site.refetch()}
        />
      ) : (
        <FeaturedEditor site={site.data} />
      )}
    </div>
  );
}
