import type { CourseAccessResponse, PublicCourseDetail } from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MailWarning, PlayCircle } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Skeleton } from '../../components/ui/Skeleton';
import { useToast } from '../../hooks/useToast';
import { isApiError } from '../../lib/api-client';
import { formatDateTime } from '../../lib/dates';
import { errorMessage } from '../../lib/form-errors';
import { effectivePricePaise, formatPrice } from '../../lib/money';
import { loginPathFor } from '../../lib/safe-next';
import { useAuth, useRecheckWhileUnverified } from '../auth/hooks';
import { ResendVerificationButton } from '../auth/ResendVerificationButton';
import { checkoutPath } from '../checkout/paths';
import { studentKeys } from '../student/query-keys';
import { enrollFree, fetchCourseAccess } from './api';
import { learnCoursePath } from './paths';
import { learnKeys } from './query-keys';

/** What the enroll call's refusals mean to the student. */
const ENROLL_ERRORS: Record<string, string> = {
  ALREADY_ENROLLED: 'You are already enrolled in this course.',
  REPURCHASE_NOT_ALLOWED: 'Your access to this course has ended and it cannot be taken again.',
  ENROLLMENT_REVOKED: 'Your access to this course was removed. Contact support for help.',
  EMAIL_NOT_VERIFIED: 'Verify your email address before enrolling.',
};

/** The paid-course button: opens checkout (the email check happens there, decision D7). */
function CheckoutButton({ courseSlug, pricePaise }: { courseSlug: string; pricePaise: number }) {
  return (
    <ButtonLink size="lg" className="w-full" to={checkoutPath(courseSlug)}>
      Buy now for {formatPrice(pricePaise)}
    </ButtonLink>
  );
}

function FreeEnrollButton({ courseId }: { courseId: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useToast();
  const enroll = useMutation({
    mutationFn: () => enrollFree(courseId),
    onSuccess: async () => {
      toast({ variant: 'success', title: "You're enrolled", description: 'Enjoy the course!' });
      await queryClient.invalidateQueries({ queryKey: studentKeys.all });
      queryClient.removeQueries({ queryKey: learnKeys.course(courseId) });
      await navigate(learnCoursePath(courseId));
    },
    onError: (error) => {
      if (isApiError(error, 'ALREADY_ENROLLED')) {
        toast({ variant: 'info', title: ENROLL_ERRORS.ALREADY_ENROLLED ?? '' });
      } else {
        const known = isApiError(error) ? ENROLL_ERRORS[error.code] : undefined;
        toast({
          variant: 'error',
          title: 'Could not enroll',
          description: known ?? errorMessage(error),
        });
      }
      // Whatever happened, show the access the server now reports.
      void queryClient.invalidateQueries({ queryKey: learnKeys.access(courseId) });
    },
  });
  return (
    <Button size="lg" className="w-full" loading={enroll.isPending} onClick={() => enroll.mutate()}>
      Enroll for free
    </Button>
  );
}

function AccessNote({ access }: { access: CourseAccessResponse }) {
  if (access.status === 'REVOKED') {
    return (
      <Alert variant="error" title="Access removed">
        {access.canRepurchase
          ? 'Your earlier access to this course was removed.'
          : ENROLL_ERRORS.ENROLLMENT_REVOKED}
      </Alert>
    );
  }
  if (access.status === 'EXPIRED') {
    const ended = access.expiresAt ? ` on ${formatDateTime(access.expiresAt)}` : '';
    return (
      <Alert variant="warning" title="Your access has ended">
        {access.canRepurchase
          ? `Your access ended${ended}. Your progress is kept if you enroll again.`
          : `Your access ended${ended}. This course can't be taken again.`}
      </Alert>
    );
  }
  return null;
}

/**
 * The call to action on a course page: "Continue learning" for enrolled students, "Enroll for
 * free" for free courses (verified email required, owner decision D7) and the buy button for
 * paid ones. The access check (GET /me/courses/:id/access) only runs for signed-in users.
 */
export function EnrollmentPanel({ course }: { course: PublicCourseDetail }) {
  const { user, isLoading } = useAuth();
  // The verification link opens in another tab: coming back here unlocks free enrollment.
  useRecheckWhileUnverified();
  const { pathname } = useLocation();
  const price = effectivePricePaise(course.pricePaise, course.salePricePaise);
  const free = price === 0;
  const access = useQuery({
    queryKey: learnKeys.access(course.id),
    queryFn: () => fetchCourseAccess(course.id),
    enabled: Boolean(user),
    staleTime: 0,
  });

  if (isLoading || (user && access.isPending)) {
    return (
      <div role="status">
        <span className="sr-only">Checking your enrollment</span>
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }

  if (!user) {
    return (
      <ButtonLink size="lg" className="w-full" to={loginPathFor(pathname)}>
        {free ? 'Enroll for free' : `Buy now for ${formatPrice(price)}`}
      </ButtonLink>
    );
  }

  // If the access check failed, still offer the action: the server checks again anyway.
  const state = access.data;
  if (state?.enrolled) {
    return (
      <div className="flex flex-col gap-2">
        <ButtonLink size="lg" className="w-full" to={learnCoursePath(course.id)}>
          <PlayCircle aria-hidden="true" className="size-5" />
          Continue learning
        </ButtonLink>
        <p className="text-sm text-muted">
          {state.expiresAt
            ? `You're enrolled · access until ${formatDateTime(state.expiresAt)}`
            : "You're enrolled · lifetime access"}
        </p>
      </div>
    );
  }

  const note = state ? <AccessNote access={state} /> : null;
  if (state && !state.canRepurchase) {
    return (
      note ?? <Alert variant="info">This course is not open for enrollment at the moment.</Alert>
    );
  }

  if (free && !user.emailVerified) {
    return (
      <div className="flex flex-col gap-3">
        {note}
        <Button size="lg" className="w-full" disabled>
          Enroll for free
        </Button>
        <div className="flex gap-2 text-sm text-ink">
          <MailWarning aria-hidden="true" className="size-5 shrink-0 text-warning" />
          <p>Verify your email address to enroll. We sent a link to {user.email}.</p>
        </div>
        <ResendVerificationButton />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {note}
      {free ? (
        <FreeEnrollButton courseId={course.id} />
      ) : (
        <CheckoutButton courseSlug={course.slug} pricePaise={price} />
      )}
    </div>
  );
}
