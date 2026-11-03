import type { PublicPage } from '@avp/shared';
import { useQuery } from '@tanstack/react-query';
import { SearchX } from 'lucide-react';
import { useParams } from 'react-router';
import { SafeHtml } from '../components/SafeHtml';
import { ButtonLink } from '../components/ui/Button';
import { Container } from '../components/ui/Container';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { Skeleton } from '../components/ui/Skeleton';
import { fetchPage } from '../features/site/api';
import { siteKeys } from '../features/site/query-keys';
import { useMetaDescription } from '../hooks/useMetaDescription';
import { usePageTitle } from '../hooks/usePageTitle';
import { isApiError } from '../lib/api-client';
import { formatDateTime } from '../lib/dates';

function PageView({ page }: { page: PublicPage }) {
  usePageTitle(page.seoTitle ?? page.title);
  useMetaDescription(page.seoDescription);
  return (
    <Container className="py-10 sm:py-14">
      <article className="mx-auto flex max-w-3xl flex-col gap-6">
        <header className="flex flex-col gap-2">
          <h1 className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">{page.title}</h1>
          <p className="text-sm text-muted">Last updated {formatDateTime(page.updatedAt)}</p>
        </header>
        {/* bodyHtml is sanitized by the server on every write (docs/SECURITY.md §6). */}
        <SafeHtml html={page.bodyHtml} />
      </article>
    </Container>
  );
}

function PageNotFound() {
  usePageTitle('Page not found');
  return (
    <Container className="py-16">
      <h1 className="sr-only">Page not found</h1>
      <EmptyState
        icon={SearchX}
        title="We couldn't find that page"
        description="The link may be broken or the page may not be published yet."
        action={<ButtonLink to="/">Go to home page</ButtonLink>}
      />
    </Container>
  );
}

/** /p/:slug — a published CMS page (about, privacy, terms, refund policy, …). */
export function ContentPage({ slug: fixedSlug }: { slug?: string }) {
  const params = useParams();
  const slug = fixedSlug ?? params.slug ?? '';
  const page = useQuery({
    queryKey: siteKeys.page(slug),
    queryFn: () => fetchPage(slug),
    staleTime: 60_000,
  });

  if (page.isPending) {
    return (
      <Container className="py-10">
        <div role="status" className="mx-auto flex max-w-3xl flex-col gap-4">
          <span className="sr-only">Loading the page</span>
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
        </div>
      </Container>
    );
  }
  if (page.isError) {
    if (isApiError(page.error, 'NOT_FOUND', 'VALIDATION_ERROR')) return <PageNotFound />;
    return (
      <Container className="py-16">
        <h1 className="sr-only">Page</h1>
        <ErrorState
          title="We couldn't load this page"
          message="Check your connection and try again."
          onRetry={() => void page.refetch()}
        />
      </Container>
    );
  }
  return <PageView page={page.data} />;
}
