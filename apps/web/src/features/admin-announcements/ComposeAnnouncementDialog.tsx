import type { CreateAnnouncementRequest } from '@avp/shared';
import {
  ANNOUNCEMENT_SUBJECT_MAX_LENGTH,
  createAnnouncementRequestSchema,
  MAX_PAGE_SIZE,
} from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type SubmitEvent } from 'react';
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
 * queued (it cannot be recalled once sent). The API has no idempotency for announcements, so
 * while one is being queued the confirmation can't be left: going back and sending again would
 * email every student twice.
 */
export function ComposeAnnouncementDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [courseId, setCourseId] = useState('');
  const [subject, setSubject] = useState('');
  const [bodyHtml, setBodyHtml] = useState('');
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState<CreateAnnouncementRequest | null>(null);
  // Set synchronously on Send (before `isPending` re-renders) and cleared once the request settles.
  const sending = useRef(false);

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
    onSettled: () => {
      sending.current = false;
    },
  });

  const errors = { ...apiFieldErrors(send.error), ...clientErrors };
  const formError = formLevelError(send.error, SHOWN_FIELDS);

  const review = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Never reset a request that is still running: that would enable Send for a second POST.
    if (sending.current) return;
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
    // Back, Escape, the close button and the backdrop do nothing while it is being queued.
    const backToEditing = () => {
      if (!sending.current) setPending(null);
    };
    const confirm = () => {
      if (sending.current) return;
      sending.current = true;
      send.mutate(pending);
    };
    return (
      <Dialog
        open
        role="alertdialog"
        title="Send this announcement?"
        initialFocus="[data-dialog-cancel]"
        onClose={backToEditing}
        footer={
          <>
            <Button
              variant="secondary"
              data-dialog-cancel=""
              disabled={send.isPending}
              onClick={backToEditing}
            >
              Back to editing
            </Button>
            <Button loading={send.isPending} onClick={confirm}>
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
