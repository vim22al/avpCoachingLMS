import type { AdminPageListItem } from '@avp/shared';
import { STANDARD_PAGE_SLUGS } from '@avp/shared';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '../../components/ui/Badge';
import { ButtonLink } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/ErrorState';
import { Table, type TableColumn } from '../../components/ui/Table';
import { pagePath } from '../../config/navigation';
import { adminContentKeys, fetchAdminPages } from '../../features/admin-content/api';
import { ContentHeader } from '../../features/admin-content/ContentNav';
import { usePageTitle } from '../../hooks/usePageTitle';
import { formatDateTime } from '../../lib/dates';

const editPagePath = (slug: string) => `/admin/content/pages/${encodeURIComponent(slug)}`;

const columns: TableColumn<AdminPageListItem>[] = [
  {
    key: 'title',
    header: 'Page',
    render: (row) => (
      <span className="flex flex-col">
        <Link to={editPagePath(row.slug)} className="font-semibold text-primary">
          {row.title}
        </Link>
        <span className="font-mono text-xs text-muted">{pagePath(row.slug)}</span>
      </span>
    ),
  },
  {
    key: 'isPublished',
    header: 'Status',
    render: (row) =>
      row.isPublished ? <Badge variant="success">Published</Badge> : <Badge>Draft</Badge>,
  },
  {
    key: 'updatedAt',
    header: 'Updated',
    hideOnMobile: true,
    render: (row) => (
      <span>
        {formatDateTime(row.updatedAt)}
        {row.updatedBy && <span className="block text-xs text-muted">by {row.updatedBy.name}</span>}
      </span>
    ),
  },
  {
    key: 'view',
    header: 'View',
    render: (row) =>
      row.isPublished ? (
        <a
          href={pagePath(row.slug)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline"
        >
          Open
          <ExternalLink aria-hidden="true" className="size-3.5" />
          <span className="sr-only"> {row.title} in a new tab</span>
        </a>
      ) : (
        <span className="text-sm text-muted">Not public</span>
      ),
  },
];

/** /admin/content/pages — CMS pages (about, policies, …). */
export function AdminPagesPage() {
  usePageTitle('Pages');
  const pages = useQuery({ queryKey: adminContentKeys.pages, queryFn: fetchAdminPages });
  const missing = STANDARD_PAGE_SLUGS.filter(
    (slug) =>
      slug !== 'contact' && slug !== 'support' && !pages.data?.some((page) => page.slug === slug),
  );

  return (
    <div className="flex flex-col gap-6">
      <ContentHeader />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          Pages are public at <span className="font-mono">/p/page-name</span> once published.
        </p>
        <ButtonLink to="/admin/content/pages/new">
          <Plus aria-hidden="true" className="size-4" />
          New page
        </ButtonLink>
      </div>
      {pages.isError ? (
        <ErrorState
          title="We couldn't load the pages"
          message="Check your connection and try again."
          onRetry={() => void pages.refetch()}
        />
      ) : (
        <>
          {pages.data && missing.length > 0 && (
            <div className="rounded-xl border border-warning/30 bg-warning-light p-4 text-sm text-ink">
              <p className="font-semibold">The footer links to pages that don't exist yet:</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {missing.map((slug) => (
                  <li key={slug}>
                    <ButtonLink
                      to={`/admin/content/pages/new?slug=${slug}`}
                      variant="secondary"
                      size="sm"
                    >
                      Create “{slug}”
                    </ButtonLink>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Table
            caption="Pages"
            columns={columns}
            rows={pages.data ?? []}
            getRowKey={(row) => row.id}
            loading={pages.isPending}
            emptyTitle="No pages yet"
            emptyDescription="Create your about page and the policy pages buyers expect."
          />
        </>
      )}
    </div>
  );
}
