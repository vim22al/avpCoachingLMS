import type { AdminPage } from '@avp/shared';
import {
  PAGE_SLUG_MAX_LENGTH,
  PAGE_TITLE_MAX_LENGTH,
  pageSlugSchema,
  SEO_DESCRIPTION_MAX_LENGTH,
  SEO_TITLE_MAX_LENGTH,
  upsertPageRequestSchema,
} from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ExternalLink, Trash2 } from 'lucide-react';
import { useEffect, useState, type SubmitEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardContent } from '../../components/ui/Card';
import { ConfirmDialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Input, Textarea } from '../../components/ui/Input';
import { Skeleton } from '../../components/ui/Skeleton';
import { pagePath } from '../../config/navigation';
import {
  adminContentKeys,
  deletePage,
  fetchAdminPage,
  savePage,
} from '../../features/admin-content/api';
import { RichTextEditor } from '../../features/admin-courses/RichTextEditor';
import { siteKeys } from '../../features/site/query-keys';
import { useFocusFirstInvalid } from '../../hooks/useFocusFirstInvalid';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard';
import { ApiError, isApiError } from '../../lib/api-client';
import {
  apiFieldErrors,
  errorMessage,
  formLevelError,
  zodFieldErrors,
  type FieldErrors,
} from '../../lib/form-errors';

const LIST_PATH = '/admin/content/pages';
const SHOWN_FIELDS = ['slug', 'title', 'bodyHtml', 'seoTitle', 'seoDescription', 'isPublished'];

interface PageFormValues {
  slug: string;
  title: string;
  bodyHtml: string;
  seoTitle: string;
  seoDescription: string;
  isPublished: boolean;
}

async function pageExists(slug: string): Promise<boolean> {
  try {
    await fetchAdminPage(slug);
    return true;
  } catch (error) {
    if (isApiError(error, 'NOT_FOUND')) return false;
    throw error;
  }
}

function toForm(page: AdminPage): PageFormValues {
  return {
    slug: page.slug,
    title: page.title,
    bodyHtml: page.bodyHtml,
    seoTitle: page.seoTitle ?? '',
    seoDescription: page.seoDescription ?? '',
    isPublished: page.isPublished,
  };
}

function PageForm({ page, initialSlug }: { page: AdminPage | null; initialSlug: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();
  const [saved, setSaved] = useState<PageFormValues>(() =>
    page
      ? toForm(page)
      : {
          slug: initialSlug,
          title: '',
          bodyHtml: '',
          seoTitle: '',
          seoDescription: '',
          isPublished: false,
        },
  );
  const [values, setValues] = useState(saved);
  const [savedHtml, setSavedHtml] = useState(page?.bodyHtml);
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Where to go once the guard no longer sees unsaved changes (after create or delete).
  const [goTo, setGoTo] = useState<string | null>(null);
  const creating = page === null;

  const dirty = goTo === null && JSON.stringify(saved) !== JSON.stringify(values);
  const leaveGuard = useUnsavedChangesGuard(dirty);
  useEffect(() => {
    if (goTo) void navigate(goTo, { replace: true });
  }, [goTo, navigate]);

  const set = <K extends keyof PageFormValues>(key: K, value: PageFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  const save = useMutation({
    mutationFn: async ({ slug, body }: { slug: string; body: Parameters<typeof savePage>[1] }) => {
      // PUT creates or replaces, so make sure a new page doesn't overwrite an existing one.
      if (creating && (await pageExists(slug))) {
        const message = 'A page with this address already exists. Choose another address.';
        throw new ApiError(400, 'VALIDATION_ERROR', message, [{ path: 'slug', message }]);
      }
      return savePage(slug, body);
    },
    onSuccess: async (updated) => {
      queryClient.setQueryData(adminContentKeys.page(updated.slug), updated);
      const next = toForm(updated);
      setSaved(next);
      setValues(next);
      setSavedHtml(updated.bodyHtml);
      toast({
        variant: 'success',
        title: creating ? 'Page created' : 'Page saved',
        description: updated.isPublished
          ? 'It is live on the site.'
          : 'It is a draft (not public).',
      });
      await queryClient.invalidateQueries({ queryKey: adminContentKeys.pages });
      await queryClient.invalidateQueries({ queryKey: siteKeys.page(updated.slug) });
      if (creating) setGoTo(`${LIST_PATH}/${encodeURIComponent(updated.slug)}`);
    },
  });

  const remove = useMutation({
    mutationFn: () => deletePage(saved.slug),
    onSuccess: async () => {
      toast({ variant: 'success', title: 'Page deleted' });
      queryClient.removeQueries({ queryKey: adminContentKeys.page(saved.slug) });
      await queryClient.invalidateQueries({ queryKey: adminContentKeys.pages });
      setGoTo(LIST_PATH);
    },
  });

  const errors: FieldErrors = { ...apiFieldErrors(save.error), ...clientErrors };
  const formError = formLevelError(save.error, SHOWN_FIELDS);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: FieldErrors = {};
    const slug = pageSlugSchema.safeParse(values.slug);
    if (!slug.success) found.slug = zodFieldErrors(slug.error).form;
    const body = upsertPageRequestSchema.safeParse({
      title: values.title,
      bodyHtml: values.bodyHtml,
      seoTitle: values.seoTitle,
      seoDescription: values.seoDescription,
      isPublished: values.isPublished,
    });
    if (!body.success) Object.assign(found, zodFieldErrors(body.error));
    if (!slug.success || !body.success) {
      save.reset();
      setClientErrors(found);
      focusFirstInvalid();
      return;
    }
    setClientErrors({});
    save.mutate({
      slug: slug.data,
      body: {
        title: body.data.title,
        bodyHtml: body.data.bodyHtml,
        seoTitle: body.data.seoTitle ?? null,
        seoDescription: body.data.seoDescription ?? null,
        isPublished: body.data.isPublished,
      },
    });
  };

  return (
    <form ref={formRef} noValidate onSubmit={submit} className="flex max-w-3xl flex-col gap-6">
      {leaveGuard}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold break-words text-ink">
          {creating ? 'New page' : saved.title || saved.slug}
        </h1>
        {!creating &&
          (saved.isPublished ? <Badge variant="success">Published</Badge> : <Badge>Draft</Badge>)}
        {!creating && saved.isPublished && (
          <a
            href={pagePath(saved.slug)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline"
          >
            View page
            <ExternalLink aria-hidden="true" className="size-3.5" />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        )}
      </div>
      {formError && <Alert variant="error">{formError}</Alert>}

      <Card>
        <CardContent className="flex flex-col gap-4">
          <Field label="Title" required error={errors.title}>
            {(field) => (
              <Input
                {...field}
                maxLength={PAGE_TITLE_MAX_LENGTH}
                value={values.title}
                onChange={(event) => set('title', event.target.value)}
              />
            )}
          </Field>
          <Field
            label="Address"
            required
            error={errors.slug}
            hint={
              creating
                ? `Lowercase letters, numbers and hyphens. The page will be at /p/${values.slug || 'page-name'}.`
                : 'The address can’t change. To move a page, create a new one and delete this one.'
            }
          >
            {(field) => (
              <Input
                {...field}
                maxLength={PAGE_SLUG_MAX_LENGTH}
                value={values.slug}
                disabled={!creating}
                spellCheck={false}
                autoCapitalize="none"
                onChange={(event) => set('slug', event.target.value.toLowerCase())}
              />
            )}
          </Field>
          <Field
            label="Content"
            error={errors.bodyHtml}
            hint="Allowed: paragraphs, headings, bold, italic, lists and links. Anything else is removed when you save."
          >
            {(field) => (
              <RichTextEditor
                {...field}
                rows={16}
                value={values.bodyHtml}
                savedHtml={savedHtml}
                onChange={(value) => set('bodyHtml', value)}
              />
            )}
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold text-ink">Search engines</h2>
          <Field label="SEO title" hint="Empty uses the page title." error={errors.seoTitle}>
            {(field) => (
              <Input
                {...field}
                maxLength={SEO_TITLE_MAX_LENGTH}
                value={values.seoTitle}
                onChange={(event) => set('seoTitle', event.target.value)}
              />
            )}
          </Field>
          <Field label="SEO description" error={errors.seoDescription}>
            {(field) => (
              <Textarea
                {...field}
                rows={2}
                maxLength={SEO_DESCRIPTION_MAX_LENGTH}
                value={values.seoDescription}
                onChange={(event) => set('seoDescription', event.target.value)}
              />
            )}
          </Field>
        </CardContent>
      </Card>

      <label className="flex items-center gap-2 text-sm text-ink">
        <input
          type="checkbox"
          className="size-4"
          checked={values.isPublished}
          onChange={(event) => set('isPublished', event.target.checked)}
        />
        Published (visible to everyone at /p/{values.slug || 'page-name'})
      </label>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" loading={save.isPending}>
          {creating ? 'Create page' : 'Save page'}
        </Button>
        {!creating && (
          <Button
            variant="ghost"
            onClick={() => {
              remove.reset();
              setConfirmDelete(true);
            }}
          >
            <Trash2 aria-hidden="true" className="size-4" />
            Delete page
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title="Delete this page?"
        description={`“${saved.title}” will be removed from the site. This cannot be undone.`}
        confirmLabel="Delete page"
        destructive
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
        onClose={() => setConfirmDelete(false)}
      >
        {remove.isError && <Alert variant="error">{errorMessage(remove.error)}</Alert>}
      </ConfirmDialog>
    </form>
  );
}

function BackLink() {
  return (
    <Link to={LIST_PATH} className="inline-flex items-center gap-1 text-sm text-muted">
      <ChevronLeft aria-hidden="true" className="size-4" />
      All pages
    </Link>
  );
}

/** /admin/content/pages/new — a new page (`?slug=privacy` prefills the address). */
export function AdminNewPagePage() {
  usePageTitle('New page');
  const [searchParams] = useSearchParams();
  const slug = pageSlugSchema.safeParse(searchParams.get('slug') ?? '');
  return (
    <div className="flex flex-col gap-4">
      <BackLink />
      <PageForm page={null} initialSlug={slug.success ? slug.data : ''} />
    </div>
  );
}

/** /admin/content/pages/:slug — edit, publish or delete a page. */
export function AdminPageEditorPage() {
  const { slug = '' } = useParams();
  usePageTitle('Edit page');
  const page = useQuery({
    queryKey: adminContentKeys.page(slug),
    queryFn: () => fetchAdminPage(slug),
  });

  return (
    <div className="flex flex-col gap-4">
      <BackLink />
      {page.isPending ? (
        <div role="status" className="flex max-w-3xl flex-col gap-4">
          <span className="sr-only">Loading the page</span>
          <Skeleton className="h-8 w-1/2" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : page.isError ? (
        isApiError(page.error, 'NOT_FOUND') ? (
          <EmptyState title="Page not found" description="It may have been deleted." />
        ) : (
          <ErrorState
            title="We couldn't load the page"
            message="Check your connection and try again."
            onRetry={() => void page.refetch()}
          />
        )
      ) : (
        <PageForm key={page.data.id} page={page.data} initialSlug={page.data.slug} />
      )}
    </div>
  );
}
