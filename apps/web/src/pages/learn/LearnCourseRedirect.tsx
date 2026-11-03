import { useQuery } from '@tanstack/react-query';
import { BookOpen } from 'lucide-react';
import { Navigate, useParams } from 'react-router';
import { ButtonLink } from '../../components/ui/Button';
import { Container } from '../../components/ui/Container';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageLoader } from '../../components/ui/Spinner';
import { RequireAuth } from '../../features/auth/guards';
import { fetchLearnCourse } from '../../features/learning/api';
import { LearnErrorView } from '../../features/learning/LearnErrorView';
import { coursePagePath, lessonPath } from '../../features/learning/paths';
import { learnKeys } from '../../features/learning/query-keys';
import { usePageTitle } from '../../hooks/usePageTitle';

function Redirect() {
  const { courseId = '' } = useParams();
  usePageTitle('Course');
  const course = useQuery({
    queryKey: learnKeys.course(courseId),
    queryFn: () => fetchLearnCourse(courseId),
    staleTime: 0,
  });

  if (course.isPending) return <PageLoader />;
  if (course.isError) {
    return (
      <Container className="py-10">
        <LearnErrorView
          error={course.error}
          courseHref="/dashboard/courses"
          onRetry={() => void course.refetch()}
        />
      </Container>
    );
  }
  const target =
    course.data.resumeLessonId ?? course.data.sections.flatMap((section) => section.lessons)[0]?.id;
  if (!target) {
    return (
      <Container className="py-16">
        <h1 className="sr-only">{course.data.course.title}</h1>
        <EmptyState
          icon={BookOpen}
          title="No lessons yet"
          description="The lessons of this course will be published soon."
          action={
            <ButtonLink to={coursePagePath(course.data.course.slug)}>
              Go to the course page
            </ButtonLink>
          }
        />
      </Container>
    );
  }
  return <Navigate to={lessonPath(courseId, target)} replace />;
}

/** /learn/:courseId — opens the lesson to continue with (or the first one). */
export function LearnCourseRedirect() {
  return (
    <RequireAuth>
      <Redirect />
    </RequireAuth>
  );
}
