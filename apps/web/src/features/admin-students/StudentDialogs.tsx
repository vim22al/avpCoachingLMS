import type { AdminStudentEnrollment, CourseStatus } from '@avp/shared';
import {
  ENROLLMENT_REASON_MAX_LENGTH,
  extendEnrollmentRequestSchema,
  MAX_PAGE_SIZE,
} from '@avp/shared';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode, type SubmitEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Field, Input, Select, Textarea } from '../../components/ui/Input';
import { Skeleton } from '../../components/ui/Skeleton';
import { fromDateTimeLocal, toDateTimeLocal } from '../../lib/dates';
import { errorMessage } from '../../lib/form-errors';
import { fetchAdminCourses } from '../admin-courses/api';
import { adminStudentKeys } from './api';

const REASON_MAX = 200;

/** The shared reason rule (3–200 characters); returns the problem or undefined. */
export function reasonProblem(reason: string, required: boolean): string | undefined {
  const text = reason.trim();
  if (!text) return required ? 'Give a short reason (at least 3 characters)' : undefined;
  if (text.length < 3) return 'Give a short reason (at least 3 characters)';
  if (text.length > REASON_MAX) return `At most ${REASON_MAX} characters`;
  return undefined;
}

interface ReasonDialogProps {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  /** Without a reason the action is refused (suspend, revoke). */
  reasonRequired: boolean;
  reasonHint?: string;
  destructive?: boolean;
  loading: boolean;
  error: unknown;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}

/** A confirmation that asks why (the reason goes into the audit log). */
export function ReasonDialog({
  title,
  description,
  confirmLabel,
  reasonRequired,
  reasonHint = 'Kept in the audit log.',
  destructive = false,
  loading,
  error,
  onConfirm,
  onClose,
}: ReasonDialogProps) {
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | undefined>();

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = reasonProblem(reason, reasonRequired);
    setProblem(found);
    if (!found) onConfirm(reason.trim());
  };

  return (
    <Dialog open role="alertdialog" title={title} description={description} onClose={onClose}>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {Boolean(error) && <Alert variant="error">{errorMessage(error)}</Alert>}
        <Field
          label={reasonRequired ? 'Reason' : 'Reason (optional)'}
          required={reasonRequired}
          hint={reasonHint}
          error={problem}
        >
          {(field) => (
            <Textarea
              {...field}
              rows={2}
              maxLength={REASON_MAX}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          )}
        </Field>
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant={destructive ? 'danger' : 'primary'} loading={loading}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Sets a new end date for an enrollment (or lifetime access); reopens expired access too. */
export function ExtendEnrollmentDialog({
  enrollment,
  loading,
  error,
  onConfirm,
  onClose,
}: {
  enrollment: AdminStudentEnrollment;
  loading: boolean;
  error: unknown;
  onConfirm: (input: { expiresAt: string | null; reason?: string }) => void;
  onClose: () => void;
}) {
  const [lifetime, setLifetime] = useState(enrollment.expiresAt === null);
  const [ends, setEnds] = useState(toDateTimeLocal(enrollment.expiresAt));
  const [reason, setReason] = useState('');
  const [problems, setProblems] = useState<{ ends?: string; reason?: string }>({});

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const expiresAt = lifetime ? null : fromDateTimeLocal(ends);
    const next = {
      ends: !lifetime && !expiresAt ? 'Choose the new end date and time' : undefined,
      reason: reasonProblem(reason, false),
    };
    if (!next.ends && expiresAt && Date.parse(expiresAt) <= Date.now()) {
      next.ends = 'Choose a date in the future';
    }
    setProblems(next);
    if (next.ends || next.reason) return;
    const parsed = extendEnrollmentRequestSchema.safeParse({
      expiresAt,
      ...(reason.trim() ? { reason: reason.trim() } : {}),
    });
    if (parsed.success) onConfirm(parsed.data);
  };

  return (
    <Dialog open title={`Change access to ${enrollment.course.title}`} onClose={onClose}>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {Boolean(error) && <Alert variant="error">{errorMessage(error)}</Alert>}
        <label className="flex items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            className="size-4"
            checked={lifetime}
            onChange={(event) => setLifetime(event.target.checked)}
          />
          Lifetime access (no end date)
        </label>
        {!lifetime && (
          <Field label="Access ends" required error={problems.ends} hint="Your local time.">
            {(field) => (
              <Input
                {...field}
                type="datetime-local"
                value={ends}
                onChange={(event) => setEnds(event.target.value)}
              />
            )}
          </Field>
        )}
        <Field label="Reason (optional)" error={problems.reason} hint="Kept in the audit log.">
          {(field) => (
            <Input
              {...field}
              maxLength={REASON_MAX}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          )}
        </Field>
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={loading}>
            Save access
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

const COURSE_STATUS_NOTE: Partial<Record<CourseStatus, string>> = {
  DRAFT: ' (draft)',
  ARCHIVED: ' (archived)',
};

/** Gives a student access to a course without payment (POST /admin/enrollments). */
export function ManualEnrollDialog({
  studentName,
  enrolledCourseIds,
  loading,
  error,
  onConfirm,
  onClose,
}: {
  studentName: string;
  /** Courses the student can already open (left out of the picker). */
  enrolledCourseIds: string[];
  loading: boolean;
  error: unknown;
  onConfirm: (input: { courseId: string; reason: string; expiresAt?: string | null }) => void;
  onClose: () => void;
}) {
  const courses = useQuery({
    queryKey: adminStudentKeys.courseOptions,
    queryFn: () => fetchAdminCourses({ pageSize: MAX_PAGE_SIZE, sort: 'title' }),
    staleTime: 60_000,
  });
  const [courseId, setCourseId] = useState('');
  const [reason, setReason] = useState('');
  const [customEnd, setCustomEnd] = useState(false);
  const [ends, setEnds] = useState('');
  const [problems, setProblems] = useState<{ course?: string; reason?: string; ends?: string }>({});
  const options = (courses.data?.data ?? []).filter(
    (course) => course.status !== 'ARCHIVED' && !enrolledCourseIds.includes(course.id),
  );

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const expiresAt = customEnd ? fromDateTimeLocal(ends) : undefined;
    const next = {
      course: courseId ? undefined : 'Choose a course',
      reason: reasonProblem(reason, true),
      ends: customEnd && !expiresAt ? 'Choose the end date and time' : undefined,
    };
    setProblems(next);
    if (next.course || next.reason || next.ends) return;
    onConfirm({
      courseId,
      reason: reason.trim(),
      ...(customEnd ? { expiresAt } : {}),
    });
  };

  return (
    <Dialog
      open
      title={`Enroll ${studentName}`}
      description="The student gets access at once and is emailed about it. No payment is taken."
      onClose={onClose}
    >
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {Boolean(error) && <Alert variant="error">{errorMessage(error)}</Alert>}
        {courses.isPending ? (
          <Skeleton className="h-11 w-full" />
        ) : courses.isError ? (
          <Alert variant="error">Could not load the courses.</Alert>
        ) : (
          <Field label="Course" required error={problems.course}>
            {(field) => (
              <Select
                {...field}
                value={courseId}
                onChange={(event) => setCourseId(event.target.value)}
              >
                <option value="">Choose a course…</option>
                {options.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.title}
                    {COURSE_STATUS_NOTE[course.status] ?? ''}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <Field
          label="Reason"
          required
          error={problems.reason}
          hint="E.g. “Paid by bank transfer”. Kept in the audit log."
        >
          {(field) => (
            <Input
              {...field}
              maxLength={ENROLLMENT_REASON_MAX_LENGTH}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          )}
        </Field>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            className="size-4"
            checked={customEnd}
            onChange={(event) => setCustomEnd(event.target.checked)}
          />
          Set an end date (otherwise the course’s access policy applies)
        </label>
        {customEnd && (
          <Field label="Access ends" required error={problems.ends} hint="Your local time.">
            {(field) => (
              <Input
                {...field}
                type="datetime-local"
                value={ends}
                onChange={(event) => setEnds(event.target.value)}
              />
            )}
          </Field>
        )}
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={loading}>
            Enroll student
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
