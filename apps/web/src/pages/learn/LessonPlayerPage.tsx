import type { LearnCourse, LearnLesson, LearnResource } from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, CircleCheck, Download, FileText, Image } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router';
import { SafeHtml } from '../../components/SafeHtml';
import { Alert } from '../../components/ui/Alert';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Container } from '../../components/ui/Container';
import { Skeleton } from '../../components/ui/Skeleton';
import { useAuth } from '../../features/auth/hooks';
import {
  completeLesson,
  fetchLearnCourse,
  fetchLearnLesson,
  resourceDownloadUrl,
} from '../../features/learning/api';
import { CurriculumSidebar } from '../../features/learning/CurriculumSidebar';
import { LearnErrorView } from '../../features/learning/LearnErrorView';
import { LessonQuiz } from '../../features/learning/LessonQuiz';
import { LessonVideo } from '../../features/learning/LessonVideo';
import { coursePagePath, lessonPath } from '../../features/learning/paths';
import { applyLessonProgress } from '../../features/learning/progress-cache';
import { learnKeys } from '../../features/learning/query-keys';
import { useFeatures } from '../../features/site/hooks';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { formatBytes } from '../../lib/duration';
import { errorMessage } from '../../lib/form-errors';

function ResourceList({ resources }: { resources: LearnResource[] }) {
  return (
    <section aria-labelledby="resources-heading" className="flex flex-col gap-3">
      <h2 id="resources-heading" className="text-lg font-semibold text-ink">
        Resources
      </h2>
      <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
        {resources.map((resource) => {
          const Icon = resource.kind === 'IMAGE' ? Image : FileText;
          return (
            <li key={resource.id} className="flex items-center gap-3 px-4 py-3">
              <Icon aria-hidden="true" className="size-5 shrink-0 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium break-words text-ink">{resource.title}</span>
                <span className="block text-xs text-muted">
                  {resource.filename} · {formatBytes(resource.sizeBytes)}
                </span>
              </span>
              <a
                href={resourceDownloadUrl(resource.id)}
                download={resource.filename}
                aria-label={`Download ${resource.title}`}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-primary hover:bg-primary-light"
              >
                <Download aria-hidden="true" className="size-4" />
                Download
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function findProgress(course: LearnCourse | undefined, lessonId: string) {
  for (const section of course?.sections ?? []) {
    const lesson = section.lessons.find((item) => item.id === lessonId);
    if (lesson) return lesson.progress;
  }
  return undefined;
}

function MarkCompleteButton({
  lesson,
  completed,
  onCompleted,
}: {
  lesson: LearnLesson;
  completed: boolean;
  onCompleted: (courseProgressPercent: number) => void;
}) {
  const { toast } = useToast();
  const complete = useMutation({
    mutationFn: () => completeLesson(lesson.id),
    onSuccess: (result) => {
      onCompleted(result.courseProgressPercent);
      toast({ variant: 'success', title: 'Lesson completed' });
    },
    onError: (error) =>
      toast({ variant: 'error', title: 'Could not save', description: errorMessage(error) }),
  });

  if (completed) {
    return (
      <p className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-success">
        <CircleCheck aria-hidden="true" className="size-5" />
        Completed
      </p>
    );
  }
  return (
    <Button loading={complete.isPending} onClick={() => complete.mutate()}>
      <CircleCheck aria-hidden="true" className="size-4" />
      Mark complete
    </Button>
  );
}

function LessonNav({
  courseId,
  lesson,
  slug,
}: {
  courseId: string;
  lesson: LearnLesson;
  slug?: string;
}) {
  return (
    <nav aria-label="Lesson navigation" className="flex flex-wrap justify-between gap-3">
      {lesson.prevLessonId ? (
        <ButtonLink variant="secondary" to={lessonPath(courseId, lesson.prevLessonId, slug)}>
          <ChevronLeft aria-hidden="true" className="size-4" />
          Previous lesson
        </ButtonLink>
      ) : (
        <span />
      )}
      {lesson.nextLessonId && (
        <ButtonLink to={lessonPath(courseId, lesson.nextLessonId, slug)}>
          Next lesson
          <ChevronRight aria-hidden="true" className="size-4" />
        </ButtonLink>
      )}
    </nav>
  );
}

function PlayerSkeleton() {
  return (
    <div role="status" className="flex flex-col gap-4">
      <span className="sr-only">Loading the lesson</span>
      <Skeleton className="aspect-video w-full" />
      <Skeleton className="h-8 w-2/3" />
      <Skeleton className="h-4 w-full" />
    </div>
  );
}

/**
 * /learn/:courseId/lessons/:lessonId — the lesson player. Preview lessons open for anyone;
 * other lessons need an enrollment (the API decides: 401 / 403 / 404 are shown here).
 * Enrolled students also get the curriculum sidebar and progress tracking.
 */
export function LessonPlayerPage() {
  const { courseId = '', lessonId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user, isLoading: authLoading } = useAuth();
  const { quizzes } = useFeatures();

  const lesson = useQuery({
    queryKey: learnKeys.lesson(lessonId),
    queryFn: () => fetchLearnLesson(lessonId),
    staleTime: 0,
  });
  // The curriculum is for enrolled students (403 otherwise): visitors watching a preview
  // simply don't get the sidebar.
  const course = useQuery({
    queryKey: learnKeys.course(courseId),
    queryFn: () => fetchLearnCourse(courseId),
    enabled: Boolean(user),
  });
  usePageTitle(lesson.data?.title ?? 'Lesson');

  const courseData = course.data;
  // The lesson brings its course's slug; `?course=` is the fallback for older APIs and links.
  const slug =
    courseData?.course.slug ?? lesson.data?.courseSlug ?? searchParams.get('course') ?? undefined;
  const courseHref = coursePagePath(slug);
  const tracking = Boolean(courseData && !courseData.preview && courseData.enrollment);

  if (lesson.isPending || authLoading) {
    return (
      <Container className="py-6">
        <PlayerSkeleton />
      </Container>
    );
  }
  if (lesson.isError) {
    return (
      <Container className="py-10">
        <LearnErrorView
          error={lesson.error}
          courseHref={courseHref}
          onRetry={() => void lesson.refetch()}
        />
      </Container>
    );
  }

  const data = lesson.data;
  // A lesson from another course in the URL is shown, but links go to its own course.
  const ownCourseId = data.courseId;
  const progress = findProgress(courseData, data.id) ?? data.progress;
  const onCompleted = (courseProgressPercent: number) =>
    applyLessonProgress(queryClient, ownCourseId, data.id, {
      completed: true,
      courseProgressPercent,
    });
  const showSidebar = courseData !== undefined && courseData.course.id === ownCourseId;
  // Only needed when the API did not send `courseSlug` (older servers): carry it along.
  const slugParam = data.courseSlug ? undefined : (searchParams.get('course') ?? undefined);
  const notEnrolled = !user || course.isError;

  return (
    <Container className="py-6">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <div className="flex flex-col gap-1">
            <p className="text-sm text-muted">
              <Link to={courseHref} className="font-semibold text-primary hover:underline">
                {courseData?.course.title ?? 'Course page'}
              </Link>
              <span aria-hidden="true"> · </span>
              {data.sectionTitle}
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">{data.title}</h1>
          </div>

          {courseData?.preview && (
            <Alert variant="info">Admin preview: nothing you do here is recorded.</Alert>
          )}
          {notEnrolled && data.isPreview && (
            <Alert variant="info" title="Free preview">
              {user
                ? 'Enroll in this course to unlock every lesson and track your progress.'
                : 'Log in and enroll to unlock every lesson and track your progress.'}{' '}
              <Link to={courseHref} className="font-semibold text-primary underline">
                See the course
              </Link>
            </Alert>
          )}

          {data.type === 'VIDEO' && (
            <LessonVideo
              key={data.id}
              lesson={data}
              courseHref={courseHref}
              reportProgress={tracking}
              onProgress={(result) =>
                applyLessonProgress(queryClient, ownCourseId, data.id, {
                  completed: result.completed,
                  courseProgressPercent: result.courseProgressPercent,
                })
              }
            />
          )}

          {data.type === 'TEXT' && tracking && (
            <div>
              <MarkCompleteButton
                key={data.id}
                lesson={data}
                completed={progress?.completed === true}
                onCompleted={onCompleted}
              />
            </div>
          )}

          {data.descriptionHtml && <SafeHtml html={data.descriptionHtml} />}

          {data.resources.length > 0 && <ResourceList resources={data.resources} />}

          {quizzes && data.hasQuiz && (
            <LessonQuiz
              key={data.id}
              lessonId={data.id}
              canTake={tracking}
              onCompleted={onCompleted}
            />
          )}

          <LessonNav courseId={ownCourseId} lesson={data} slug={slugParam} />
        </div>

        {showSidebar && (
          <aside className="lg:sticky lg:top-20 lg:self-start">
            <CurriculumSidebar course={courseData} />
          </aside>
        )}
      </div>
    </Container>
  );
}
