import type { MyCourse } from '@avp/shared';
import { useQuery } from '@tanstack/react-query';
import { BookOpen } from 'lucide-react';
import { ButtonLink } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Skeleton } from '../../components/ui/Skeleton';
import { CourseThumbnail } from '../../features/courses/CourseThumbnail';
import { coursePagePath, learnCoursePath, lessonPath } from '../../features/learning/paths';
import { ProgressBar } from '../../features/learning/ProgressBar';
import { fetchMyCourses } from '../../features/student/api';
import { EnrollmentStatusBadge } from '../../features/student/labels';
import { studentKeys } from '../../features/student/query-keys';
import { usePageTitle } from '../../hooks/usePageTitle';
import { formatDateTime } from '../../lib/dates';

function accessLine(item: MyCourse): string {
  const { status, expiresAt } = item.enrollment;
  if (status === 'REVOKED') return 'Your access to this course was removed.';
  if (status === 'EXPIRED') {
    return expiresAt ? `Access ended on ${formatDateTime(expiresAt)}` : 'Access has ended';
  }
  if (!item.canAccess) return 'This course is not available at the moment.';
  return expiresAt ? `Access until ${formatDateTime(expiresAt)}` : 'Lifetime access';
}

function CourseAction({ item }: { item: MyCourse }) {
  const { course } = item;
  if (item.canAccess) {
    const started = item.lastLesson !== null;
    return (
      <ButtonLink
        to={
          item.lastLesson
            ? lessonPath(course.id, item.lastLesson.id, course.slug)
            : learnCoursePath(course.id)
        }
        aria-label={`${started ? 'Continue' : 'Start'} ${course.title}`}
      >
        {started ? 'Continue' : 'Start course'}
      </ButtonLink>
    );
  }
  if (item.canRepurchase) {
    return (
      <ButtonLink
        variant="secondary"
        to={coursePagePath(course.slug)}
        aria-label={`Enroll again in ${course.title}`}
      >
        Enroll again
      </ButtonLink>
    );
  }
  return null;
}

function CourseRow({ item }: { item: MyCourse }) {
  const { course, enrollment } = item;
  return (
    <li className="flex flex-col overflow-hidden rounded-xl border border-border bg-surface sm:flex-row">
      <CourseThumbnail
        url={course.thumbnailUrl}
        srcSet={course.thumbnailSrcSet}
        sizes="(min-width: 640px) 240px, 100vw"
        className="sm:w-60 sm:shrink-0"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 className="text-lg font-semibold text-ink">{course.title}</h2>
          {enrollment.status !== 'ACTIVE' && <EnrollmentStatusBadge status={enrollment.status} />}
        </div>
        <div className="flex flex-col gap-1">
          <ProgressBar value={item.progressPercent} label={`${course.title} progress`} />
          <p className="text-sm text-muted">
            {item.progressPercent}% complete · {item.completedLessons} of {item.totalLessons}{' '}
            lessons
          </p>
        </div>
        <p className="text-sm text-muted">{accessLine(item)}</p>
        {item.lastLesson && item.canAccess && (
          <p className="text-sm text-muted">Last watched: {item.lastLesson.title}</p>
        )}
        <div className="mt-auto flex flex-wrap gap-3">
          <CourseAction item={item} />
        </div>
      </div>
    </li>
  );
}

/** /dashboard/courses — every course the student has enrolled in (GET /me/courses). */
export function MyCoursesPage() {
  usePageTitle('My courses');
  const courses = useQuery({ queryKey: studentKeys.courses, queryFn: fetchMyCourses });

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold text-ink">My courses</h1>
      {courses.isPending ? (
        <div role="status" className="flex flex-col gap-4">
          <span className="sr-only">Loading your courses</span>
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : courses.isError ? (
        <ErrorState
          title="We couldn't load your courses"
          message="Check your connection and try again."
          onRetry={() => void courses.refetch()}
        />
      ) : courses.data.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title="You haven't enrolled in a course yet"
          description="Courses you enroll in or buy will appear here."
          action={<ButtonLink to="/courses">Browse courses</ButtonLink>}
        />
      ) : (
        <ul className="flex flex-col gap-4">
          {courses.data.map((item) => (
            <CourseRow key={item.enrollment.id} item={item} />
          ))}
        </ul>
      )}
    </div>
  );
}
