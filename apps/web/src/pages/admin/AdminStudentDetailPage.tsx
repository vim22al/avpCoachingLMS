import type { AdminStudentDetail, AdminStudentEnrollment, AdminStudentSession } from '@avp/shared';
import { formatPaise } from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  KeyRound,
  LogOut,
  MailCheck,
  MonitorSmartphone,
  Plus,
  UserCheck,
  UserX,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { ConfirmDialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Skeleton } from '../../components/ui/Skeleton';
import {
  adminStudentKeys,
  createManualEnrollment,
  extendEnrollment,
  fetchAdminStudent,
  reactivateStudent,
  revokeEnrollment,
  revokeStudentSessions,
  sendStudentEmail,
  suspendStudent,
  type StudentEmailAction,
} from '../../features/admin-students/api';
import { ENROLLMENT_SOURCE_LABELS, StudentStatusBadge } from '../../features/admin-students/labels';
import {
  ExtendEnrollmentDialog,
  ManualEnrollDialog,
  ReasonDialog,
} from '../../features/admin-students/StudentDialogs';
import { ProgressBar } from '../../features/learning/ProgressBar';
import { EnrollmentStatusBadge, OrderStatusBadge } from '../../features/student/labels';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { isApiError } from '../../lib/api-client';
import { formatDateTime } from '../../lib/dates';
import { errorMessage } from '../../lib/form-errors';

const EMAIL_ACTIONS: Record<
  StudentEmailAction,
  { label: string; title: string; description: string; sent: string }
> = {
  'password-reset': {
    label: 'Send password reset',
    title: 'Send a password reset link?',
    description:
      'The student gets an email with a link to choose a new password. Their current password keeps working until they do.',
    sent: 'Password reset link sent',
  },
  'device-reset': {
    label: 'Send device reset',
    title: 'Send a device reset link?',
    description:
      'The student gets an email with a link that signs out all their devices, so they can sign in on a new one.',
    sent: 'Device reset link sent',
  },
  'resend-verification': {
    label: 'Resend verification email',
    title: 'Resend the verification email?',
    description: 'The student gets a new link to confirm their email address.',
    sent: 'Verification email sent',
  },
};

type DialogState =
  | { kind: 'suspend' }
  | { kind: 'reactivate' }
  | { kind: 'email'; action: StudentEmailAction }
  | { kind: 'enroll' }
  | { kind: 'revoke'; enrollment: AdminStudentEnrollment }
  | { kind: 'extend'; enrollment: AdminStudentEnrollment }
  | { kind: 'session'; session: AdminStudentSession }
  | { kind: 'all-sessions' }
  | null;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-ink sm:text-right">{children}</dd>
    </div>
  );
}

function enrollmentPeriod(enrollment: AdminStudentEnrollment): string {
  if (enrollment.revokedAt) return `Removed ${formatDateTime(enrollment.revokedAt)}`;
  if (!enrollment.expiresAt) return 'Lifetime access';
  return `${enrollment.status === 'EXPIRED' ? 'Ended' : 'Ends'} ${formatDateTime(enrollment.expiresAt)}`;
}

function StudentView({ student }: { student: AdminStudentDetail }) {
  usePageTitle(student.name);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [dialog, setDialog] = useState<DialogState>(null);
  const [emailResult, setEmailResult] = useState<{
    action: StudentEmailAction;
    sent: boolean;
  } | null>(null);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: adminStudentKeys.all });
  };
  const close = () => setDialog(null);

  const statusChange = useMutation({
    mutationFn: ({ suspend, reason }: { suspend: boolean; reason: string }) =>
      suspend ? suspendStudent(student.id, reason) : reactivateStudent(student.id, reason),
    onSuccess: async (updated, { suspend }) => {
      queryClient.setQueryData(adminStudentKeys.detail(updated.id), updated);
      toast({
        variant: 'success',
        title: suspend ? 'Student suspended' : 'Student reactivated',
        description: suspend ? 'They have been signed out everywhere.' : undefined,
      });
      close();
      await refresh();
    },
  });

  const email = useMutation({
    mutationFn: (action: StudentEmailAction) => sendStudentEmail(student.id, action),
    onSuccess: (result, action) => {
      setEmailResult({ action, sent: result.emailSent });
      toast(
        result.emailSent
          ? { variant: 'success', title: EMAIL_ACTIONS[action].sent }
          : {
              variant: 'error',
              title: 'The email was not sent',
              description: 'The email provider refused it. Try again later.',
            },
      );
      close();
    },
  });

  const enroll = useMutation({
    mutationFn: (input: { courseId: string; reason: string; expiresAt?: string | null }) =>
      createManualEnrollment({ userId: student.id, ...input }),
    onSuccess: async (enrollment) => {
      toast({
        variant: 'success',
        title: 'Student enrolled',
        description: enrollment.course.title,
      });
      close();
      await refresh();
    },
  });

  const revoke = useMutation({
    mutationFn: ({ enrollmentId, reason }: { enrollmentId: string; reason: string }) =>
      revokeEnrollment(enrollmentId, { reason }),
    onSuccess: async (enrollment) => {
      toast({ variant: 'success', title: 'Access removed', description: enrollment.course.title });
      close();
      await refresh();
    },
  });

  const extend = useMutation({
    mutationFn: ({
      enrollmentId,
      input,
    }: {
      enrollmentId: string;
      input: { expiresAt: string | null; reason?: string };
    }) => extendEnrollment(enrollmentId, input),
    onSuccess: async (enrollment) => {
      toast({ variant: 'success', title: 'Access updated', description: enrollment.course.title });
      close();
      await refresh();
    },
  });

  const sessions = useMutation({
    mutationFn: (sessionId?: string) => revokeStudentSessions(student.id, sessionId),
    onSuccess: async (result) => {
      toast({
        variant: 'success',
        title:
          result.revokedSessions === 1
            ? 'Signed out of 1 session'
            : `Signed out of ${result.revokedSessions} sessions`,
      });
      close();
      await refresh();
    },
    onError: (error) =>
      toast({ variant: 'error', title: 'Could not sign out', description: errorMessage(error) }),
  });

  const open = (next: DialogState) => {
    statusChange.reset();
    email.reset();
    enroll.reset();
    revoke.reset();
    extend.reset();
    setDialog(next);
  };

  const suspended = student.status === 'SUSPENDED';
  const accessibleCourseIds = student.enrollments
    .filter((enrollment) => enrollment.status === 'ACTIVE')
    .map((enrollment) => enrollment.course.id);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold break-words text-ink">{student.name}</h1>
          <StudentStatusBadge status={student.status} />
          {!student.emailVerified && <Badge variant="warning">Email not verified</Badge>}
        </div>
        <p className="text-sm break-all text-muted">{student.email}</p>
      </div>

      {emailResult && (
        <Alert
          variant={emailResult.sent ? 'success' : 'warning'}
          title={
            emailResult.sent ? EMAIL_ACTIONS[emailResult.action].sent : 'The email was not sent'
          }
        >
          {emailResult.sent
            ? 'The email provider accepted the message.'
            : 'The link was created, but the email provider refused the message. Try again later.'}
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Profile</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <dl className="flex flex-col gap-2 text-sm">
              <Row label="Email">{student.email}</Row>
              <Row label="Phone">{student.phone ?? '—'}</Row>
              <Row label="Joined">{formatDateTime(student.createdAt)}</Row>
              <Row label="Last login">
                {student.lastLoginAt ? formatDateTime(student.lastLoginAt) : 'Never'}
              </Row>
              <Row label="Support tickets">
                <Link
                  to={`/admin/support?userId=${encodeURIComponent(student.id)}`}
                  className="font-semibold text-primary hover:underline"
                >
                  {student.supportTickets.total} ({student.supportTickets.open} open)
                </Link>
              </Row>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Account actions</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2">
              {suspended ? (
                <Button variant="secondary" onClick={() => open({ kind: 'reactivate' })}>
                  <UserCheck aria-hidden="true" className="size-4" />
                  Reactivate
                </Button>
              ) : (
                <Button variant="danger" onClick={() => open({ kind: 'suspend' })}>
                  <UserX aria-hidden="true" className="size-4" />
                  Suspend
                </Button>
              )}
              <Button
                variant="secondary"
                onClick={() => open({ kind: 'email', action: 'password-reset' })}
              >
                <KeyRound aria-hidden="true" className="size-4" />
                {EMAIL_ACTIONS['password-reset'].label}
              </Button>
              <Button
                variant="secondary"
                onClick={() => open({ kind: 'email', action: 'device-reset' })}
              >
                <MonitorSmartphone aria-hidden="true" className="size-4" />
                {EMAIL_ACTIONS['device-reset'].label}
              </Button>
              {!student.emailVerified && (
                <Button
                  variant="secondary"
                  onClick={() => open({ kind: 'email', action: 'resend-verification' })}
                >
                  <MailCheck aria-hidden="true" className="size-4" />
                  {EMAIL_ACTIONS['resend-verification'].label}
                </Button>
              )}
            </div>
            {suspended && (
              <p className="text-sm text-muted">
                Suspended students cannot sign in. Their enrollments and orders are kept.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      <section aria-labelledby="enrollments-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="enrollments-heading" className="text-lg font-semibold text-ink">
            Enrollments
          </h2>
          <Button variant="secondary" size="sm" onClick={() => open({ kind: 'enroll' })}>
            <Plus aria-hidden="true" className="size-4" />
            Enroll in a course
          </Button>
        </div>
        {student.enrollments.length === 0 ? (
          <p className="text-sm text-muted">Not enrolled in any course.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {student.enrollments.map((enrollment) => (
              <li
                key={enrollment.id}
                className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link
                    to={`/admin/courses/${encodeURIComponent(enrollment.course.id)}`}
                    className="font-semibold text-primary hover:underline"
                  >
                    {enrollment.course.title}
                  </Link>
                  <EnrollmentStatusBadge status={enrollment.status} />
                </div>
                <p className="text-sm text-muted">
                  {ENROLLMENT_SOURCE_LABELS[enrollment.source]} ·{' '}
                  {formatDateTime(enrollment.enrolledAt)} · {enrollmentPeriod(enrollment)}
                </p>
                <ProgressBar
                  value={enrollment.progressPercent}
                  label={`Progress in ${enrollment.course.title}`}
                />
                <p className="text-xs text-muted">
                  {enrollment.completedLessons} of {enrollment.totalLessons} lessons completed
                </p>
                <div className="flex flex-wrap gap-2">
                  {enrollment.status !== 'REVOKED' && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => open({ kind: 'extend', enrollment })}
                    >
                      Change end date
                    </Button>
                  )}
                  {enrollment.status !== 'REVOKED' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => open({ kind: 'revoke', enrollment })}
                      aria-label={`Remove access to ${enrollment.course.title}`}
                    >
                      Remove access
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="orders-heading" className="flex flex-col gap-3">
        <h2 id="orders-heading" className="text-lg font-semibold text-ink">
          Orders ({student.orders.total})
        </h2>
        {student.orders.recent.length === 0 ? (
          <p className="text-sm text-muted">No orders.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
            {student.orders.recent.map((order) => (
              <li key={order.id} className="flex flex-wrap items-center gap-2 p-4 text-sm">
                <span className="flex min-w-0 flex-1 flex-col">
                  <Link
                    to={`/admin/orders/${encodeURIComponent(order.id)}`}
                    className="font-semibold text-primary hover:underline"
                  >
                    {order.orderNumber}
                  </Link>
                  <span className="text-muted">
                    {order.courseTitles.join(', ')} · {formatDateTime(order.createdAt)}
                  </span>
                </span>
                <span className="tabular-nums">{formatPaise(order.totalPaise)}</span>
                <OrderStatusBadge status={order.status} />
              </li>
            ))}
          </ul>
        )}
        {student.orders.total > student.orders.recent.length && (
          <Link
            to={`/admin/orders?q=${encodeURIComponent(student.email)}`}
            className="text-sm font-semibold text-primary hover:underline"
          >
            See all {student.orders.total} orders
          </Link>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="sessions-heading" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="sessions-heading" className="text-lg font-semibold text-ink">
              Signed-in sessions
            </h2>
            {student.sessions.length > 0 && (
              <Button variant="secondary" size="sm" onClick={() => open({ kind: 'all-sessions' })}>
                <LogOut aria-hidden="true" className="size-4" />
                Sign out everywhere
              </Button>
            )}
          </div>
          {student.sessions.length === 0 ? (
            <p className="text-sm text-muted">No active sessions.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
              {student.sessions.map((session) => (
                <li key={session.id} className="flex flex-wrap items-center gap-2 p-4 text-sm">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="font-medium text-ink">{session.deviceLabel}</span>
                    <span className="text-muted">
                      Last used {formatDateTime(session.lastSeenAt)}
                      {session.ipApprox && ` · ${session.ipApprox}`}
                    </span>
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => open({ kind: 'session', session })}
                    aria-label={`Sign out ${session.deviceLabel}`}
                  >
                    Sign out
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="devices-heading" className="flex flex-col gap-3">
          <h2 id="devices-heading" className="text-lg font-semibold text-ink">
            Devices
          </h2>
          {student.devices.length === 0 ? (
            <p className="text-sm text-muted">No devices.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
              {student.devices.map((device) => (
                <li key={device.id} className="flex flex-col p-4 text-sm">
                  <span className="font-medium text-ink">{device.label}</span>
                  <span className="text-muted">
                    First seen {formatDateTime(device.firstSeenAt)} · last seen{' '}
                    {formatDateTime(device.lastSeenAt)} · {device.activeSessions} active
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {dialog?.kind === 'suspend' && (
        <ReasonDialog
          title={`Suspend ${student.name}?`}
          description="They are signed out everywhere and cannot sign in until you reactivate them."
          confirmLabel="Suspend student"
          reasonRequired
          destructive
          loading={statusChange.isPending}
          error={statusChange.error}
          onConfirm={(reason) => statusChange.mutate({ suspend: true, reason })}
          onClose={close}
        />
      )}
      {dialog?.kind === 'reactivate' && (
        <ReasonDialog
          title={`Reactivate ${student.name}?`}
          description="They can sign in again straight away."
          confirmLabel="Reactivate student"
          reasonRequired={false}
          loading={statusChange.isPending}
          error={statusChange.error}
          onConfirm={(reason) => statusChange.mutate({ suspend: false, reason })}
          onClose={close}
        />
      )}
      {dialog?.kind === 'email' && (
        <ConfirmDialog
          open
          title={EMAIL_ACTIONS[dialog.action].title}
          description={EMAIL_ACTIONS[dialog.action].description}
          confirmLabel="Send email"
          loading={email.isPending}
          onConfirm={() => email.mutate(dialog.action)}
          onClose={close}
        >
          {email.isError && <Alert variant="error">{errorMessage(email.error)}</Alert>}
        </ConfirmDialog>
      )}
      {dialog?.kind === 'enroll' && (
        <ManualEnrollDialog
          studentName={student.name}
          enrolledCourseIds={accessibleCourseIds}
          loading={enroll.isPending}
          error={enroll.error}
          onConfirm={(input) => enroll.mutate(input)}
          onClose={close}
        />
      )}
      {dialog?.kind === 'revoke' && (
        <ReasonDialog
          title={`Remove access to ${dialog.enrollment.course.title}?`}
          description="The student can no longer open the course, and their certificate for it (if any) is revoked. Their progress is kept."
          confirmLabel="Remove access"
          reasonRequired
          destructive
          loading={revoke.isPending}
          error={revoke.error}
          onConfirm={(reason) => revoke.mutate({ enrollmentId: dialog.enrollment.id, reason })}
          onClose={close}
        />
      )}
      {dialog?.kind === 'extend' && (
        <ExtendEnrollmentDialog
          enrollment={dialog.enrollment}
          loading={extend.isPending}
          error={extend.error}
          onConfirm={(input) => extend.mutate({ enrollmentId: dialog.enrollment.id, input })}
          onClose={close}
        />
      )}
      {dialog?.kind === 'session' && (
        <ConfirmDialog
          open
          title="Sign out this session?"
          description={`${dialog.session.deviceLabel} will be signed out at once.`}
          confirmLabel="Sign out"
          destructive
          loading={sessions.isPending}
          onConfirm={() => sessions.mutate(dialog.session.id)}
          onClose={close}
        />
      )}
      {dialog?.kind === 'all-sessions' && (
        <ConfirmDialog
          open
          title="Sign out everywhere?"
          description="Every session of this student ends at once. They can sign in again."
          confirmLabel="Sign out everywhere"
          destructive
          loading={sessions.isPending}
          onConfirm={() => sessions.mutate(undefined)}
          onClose={close}
        />
      )}
    </div>
  );
}

/** /admin/students/:userId — profile, enrollments, orders, sessions and account actions. */
export function AdminStudentDetailPage() {
  const { userId = '' } = useParams();
  const student = useQuery({
    queryKey: adminStudentKeys.detail(userId),
    queryFn: () => fetchAdminStudent(userId),
  });

  return (
    <div className="flex flex-col gap-4">
      <Link to="/admin/students" className="inline-flex items-center gap-1 text-sm text-muted">
        <ChevronLeft aria-hidden="true" className="size-4" />
        All students
      </Link>
      {student.isPending ? (
        <div role="status" className="flex flex-col gap-4">
          <span className="sr-only">Loading the student</span>
          <Skeleton className="h-8 w-1/2" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : student.isError ? (
        isApiError(student.error, 'NOT_FOUND') ? (
          <EmptyState title="Student not found" description="It may have been mistyped." />
        ) : (
          <ErrorState
            title="We couldn't load the student"
            message="Check your connection and try again."
            onRetry={() => void student.refetch()}
          />
        )
      ) : (
        <StudentView student={student.data} />
      )}
    </div>
  );
}
