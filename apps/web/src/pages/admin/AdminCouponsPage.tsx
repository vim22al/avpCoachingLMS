import type { AdminCoupon } from '@avp/shared';
import { MAX_PAGE } from '@avp/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { useSearchParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button, ButtonLink } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Dialog';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Input, Select } from '../../components/ui/Input';
import { Pagination } from '../../components/ui/Pagination';
import { Table, type TableColumn } from '../../components/ui/Table';
import { deleteCoupon, fetchAdminCoupons, updateCoupon } from '../../features/admin-coupons/api';
import { discountLabel, usageCount } from '../../features/admin-coupons/coupon-form';
import { CouponDialog } from '../../features/admin-coupons/CouponDialog';
import { adminCouponKeys } from '../../features/admin-coupons/query-keys';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { isApiError } from '../../lib/api-client';
import { cn } from '../../lib/cn';
import { formatDateTime } from '../../lib/dates';
import { errorMessage } from '../../lib/form-errors';

export const ADMIN_COUPON_PAGE_SIZE = 20;

type DialogState =
  | { kind: 'create' }
  | { kind: 'edit'; coupon: AdminCoupon }
  | { kind: 'delete'; coupon: AdminCoupon }
  | null;

const ACTIVE_FILTERS = ['true', 'false'] as const;

function isActiveFilter(value: string | null): value is (typeof ACTIVE_FILTERS)[number] {
  return (ACTIVE_FILTERS as readonly (string | null)[]).includes(value);
}

function readParams(searchParams: URLSearchParams) {
  const active = searchParams.get('active');
  const page = Number(searchParams.get('page'));
  return {
    q: searchParams.get('q')?.trim().slice(0, 40) ?? '',
    active: isActiveFilter(active) ? active : undefined,
    page: Number.isInteger(page) && page > 1 ? Math.min(page, MAX_PAGE) : 1,
  };
}

function validity(coupon: AdminCoupon): string {
  if (!coupon.startsAt && !coupon.expiresAt) return 'Always';
  if (!coupon.expiresAt) return `From ${formatDateTime(coupon.startsAt ?? '')}`;
  if (!coupon.startsAt) return `Until ${formatDateTime(coupon.expiresAt)}`;
  return `${formatDateTime(coupon.startsAt)} – ${formatDateTime(coupon.expiresAt)}`;
}

/** /admin/coupons — discount codes for checkout (PRD §4.11). */
export function AdminCouponsPage() {
  usePageTitle('Coupons');
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);
  const filtered = params.q !== '' || params.active !== undefined;
  const [dialog, setDialog] = useState<DialogState>(null);
  const closeDialog = () => setDialog(null);

  const listParams = {
    q: params.q || undefined,
    active: params.active,
    page: params.page,
    pageSize: ADMIN_COUPON_PAGE_SIZE,
  };
  const coupons = useQuery({
    queryKey: adminCouponKeys.list(listParams),
    queryFn: () => fetchAdminCoupons(listParams),
    placeholderData: keepPreviousData,
  });

  const remove = useMutation({
    mutationFn: deleteCoupon,
    onSuccess: async () => {
      toast({ variant: 'success', title: 'Coupon deleted' });
      closeDialog();
      await queryClient.invalidateQueries({ queryKey: adminCouponKeys.all });
    },
  });

  const deactivate = useMutation({
    mutationFn: (couponId: string) => updateCoupon(couponId, { isActive: false }),
    onSuccess: async (coupon) => {
      toast({ variant: 'success', title: 'Coupon deactivated', description: coupon.code });
      closeDialog();
      await queryClient.invalidateQueries({ queryKey: adminCouponKeys.all });
    },
    onError: (error) =>
      toast({ variant: 'error', title: 'Could not deactivate', description: errorMessage(error) }),
  });

  const openDialog = (next: DialogState) => {
    if (next?.kind === 'delete') remove.reset();
    setDialog(next);
  };

  const update = (changes: Partial<Record<'q' | 'active', string>>) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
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
    return text ? `/admin/coupons?${text}` : '/admin/coupons';
  };

  const columns: TableColumn<AdminCoupon>[] = [
    {
      key: 'code',
      header: 'Code',
      render: (row) => <span className="font-mono font-semibold break-all">{row.code}</span>,
    },
    { key: 'discount', header: 'Discount', render: discountLabel },
    {
      key: 'courses',
      header: 'Courses',
      render: (row) =>
        row.appliesToAllCourses
          ? 'All courses'
          : row.courses.map((course) => course.title).join(', '),
    },
    { key: 'validity', header: 'Valid', hideOnMobile: true, render: validity },
    {
      key: 'uses',
      header: 'Uses',
      render: (row) => (
        <span className="tabular-nums">
          {usageCount(row)}
          {row.maxRedemptions !== null && ` / ${row.maxRedemptions}`}
          {row.reservedCount > 0 && (
            <span className="block text-xs text-muted">{row.reservedCount} awaiting payment</span>
          )}
        </span>
      ),
    },
    {
      key: 'isActive',
      header: 'Status',
      render: (row) =>
        row.isActive ? <Badge variant="success">Active</Badge> : <Badge>Inactive</Badge>,
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (row) => (
        <span className="inline-flex flex-wrap justify-end gap-1 md:justify-start">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => openDialog({ kind: 'edit', coupon: row })}
            aria-label={`Edit coupon ${row.code}`}
          >
            <Pencil aria-hidden="true" className="size-4" />
            <span className="hidden sm:inline">Edit</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => openDialog({ kind: 'delete', coupon: row })}
            aria-label={`Delete coupon ${row.code}`}
          >
            <Trash2 aria-hidden="true" className="size-4" />
            <span className="hidden sm:inline">Delete</span>
          </Button>
        </span>
      ),
    },
  ];

  const deleting = dialog?.kind === 'delete' ? dialog.coupon : null;
  const used = isApiError(remove.error, 'HAS_FINANCIAL_HISTORY');

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-ink">Coupons</h1>
        <Button onClick={() => openDialog({ kind: 'create' })}>
          <Plus aria-hidden="true" className="size-4" />
          New coupon
        </Button>
      </div>

      <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 md:flex-row md:items-end">
        <SearchForm key={params.q} initial={params.q} onSearch={(q) => update({ q })} />
        <Field label="Status" className="md:w-44">
          {(field) => (
            <Select
              {...field}
              value={params.active ?? ''}
              onChange={(event) => update({ active: event.target.value })}
            >
              <option value="">All coupons</option>
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </Select>
          )}
        </Field>
      </div>

      {coupons.isError ? (
        <ErrorState
          title="We couldn't load the coupons"
          message="Check your connection and try again."
          onRetry={() => void coupons.refetch()}
        />
      ) : (
        <div
          className={cn('flex flex-col gap-6', coupons.isPlaceholderData && 'opacity-60')}
          aria-busy={coupons.isPlaceholderData || undefined}
        >
          <Table
            caption="Coupons"
            columns={columns}
            rows={coupons.data?.data ?? []}
            getRowKey={(row) => row.id}
            loading={coupons.isPending}
            emptyTitle={filtered ? 'No coupons match these filters' : 'No coupons yet'}
            emptyDescription={
              filtered
                ? 'Try a different search or status.'
                : 'Create a code students can use at checkout.'
            }
            emptyAction={
              filtered ? (
                <ButtonLink to="/admin/coupons" variant="secondary">
                  Clear filters
                </ButtonLink>
              ) : (
                <Button onClick={() => openDialog({ kind: 'create' })}>
                  <Plus aria-hidden="true" className="size-4" />
                  New coupon
                </Button>
              )
            }
          />
          {coupons.data && (
            <Pagination
              label="Coupon list pages"
              page={coupons.data.meta.page}
              totalPages={coupons.data.meta.totalPages}
              hrefForPage={hrefForPage}
            />
          )}
        </div>
      )}

      {dialog?.kind === 'create' && <CouponDialog coupon={null} onClose={closeDialog} />}
      {dialog?.kind === 'edit' && <CouponDialog coupon={dialog.coupon} onClose={closeDialog} />}
      {deleting && (
        <ConfirmDialog
          open
          title="Delete this coupon?"
          description={`“${deleting.code}” will be deleted. This cannot be undone.`}
          confirmLabel="Delete coupon"
          destructive
          loading={remove.isPending}
          onConfirm={() => remove.mutate(deleting.id)}
          onClose={closeDialog}
        >
          {remove.isError && (
            <Alert variant="error" title={used ? 'This coupon has been used' : undefined}>
              {used
                ? 'Coupons that students have used are kept for the order records. Deactivate it instead so nobody can use it again.'
                : errorMessage(remove.error)}
              {used && deleting.isActive && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="mt-3"
                  loading={deactivate.isPending}
                  onClick={() => deactivate.mutate(deleting.id)}
                >
                  Deactivate instead
                </Button>
              )}
            </Alert>
          )}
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
    <form role="search" onSubmit={onSubmit} className="flex flex-1 items-end gap-2">
      <Field label="Search by code" className="flex-1">
        {(field) => (
          <Input
            {...field}
            type="search"
            maxLength={40}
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
