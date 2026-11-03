import type { AdminCategory, UpdateCategoryRequest } from '@avp/shared';
import {
  CATEGORY_NAME_MAX_LENGTH,
  CATEGORY_SLUG_MAX_LENGTH,
  createCategoryRequestSchema,
  updateCategoryRequestSchema,
} from '@avp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Plus, Tags, Trash2 } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Link } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Input } from '../../components/ui/Input';
import { Skeleton } from '../../components/ui/Skeleton';
import {
  createCategory,
  deleteCategory,
  reorderCategories,
  updateCategory,
} from '../../features/admin-courses/api';
import { refreshCourseLists, useAdminCategories } from '../../features/admin-courses/hooks';
import { adminCourseKeys } from '../../features/admin-courses/query-keys';
import { moveItem, ReorderButtons, useReorderFocus } from '../../features/admin-courses/reorder';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { isApiError } from '../../lib/api-client';
import {
  apiFieldErrors,
  errorMessage,
  formLevelError,
  zodFieldErrors,
  type FieldErrors,
} from '../../lib/form-errors';
import { pluralize } from '../../lib/duration';

/** A category mutation: refreshes every list that shows categories, and toasts failures. */
function useCategoryMutation<TVariables, TResult>(
  mutationFn: (variables: TVariables) => Promise<TResult>,
  messages: { success?: string; error: string; toastErrors?: boolean },
) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationKey: ['admin', 'categories', 'mutation'],
    mutationFn,
    onSuccess: (result) => {
      // Reorder returns the whole list in its new order.
      if (Array.isArray(result)) {
        queryClient.setQueryData(adminCourseKeys.categories, result as AdminCategory[]);
      }
      if (messages.success) toast({ variant: 'success', title: messages.success });
    },
    onError: (error) => {
      if (messages.toastErrors !== false) {
        toast({ variant: 'error', title: messages.error, description: errorMessage(error) });
      }
    },
    // Returning the refetch (it includes the categories) keeps the mutation pending, and the
    // page busy, until the fresh list has arrived, so a reorder is never built from a list that
    // lacks a just-added category.
    onSettled: () => refreshCourseLists(queryClient),
  });
}

/** Slug errors: a taken slug is a 409 CONFLICT, shown on the slug field. */
function categoryErrors(error: unknown, clientErrors: FieldErrors): FieldErrors {
  const errors = { ...apiFieldErrors(error), ...clientErrors };
  if (isApiError(error, 'CONFLICT')) errors.slug = error.message;
  return errors;
}

type CategoryValues = UpdateCategoryRequest;

interface CategoryFormProps {
  /** The category being edited; omitted for the "add" form. */
  initial?: AdminCategory;
  busy: boolean;
  /** Another category change is being saved. */
  disabled?: boolean;
  error: unknown;
  submitLabel: string;
  /** Validated values: for an edit, only the fields that changed. */
  onSubmit: (values: CategoryValues, reset: () => void) => void;
  onCancel?: () => void;
}

function CategoryForm({
  initial,
  busy,
  disabled = false,
  error,
  submitLabel,
  onSubmit,
  onCancel,
}: CategoryFormProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [slug, setSlug] = useState(initial?.slug ?? '');
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const errors = categoryErrors(error, clientErrors);
  const formError = isApiError(error, 'CONFLICT') ? null : formLevelError(error, ['name', 'slug']);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled) return;
    const trimmedSlug = slug.trim();
    let values: CategoryValues;
    if (initial) {
      values = {
        ...(name.trim() !== initial.name ? { name } : {}),
        ...(trimmedSlug !== initial.slug ? { slug: trimmedSlug } : {}),
      };
      if (Object.keys(values).length === 0) {
        onCancel?.();
        return;
      }
    } else {
      values = { name, ...(trimmedSlug ? { slug: trimmedSlug } : {}) };
    }
    const parsed = (initial ? updateCategoryRequestSchema : createCategoryRequestSchema).safeParse(
      values,
    );
    if (!parsed.success) {
      setClientErrors(zodFieldErrors(parsed.error));
      return;
    }
    setClientErrors({});
    onSubmit(parsed.data, () => {
      setName('');
      setSlug('');
    });
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      {formError && <Alert variant="error">{formError}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" required error={errors.name}>
          {(field) => (
            <Input
              {...field}
              value={name}
              maxLength={CATEGORY_NAME_MAX_LENGTH}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="URL slug"
          error={errors.slug}
          hint={
            initial ? 'Used in catalogue filter links.' : 'Optional; made from the name if empty.'
          }
        >
          {(field) => (
            <Input
              {...field}
              value={slug}
              maxLength={CATEGORY_SLUG_MAX_LENGTH}
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => setSlug(event.target.value)}
            />
          )}
        </Field>
      </div>
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        {onCancel && (
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" loading={busy} disabled={disabled}>
          {!initial && <Plus aria-hidden="true" className="size-4" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

const IN_USE_MESSAGE =
  'This category is still used by one or more courses. Remove it from those courses first.';

export function AdminCategoriesPage() {
  usePageTitle('Course categories');
  const categories = useAdminCategories();
  const [editing, setEditing] = useState<AdminCategory | null>(null);
  const [deleting, setDeleting] = useState<AdminCategory | null>(null);
  const focusAfterMove = useReorderFocus(categories.data);

  const create = useCategoryMutation(createCategory, {
    success: 'Category added',
    error: 'Could not add the category',
    toastErrors: false,
  });
  const update = useCategoryMutation(
    ({ id, values }: { id: string; values: UpdateCategoryRequest }) => updateCategory(id, values),
    { success: 'Category saved', error: 'Could not save the category', toastErrors: false },
  );
  const reorder = useCategoryMutation(reorderCategories, {
    error: 'Could not reorder the categories',
  });
  const remove = useCategoryMutation(deleteCategory, {
    success: 'Category deleted',
    error: 'Could not delete the category',
    toastErrors: false,
  });
  const busy = create.isPending || update.isPending || reorder.isPending || remove.isPending;

  const move = (list: AdminCategory[], index: number, delta: -1 | 1) => {
    const category = list[index];
    if (!category) return;
    focusAfterMove(`category-${category.id}`, delta === -1 ? 'up' : 'down');
    reorder.mutate(moveItem(list, index, delta).map((item) => item.id));
  };

  const deleteError =
    deleting && remove.isError
      ? isApiError(remove.error, 'CONFLICT')
        ? IN_USE_MESSAGE
        : errorMessage(remove.error)
      : null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link
          to="/admin/courses"
          className="inline-flex min-h-11 items-center gap-2 self-start text-sm font-semibold text-primary hover:underline"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          All courses
        </Link>
        <h1 className="text-2xl font-bold text-ink">Course categories</h1>
        <p className="text-sm text-muted">
          Categories group courses in the catalogue filter. The order here is the order visitors
          see.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Add a category</CardTitle>
        </CardHeader>
        <CardContent>
          <CategoryForm
            busy={create.isPending}
            disabled={busy}
            error={create.error}
            submitLabel="Add category"
            onSubmit={(values, reset) =>
              create.mutate({ name: values.name ?? '', ...values }, { onSuccess: reset })
            }
          />
        </CardContent>
      </Card>

      <section aria-labelledby="categories-heading" className="flex flex-col gap-3">
        <h2 id="categories-heading" className="text-lg font-semibold text-ink">
          Categories
        </h2>
        {categories.isPending ? (
          <div role="status" className="flex flex-col gap-3">
            <span className="sr-only">Loading categories</span>
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : categories.isError ? (
          <ErrorState
            message="We couldn't load the categories."
            onRetry={() => void categories.refetch()}
          />
        ) : categories.data.length === 0 ? (
          <EmptyState
            icon={Tags}
            title="No categories yet"
            description="Add one above, then pick it on a course's details page."
          />
        ) : (
          <ol className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
            {categories.data.map((category, index, list) => (
              <li key={category.id} className="flex flex-wrap items-center gap-2 p-3 sm:px-4">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium break-words text-ink">{category.name}</span>
                  <span className="text-xs text-muted">
                    /{category.slug} · {pluralize(category.courseCount, 'course')}
                  </span>
                </span>
                <ReorderButtons
                  itemKey={`category-${category.id}`}
                  label={`category “${category.name}”`}
                  index={index}
                  count={list.length}
                  busy={busy}
                  onMove={(delta) => move(list, index, delta)}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    update.reset();
                    setEditing(category);
                  }}
                  aria-label={`Edit category “${category.name}”`}
                >
                  <Pencil aria-hidden="true" className="size-4" />
                  <span className="hidden sm:inline">Edit</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    remove.reset();
                    setDeleting(category);
                  }}
                  aria-label={`Delete category “${category.name}”`}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                  <span className="hidden sm:inline">Delete</span>
                </Button>
              </li>
            ))}
          </ol>
        )}
      </section>

      {editing && (
        <Dialog open title="Edit category" onClose={() => setEditing(null)}>
          <CategoryForm
            initial={editing}
            busy={update.isPending}
            error={update.error}
            submitLabel="Save category"
            onSubmit={(values) =>
              update.mutate({ id: editing.id, values }, { onSuccess: () => setEditing(null) })
            }
            onCancel={() => setEditing(null)}
          />
        </Dialog>
      )}
      {deleting && (
        <ConfirmDialog
          open
          title="Delete this category?"
          description={`“${deleting.name}” will be removed. Courses are not deleted.`}
          confirmLabel="Delete category"
          destructive
          loading={remove.isPending}
          onConfirm={() => remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
          onClose={() => setDeleting(null)}
        >
          {deleteError && <Alert variant="error">{deleteError}</Alert>}
        </ConfirmDialog>
      )}
    </div>
  );
}
