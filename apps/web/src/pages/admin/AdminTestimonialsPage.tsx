import type { AdminTestimonial } from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Skeleton } from '../../components/ui/Skeleton';
import {
  adminContentKeys,
  deleteTestimonial,
  fetchAllTestimonials,
  reorderTestimonials,
} from '../../features/admin-content/api';
import { ContentHeader } from '../../features/admin-content/ContentNav';
import { TestimonialDialog } from '../../features/admin-content/TestimonialDialog';
import { moveItem, ReorderButtons, useReorderFocus } from '../../features/admin-courses/reorder';
import { siteKeys } from '../../features/site/query-keys';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { errorMessage } from '../../lib/form-errors';

type DialogState =
  | { kind: 'create' }
  | { kind: 'edit'; testimonial: AdminTestimonial }
  | { kind: 'delete'; testimonial: AdminTestimonial }
  | null;

/** /admin/content/testimonials — student quotes, in the order the site shows them. */
export function AdminTestimonialsPage() {
  usePageTitle('Testimonials');
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [dialog, setDialog] = useState<DialogState>(null);
  const testimonials = useQuery({
    queryKey: adminContentKeys.testimonials,
    queryFn: fetchAllTestimonials,
  });
  const focusAfterMove = useReorderFocus(testimonials.data);

  const reorder = useMutation({
    mutationFn: reorderTestimonials,
    onSuccess: async (list) => {
      queryClient.setQueryData(adminContentKeys.testimonials, list);
      await queryClient.invalidateQueries({ queryKey: siteKeys.site });
    },
    onError: async (error) => {
      toast({ variant: 'error', title: 'Could not reorder', description: errorMessage(error) });
      await queryClient.invalidateQueries({ queryKey: adminContentKeys.testimonials });
    },
  });

  const remove = useMutation({
    mutationFn: deleteTestimonial,
    onSuccess: async () => {
      toast({ variant: 'success', title: 'Testimonial deleted' });
      setDialog(null);
      await queryClient.invalidateQueries({ queryKey: adminContentKeys.testimonials });
      await queryClient.invalidateQueries({ queryKey: siteKeys.site });
    },
  });

  const list = testimonials.data ?? [];
  const move = (index: number, delta: -1 | 1) => {
    const item = list[index];
    if (!item) return;
    focusAfterMove(`testimonial-${item.id}`, delta < 0 ? 'up' : 'down');
    reorder.mutate(moveItem(list, index, delta).map((testimonial) => testimonial.id));
  };
  const deleting = dialog?.kind === 'delete' ? dialog.testimonial : null;

  return (
    <div className="flex flex-col gap-6">
      <ContentHeader />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          Published quotes appear on the home page in this order, and on their course's page.
        </p>
        <Button onClick={() => setDialog({ kind: 'create' })}>
          <Plus aria-hidden="true" className="size-4" />
          New testimonial
        </Button>
      </div>

      {testimonials.isPending ? (
        <div role="status" className="flex flex-col gap-3">
          <span className="sr-only">Loading the testimonials</span>
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : testimonials.isError ? (
        <ErrorState
          title="We couldn't load the testimonials"
          message="Check your connection and try again."
          onRetry={() => void testimonials.refetch()}
        />
      ) : list.length === 0 ? (
        <EmptyState
          title="No testimonials yet"
          description="Add what students say about your courses."
        />
      ) : (
        <ol
          aria-label="Testimonials"
          aria-busy={reorder.isPending || undefined}
          className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface"
        >
          {list.map((testimonial, index) => (
            <li key={testimonial.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-ink">{testimonial.authorName}</span>
                  {testimonial.authorTitle && (
                    <span className="text-sm text-muted">{testimonial.authorTitle}</span>
                  )}
                  {testimonial.isPublished ? (
                    <Badge variant="success">Published</Badge>
                  ) : (
                    <Badge>Hidden</Badge>
                  )}
                  {testimonial.rating !== null && (
                    <span className="inline-flex items-center gap-1 text-sm text-muted">
                      <Star
                        aria-hidden="true"
                        className="size-4 text-warning"
                        fill="currentColor"
                      />
                      {testimonial.rating}/5
                    </span>
                  )}
                </div>
                <p className="line-clamp-3 text-sm whitespace-pre-line text-ink">
                  “{testimonial.quote}”
                </p>
                {testimonial.course && (
                  <p className="text-xs text-muted">Course: {testimonial.course.title}</p>
                )}
              </div>
              <span className="inline-flex shrink-0 items-center">
                <ReorderButtons
                  itemKey={`testimonial-${testimonial.id}`}
                  label={`testimonial from ${testimonial.authorName}`}
                  index={index}
                  count={list.length}
                  busy={reorder.isPending}
                  onMove={(delta) => move(index, delta)}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Edit testimonial from ${testimonial.authorName}`}
                  onClick={() => setDialog({ kind: 'edit', testimonial })}
                >
                  <Pencil aria-hidden="true" className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Delete testimonial from ${testimonial.authorName}`}
                  onClick={() => {
                    remove.reset();
                    setDialog({ kind: 'delete', testimonial });
                  }}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                </Button>
              </span>
            </li>
          ))}
        </ol>
      )}

      {dialog?.kind === 'create' && (
        <TestimonialDialog testimonial={null} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'edit' && (
        <TestimonialDialog testimonial={dialog.testimonial} onClose={() => setDialog(null)} />
      )}
      {deleting && (
        <ConfirmDialog
          open
          title="Delete this testimonial?"
          description={`The quote from ${deleting.authorName} will be removed. To keep it but hide it, edit it and untick “Published”.`}
          confirmLabel="Delete testimonial"
          destructive
          loading={remove.isPending}
          onConfirm={() => remove.mutate(deleting.id)}
          onClose={() => setDialog(null)}
        >
          {remove.isError && <Alert variant="error">{errorMessage(remove.error)}</Alert>}
        </ConfirmDialog>
      )}
    </div>
  );
}
