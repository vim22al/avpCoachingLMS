import type { AdminLead } from '@avp/shared';
import { MAX_PAGE } from '@avp/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, Trash2 } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { useSearchParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button, ButtonLink } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Dialog';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Input } from '../../components/ui/Input';
import { Pagination } from '../../components/ui/Pagination';
import { Table, type TableColumn } from '../../components/ui/Table';
import { adminContentKeys, deleteLead, fetchAdminLeads } from '../../features/admin-content/api';
import { ContentHeader } from '../../features/admin-content/ContentNav';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { cn } from '../../lib/cn';
import { formatDateTime } from '../../lib/dates';
import { errorMessage } from '../../lib/form-errors';

const PAGE_SIZE = 20;

/** /admin/content/leads — newsletter sign-ups from the footer form. */
export function AdminLeadsPage() {
  usePageTitle('Leads');
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get('q')?.trim().slice(0, 100) ?? '';
  const pageNumber = Number(searchParams.get('page'));
  const page = Number.isInteger(pageNumber) && pageNumber > 1 ? Math.min(pageNumber, MAX_PAGE) : 1;
  const params = { q: q || undefined, page, pageSize: PAGE_SIZE };
  const [deleting, setDeleting] = useState<AdminLead | null>(null);

  const leads = useQuery({
    queryKey: adminContentKeys.leads(params),
    queryFn: () => fetchAdminLeads(params),
    placeholderData: keepPreviousData,
  });

  const remove = useMutation({
    mutationFn: deleteLead,
    onSuccess: async () => {
      toast({ variant: 'success', title: 'Lead deleted' });
      setDeleting(null);
      await queryClient.invalidateQueries({ queryKey: ['admin', 'content', 'leads'] });
    },
  });

  const hrefForPage = (next: number) => {
    const search = new URLSearchParams(searchParams);
    if (next > 1) search.set('page', String(next));
    else search.delete('page');
    const text = search.toString();
    return text ? `/admin/content/leads?${text}` : '/admin/content/leads';
  };

  const columns: TableColumn<AdminLead>[] = [
    {
      key: 'email',
      header: 'Email',
      render: (row) => <span className="break-all">{row.email}</span>,
    },
    { key: 'name', header: 'Name', render: (row) => row.name ?? '—' },
    {
      key: 'createdAt',
      header: 'Signed up',
      hideOnMobile: true,
      render: (row) => formatDateTime(row.createdAt),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (row) => (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Delete ${row.email}`}
          onClick={() => {
            remove.reset();
            setDeleting(row);
          }}
        >
          <Trash2 aria-hidden="true" className="size-4" />
          <span className="hidden sm:inline">Delete</span>
        </Button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <ContentHeader />
      <div className="rounded-xl border border-border bg-surface p-4">
        <SearchForm
          key={q}
          initial={q}
          onSearch={(value) => setSearchParams(value ? { q: value } : {})}
        />
      </div>
      {leads.isError ? (
        <ErrorState
          title="We couldn't load the leads"
          message="Check your connection and try again."
          onRetry={() => void leads.refetch()}
        />
      ) : (
        <div
          className={cn('flex flex-col gap-6', leads.isPlaceholderData && 'opacity-60')}
          aria-busy={leads.isPlaceholderData || undefined}
        >
          <Table
            caption="Leads"
            columns={columns}
            rows={leads.data?.data ?? []}
            getRowKey={(row) => row.id}
            loading={leads.isPending}
            emptyTitle={q ? 'No leads match this search' : 'No leads yet'}
            emptyDescription={
              q ? 'Try a different search.' : 'Visitors who sign up in the footer appear here.'
            }
            emptyAction={
              q ? (
                <ButtonLink to="/admin/content/leads" variant="secondary">
                  Clear search
                </ButtonLink>
              ) : undefined
            }
          />
          {leads.data && (
            <Pagination
              label="Lead list pages"
              page={leads.data.meta.page}
              totalPages={leads.data.meta.totalPages}
              hrefForPage={hrefForPage}
            />
          )}
        </div>
      )}
      {deleting && (
        <ConfirmDialog
          open
          title="Delete this lead?"
          description={`${deleting.email} will be removed from the list.`}
          confirmLabel="Delete lead"
          destructive
          loading={remove.isPending}
          onConfirm={() => remove.mutate(deleting.id)}
          onClose={() => setDeleting(null)}
        >
          {remove.isError && <Alert variant="error">{errorMessage(remove.error)}</Alert>}
        </ConfirmDialog>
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
    <form role="search" onSubmit={onSubmit} className="flex items-end gap-2">
      <Field label="Email or name" className="flex-1">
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
