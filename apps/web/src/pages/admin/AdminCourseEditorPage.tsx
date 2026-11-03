import type { AdminCourseDetail } from '@avp/shared';
import { ArrowLeft, ExternalLink, SearchX } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, NavLink, useParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { ButtonLink } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Skeleton } from '../../components/ui/Skeleton';
import { CourseDetailsForm } from '../../features/admin-courses/CourseDetailsForm';
import { CurriculumBuilder } from '../../features/admin-courses/CurriculumBuilder';
import { useAdminCourse } from '../../features/admin-courses/hooks';
import { IssueList, StatusBadge, VISIBILITY_LABELS } from '../../features/admin-courses/labels';
import { StatusActions } from '../../features/admin-courses/StatusActions';
import { ThumbnailUploader } from '../../features/admin-courses/ThumbnailUploader';
import { usePageTitle } from '../../hooks/usePageTitle';
import { isApiError } from '../../lib/api-client';
import { cn } from '../../lib/cn';
import { pluralize } from '../../lib/duration';

type EditorTab = 'details' | 'curriculum';

function BackLink() {
  return (
    <Link
      to="/admin/courses"
      className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary hover:underline"
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      All courses
    </Link>
  );
}

function EditorTabs({ course }: { course: AdminCourseDetail }) {
  const tabClasses = ({ isActive }: { isActive: boolean }) =>
    cn(
      '-mb-px inline-flex min-h-11 items-center border-b-2 px-4 text-sm font-semibold',
      isActive
        ? 'border-primary text-primary'
        : 'border-transparent text-muted hover:border-border hover:text-ink',
    );
  return (
    <nav aria-label="Course editor" className="border-b border-border">
      <ul className="flex gap-2">
        <li>
          <NavLink to={`/admin/courses/${course.id}`} end className={tabClasses}>
            Details
          </NavLink>
        </li>
        <li>
          <NavLink to={`/admin/courses/${course.id}/curriculum`} className={tabClasses}>
            Curriculum
            <span className="ml-2 text-xs font-normal text-muted">
              {pluralize(course.sections.length, 'section')}
            </span>
          </NavLink>
        </li>
      </ul>
    </nav>
  );
}

/** What still stops the course going live (computed by the server on every read). */
function PublishChecklist({ course }: { course: AdminCourseDetail }) {
  if (course.status === 'PUBLISHED') return null;
  if (course.publishIssues.length === 0) {
    return <Alert variant="success">This course meets every rule and is ready to publish.</Alert>;
  }
  return (
    <Alert variant="warning" title="Before this course can be published">
      <IssueList issues={course.publishIssues} />
    </Alert>
  );
}

function EditorHeader({ course }: { course: AdminCourseDetail }) {
  return (
    <div className="flex flex-col gap-4">
      <BackLink />
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="text-2xl font-bold break-words text-ink">{course.title}</h1>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
            <StatusBadge status={course.status} />
            <span>{VISIBILITY_LABELS[course.visibility]}</span>
            {course.status === 'PUBLISHED' && (
              <Link
                to={`/courses/${course.slug}`}
                className="inline-flex min-h-11 items-center gap-1 font-semibold text-primary hover:underline"
              >
                View on site
                <ExternalLink aria-hidden="true" className="size-4" />
              </Link>
            )}
          </p>
        </div>
        <StatusActions course={course} />
      </div>
      <PublishChecklist course={course} />
      <EditorTabs course={course} />
    </div>
  );
}

function EditorSkeleton() {
  return (
    <div role="status" className="flex flex-col gap-4">
      <span className="sr-only">Loading course</span>
      <Skeleton className="h-5 w-32" />
      <Skeleton className="h-8 w-2/3" />
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

function CourseEditor({ tab }: { tab: EditorTab }) {
  const { courseId = '' } = useParams();
  const course = useAdminCourse(courseId);
  usePageTitle(
    course.data ? `${tab === 'details' ? 'Edit' : 'Curriculum'}: ${course.data.title}` : 'Course',
  );

  if (course.isPending) return <EditorSkeleton />;
  if (course.isError) {
    if (isApiError(course.error, 'NOT_FOUND')) {
      return (
        <>
          <h1 className="sr-only">Course not found</h1>
          <EmptyState
            icon={SearchX}
            title="We couldn't find that course"
            description="It may have been deleted."
            action={<ButtonLink to="/admin/courses">Back to courses</ButtonLink>}
          />
        </>
      );
    }
    return (
      <>
        <h1 className="sr-only">Course</h1>
        <ErrorState
          title="We couldn't load this course"
          message="Check your connection and try again."
          onRetry={() => void course.refetch()}
        />
      </>
    );
  }

  let content: ReactNode;
  if (tab === 'details') {
    content = (
      <div className="flex flex-col gap-6">
        <ThumbnailUploader course={course.data} />
        {/* Keyed so switching course starts from that course's saved values. */}
        <CourseDetailsForm key={course.data.id} course={course.data} />
      </div>
    );
  } else {
    content = <CurriculumBuilder course={course.data} />;
  }

  return (
    <div className="flex flex-col gap-6">
      <EditorHeader course={course.data} />
      {content}
    </div>
  );
}

export function AdminCourseDetailsPage() {
  return <CourseEditor tab="details" />;
}

export function AdminCourseCurriculumPage() {
  return <CourseEditor tab="curriculum" />;
}
