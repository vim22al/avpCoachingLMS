import { Clock, Lock, SearchX } from 'lucide-react';
import { Navigate, useLocation } from 'react-router';
import { ButtonLink } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { isApiError } from '../../lib/api-client';
import { errorMessage } from '../../lib/form-errors';
import { loginPathFor } from '../../lib/safe-next';

const ACCESS_TITLES: Record<string, string> = {
  ENROLLMENT_REQUIRED: 'This lesson is for enrolled students',
  ENROLLMENT_EXPIRED: 'Your access to this course has ended',
  ENROLLMENT_REVOKED: 'Your access to this course was removed',
};

const ACCESS_DESCRIPTIONS: Record<string, string> = {
  ENROLLMENT_REQUIRED: 'Enroll in the course to watch every lesson.',
  ENROLLMENT_EXPIRED:
    'Your progress is kept. See the course page to find out whether you can enroll again.',
  ENROLLMENT_REVOKED: 'Contact support if you think this is a mistake.',
};

interface LearnErrorViewProps {
  error: unknown;
  /** The course page (or the catalogue when the course isn't known). */
  courseHref: string;
  onRetry?: () => void;
  /** Inside the lesson page (the video area) rather than a whole page. */
  compact?: boolean;
}

/**
 * The player's error states: 401 → log in and come back, 403 → why access is missing,
 * 409 VIDEO_NOT_READY → still processing, 404 → not found, anything else → retry.
 */
export function LearnErrorView({
  error,
  courseHref,
  onRetry,
  compact = false,
}: LearnErrorViewProps) {
  const { pathname, search } = useLocation();

  if (isApiError(error, 'UNAUTHENTICATED', 'SESSION_EXPIRED')) {
    return <Navigate to={loginPathFor(`${pathname}${search}`)} replace />;
  }

  if (isApiError(error, 'ENROLLMENT_REQUIRED', 'ENROLLMENT_EXPIRED', 'ENROLLMENT_REVOKED')) {
    return (
      <div className="flex flex-col gap-4">
        {!compact && <h1 className="sr-only">Lesson unavailable</h1>}
        <EmptyState
          icon={Lock}
          title={ACCESS_TITLES[error.code] ?? 'This lesson is not available'}
          description={ACCESS_DESCRIPTIONS[error.code]}
          action={<ButtonLink to={courseHref}>Go to the course page</ButtonLink>}
        />
      </div>
    );
  }

  if (isApiError(error, 'VIDEO_NOT_READY')) {
    return (
      <EmptyState
        icon={Clock}
        title="This video is still being prepared"
        description="It will be ready to watch soon. Please check back in a few minutes."
      />
    );
  }

  if (isApiError(error, 'NOT_FOUND')) {
    return (
      <div className="flex flex-col gap-4">
        {!compact && <h1 className="sr-only">Lesson not found</h1>}
        <EmptyState
          icon={SearchX}
          title="We couldn't find that lesson"
          description="It may have been moved or is no longer available."
          action={<ButtonLink to={courseHref}>Go to the course page</ButtonLink>}
        />
      </div>
    );
  }

  return (
    <ErrorState title="Something went wrong" message={errorMessage(error)} onRetry={onRetry} />
  );
}
