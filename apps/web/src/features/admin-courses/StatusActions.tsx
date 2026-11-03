import type { AdminCourseDetail } from '@avp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Archive, Eye, EyeOff, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Dialog';
import { useToast } from '../../hooks/useToast';
import { isApiError, type ApiError } from '../../lib/api-client';
import { errorMessage } from '../../lib/form-errors';
import { changeCourseStatus, deleteCourse, type CourseStatusAction } from './api';
import { invalidateCourseLists, storeCourse } from './hooks';
import { IssueList } from './labels';
import { adminCourseKeys } from './query-keys';

type Action = CourseStatusAction | 'delete';

const COPY: Record<
  Action,
  { button: string; title: string; description: string; done: string; failed: string }
> = {
  publish: {
    button: 'Publish',
    title: 'Publish this course?',
    description:
      'It goes live on the website straight away. Public courses are listed in the catalogue; unlisted ones are reachable only by their link.',
    done: 'Course published',
    failed: 'Could not publish the course',
  },
  unpublish: {
    button: 'Unpublish',
    title: 'Unpublish this course?',
    description:
      'It moves back to draft and disappears from the website. You can publish it again at any time.',
    done: 'Course moved to draft',
    failed: 'Could not unpublish the course',
  },
  archive: {
    button: 'Archive',
    title: 'Archive this course?',
    description:
      'It is hidden from the website and no longer sold. Use this instead of deleting a course people have bought. You can publish it again later.',
    done: 'Course archived',
    failed: 'Could not archive the course',
  },
  delete: {
    button: 'Delete',
    title: 'Delete this course permanently?',
    description:
      'The course, its sections and its lessons are removed for good. This cannot be undone.',
    done: 'Course deleted',
    failed: 'Could not delete the course',
  },
};

/** An archived course goes back to draft (to edit, republish later or delete) — same API call. */
const ARCHIVED_UNPUBLISH_COPY: (typeof COPY)['unpublish'] = {
  button: 'Move to draft',
  title: 'Move this course back to draft?',
  description:
    'It stays hidden from the website. As a draft it can be edited and published again, or deleted if nobody has bought it.',
  done: 'Course moved to draft',
  failed: 'Could not move the course to draft',
};

function copyFor(action: Action, course: AdminCourseDetail) {
  return action === 'unpublish' && course.status === 'ARCHIVED'
    ? ARCHIVED_UNPUBLISH_COPY
    : COPY[action];
}

const HAS_FINANCIAL_HISTORY_MESSAGE =
  'This course has orders, enrollments or student progress, so it cannot be deleted. Archive it instead to hide it from the website.';

/** The actions allowed from each status (mirrors the server's rules). */
function availableActions(course: AdminCourseDetail): Action[] {
  switch (course.status) {
    case 'DRAFT':
      return ['publish', 'archive', 'delete'];
    case 'PUBLISHED':
      return ['unpublish', 'archive'];
    case 'ARCHIVED':
      return ['publish', 'unpublish'];
  }
}

const ICONS = { publish: Eye, unpublish: EyeOff, archive: Archive, delete: Trash2 } as const;

/**
 * Publish / unpublish ("Move to draft" when archived) / archive / delete, each behind a
 * confirmation. A refused publish shows every unmet rule from the 409 response so the admin
 * knows what to fix.
 */
export function StatusActions({ course }: { course: AdminCourseDetail }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [pending, setPending] = useState<Action | null>(null);
  const [publishIssues, setPublishIssues] = useState<ApiError | null>(null);

  const mutation = useMutation({
    mutationFn: async (action: Action) => {
      if (action === 'delete') {
        await deleteCourse(course.id);
        return null;
      }
      return changeCourseStatus(course.id, action);
    },
    onSuccess: async (updated, action) => {
      setPending(null);
      setPublishIssues(null);
      toast({ variant: 'success', title: copyFor(action, course).done });
      if (updated) {
        storeCourse(queryClient, updated);
        return;
      }
      invalidateCourseLists(queryClient);
      await navigate('/admin/courses', { replace: true });
      queryClient.removeQueries({ queryKey: adminCourseKeys.detail(course.id) });
    },
    onError: (error, action) => {
      if (isApiError(error, 'PUBLISH_REQUIREMENTS_NOT_MET')) {
        setPending(null);
        setPublishIssues(error);
        return;
      }
      // The dialog stays open with the reason (e.g. HAS_FINANCIAL_HISTORY) for delete.
      if (action !== 'delete') {
        setPending(null);
        toast({
          variant: 'error',
          title: copyFor(action, course).failed,
          description: errorMessage(error),
        });
      }
      // The server knows best: a stale status (e.g. changed in another tab) is refetched.
      void queryClient.invalidateQueries({ queryKey: adminCourseKeys.detail(course.id) });
    },
  });

  const open = (action: Action) => {
    mutation.reset();
    setPending(action);
  };

  const deleteError =
    pending === 'delete' && mutation.isError
      ? isApiError(mutation.error, 'HAS_FINANCIAL_HISTORY')
        ? HAS_FINANCIAL_HISTORY_MESSAGE
        : errorMessage(mutation.error)
      : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {availableActions(course).map((action) => {
          const Icon = ICONS[action];
          return (
            <Button
              key={action}
              variant={
                action === 'publish' ? 'primary' : action === 'delete' ? 'danger' : 'secondary'
              }
              disabled={mutation.isPending}
              onClick={() => open(action)}
            >
              <Icon aria-hidden="true" className="size-4" />
              {copyFor(action, course).button}
            </Button>
          );
        })}
      </div>

      {publishIssues && (
        <Alert variant="error" title="The course can't be published yet">
          <IssueList issues={publishIssues.details} />
        </Alert>
      )}

      {pending && (
        <ConfirmDialog
          open
          title={copyFor(pending, course).title}
          description={copyFor(pending, course).description}
          confirmLabel={copyFor(pending, course).button}
          destructive={pending === 'delete'}
          loading={mutation.isPending}
          onConfirm={() => mutation.mutate(pending)}
          onClose={() => setPending(null)}
        >
          {deleteError && <Alert variant="error">{deleteError}</Alert>}
        </ConfirmDialog>
      )}
    </div>
  );
}
