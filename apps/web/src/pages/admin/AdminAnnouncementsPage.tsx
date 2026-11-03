import type { AdminAnnouncement } from '@avp/shared';
import { MAX_PAGE } from '@avp/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Megaphone, Plus } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/ErrorState';
import { Pagination } from '../../components/ui/Pagination';
import { Table, type TableColumn } from '../../components/ui/Table';
import { announcementKeys, fetchAnnouncements } from '../../features/admin-announcements/api';
import { ComposeAnnouncementDialog } from '../../features/admin-announcements/ComposeAnnouncementDialog';
import { usePageTitle } from '../../hooks/usePageTitle';
import { cn } from '../../lib/cn';
import { formatDateTime } from '../../lib/dates';

function pageFrom(value: string | null): number {
  const page = Number(value);
  return Number.isInteger(page) && page > 1 ? Math.min(page, MAX_PAGE) : 1;
}

const count = (value: number) => value.toLocaleString('en-IN');

function Delivery({ delivery }: { delivery: AdminAnnouncement['delivery'] }) {
  return (
    <span className="inline-flex flex-wrap justify-end gap-1 md:justify-start">
      <Badge variant={delivery.queued > 0 ? 'primary' : 'neutral'}>
        {count(delivery.queued)} queued
      </Badge>
      <Badge variant="success">{count(delivery.sent)} sent</Badge>
      {delivery.failed > 0 ? (
        <Badge variant="danger">{count(delivery.failed)} failed</Badge>
      ) : (
        <Badge>0 failed</Badge>
      )}
    </span>
  );
}

const columns: TableColumn<AdminAnnouncement>[] = [
  {
    key: 'subject',
    header: 'Subject',
    render: (row) => (
      <span className="flex flex-col">
        <span className="font-semibold break-words text-ink">{row.subject}</span>
        {row.createdBy && <span className="text-xs text-muted">By {row.createdBy.name}</span>}
      </span>
    ),
  },
  {
    key: 'audience',
    header: 'Audience',
    render: (row) => (row.course ? row.course.title : 'All students'),
  },
  {
    key: 'recipients',
    header: 'Recipients',
    className: 'tabular-nums',
    render: (row) => count(row.recipientCount),
  },
  { key: 'delivery', header: 'Delivery', render: (row) => <Delivery delivery={row.delivery} /> },
  {
    key: 'createdAt',
    header: 'Sent',
    hideOnMobile: true,
    render: (row) => formatDateTime(row.createdAt),
  },
];

/** /admin/announcements — emails to all students or one course's students, newest first. */
export function AdminAnnouncementsPage() {
  usePageTitle('Announcements');
  const [searchParams] = useSearchParams();
  const page = pageFrom(searchParams.get('page'));
  const [composing, setComposing] = useState(false);
  const announcements = useQuery({
    queryKey: announcementKeys.list(page),
    queryFn: () => fetchAnnouncements(page),
    placeholderData: keepPreviousData,
    // Delivery counts move as the outbox works through the queue.
    refetchInterval: (query) =>
      query.state.data?.data.some((item) => item.delivery.queued > 0) ? 15_000 : false,
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold text-ink">Announcements</h1>
          <p className="text-sm text-muted">
            Emails to your students. Students who opted out of announcements are skipped.
          </p>
        </div>
        <Button onClick={() => setComposing(true)}>
          <Plus aria-hidden="true" className="size-4" />
          New announcement
        </Button>
      </div>

      {announcements.isError ? (
        <ErrorState
          title="We couldn't load the announcements"
          message="Check your connection and try again."
          onRetry={() => void announcements.refetch()}
        />
      ) : (
        <div
          className={cn('flex flex-col gap-6', announcements.isPlaceholderData && 'opacity-60')}
          aria-busy={announcements.isPlaceholderData || undefined}
        >
          <Table
            caption="Announcements"
            columns={columns}
            rows={announcements.data?.data ?? []}
            getRowKey={(row) => row.id}
            loading={announcements.isPending}
            emptyTitle="No announcements yet"
            emptyDescription="Send news or updates to all students or to one course."
            emptyAction={
              <Button variant="secondary" onClick={() => setComposing(true)}>
                <Megaphone aria-hidden="true" className="size-4" />
                Write the first one
              </Button>
            }
          />
          {announcements.data && (
            <Pagination
              label="Announcement pages"
              page={announcements.data.meta.page}
              totalPages={announcements.data.meta.totalPages}
              hrefForPage={(next) =>
                next > 1 ? `/admin/announcements?page=${next}` : '/admin/announcements'
              }
            />
          )}
        </div>
      )}

      {composing && <ComposeAnnouncementDialog onClose={() => setComposing(false)} />}
    </div>
  );
}
