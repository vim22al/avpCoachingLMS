import type { CreateAnnouncementRequest } from '@avp/shared';
import {
  ANNOUNCEMENT_SUBJECT_MAX_LENGTH,
  createAnnouncementRequestSchema,
  MAX_PAGE_SIZE,
} from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Field, Input, Select } from '../../components/ui/Input';
import { useToast } from '../../hooks/useToast';
import {
  apiFieldErrors,
  formLevelError,
  zodFieldErrors,
  type FieldErrors,
} from '../../lib/form-errors';
import { fetchAdminCourses } from '../admin-courses/api';
import { RichTextEditor } from '../admin-courses/RichTextEditor';
import { announcementKeys, createAnnouncement } from './api';

const SHOWN_FIELDS = ['courseId', 'subject', 'bodyHtml'];

/**
 * Writes an announcement email, then asks for confirmation naming the audience before it is
 * queued (it cannot be recalled once sent).
 */
export function ComposeAnnouncementDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [courseId, setCourseId] = useState('');
  const [subject, setSubject] = useState('');
  const [bodyHtml, setBodyHtml] = useState('');
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState<CreateAnnouncementRequest | null>(null);

  const courses = useQuery({
    queryKey: announcementKeys.courseOptions,
    queryFn: () => fetchAdminCourses({ pageSize: MAX_PAGE_SIZE, sort: 'title' }),
    staleTime: 60_000,
  });
  const courseTitle = (id: string | undefined) =>
    courses.data?.data.find((course) => course.id === id)?.title ?? 'the selected course';

  const send = useMutation({
    mutationFn: createAnnouncement,
    onSuccess: (announcement) => {
      void queryClient.invalidateQueries({ queryKey: announcementKeys.all });
      toast({
        variant: 'success',
        title: 'Announcement queued',
        description: `${announcement.recipientCount.toLocaleString('en-IN')} email${announcement.recipientCount === 1 ? '' : 's'} will be sent over the next few minutes.`,
      });
      onClose();
    },
    // Back to the form so the problem shows next to its field.
    onError: () => setPending(null),
  });

  const errors = { ...apiFieldErrors(send.error), ...clientErrors };
  const formError = formLevelError(send.error, SHOWN_FIELDS);

  const review = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = createAnnouncementRequestSchema.safeParse({
      ...(courseId ? { courseId } : {}),
      subject,
      bodyHtml,
    });
    if (!parsed.success) {
      send.reset();
      setClientErrors(zodFieldErrors(parsed.error));
      return;
    }
    setClientErrors({});
    send.reset();
    setPending(parsed.data);
  };

  if (pending) {
    const audience = pending.courseId
      ? `every student who can access “${courseTitle(pending.courseId)}” now`
      : 'every active student with a confirmed email';
    return (
      <Dialog
        open
        role="alertdialog"
        title="Send this announcement?"
        initialFocus="[data-dialog-cancel]"
        onClose={() => setPending(null)}
        footer={
          <>
            <Button variant="secondary" data-dialog-cancel="" onClick={() => setPending(null)}>
              Back to editing
            </Button>
            <Button loading={send.isPending} onClick={() => send.mutate(pending)}>
              Send announcement
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink">
          “{pending.subject}” will be emailed to <strong>{audience}</strong>. Students who opted out
          of announcement emails are skipped. It can’t be recalled once sent.
        </p>
      </Dialog>
    );
  }

  return (
    <Dialog open size="lg" title="New announcement" onClose={onClose}>
      <form noValidate onSubmit={review} className="flex flex-col gap-4">
        {formError && <Alert variant="error">{formError}</Alert>}
        <Field
          label="Audience"
          error={errors.courseId}
          hint={
            courses.isError ? 'Courses could not be loaded; you can still send to all.' : undefined
          }
        >
          {(field) => (
            <Select
              {...field}
              value={courseId}
              onChange={(event) => setCourseId(event.target.value)}
            >
              <option value="">All students</option>
              {(courses.data?.data ?? []).map((course) => (
                <option key={course.id} value={course.id}>
                  Students of {course.title}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Subject" required error={errors.subject}>
          {(field) => (
            <Input
              {...field}
              value={subject}
              maxLength={ANNOUNCEMENT_SUBJECT_MAX_LENGTH}
              onChange={(event) => setSubject(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Message"
          required
          error={errors.bodyHtml}
          hint="Basic formatting only; anything else is removed when it is sent."
        >
          {(field) => (
            <RichTextEditor {...field} rows={8} value={bodyHtml} onChange={setBodyHtml} />
          )}
        </Field>
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Review and send</Button>
        </div>
      </form>
    </Dialog>
  );
}
