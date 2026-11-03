import type { PublicCourseDetail } from '@avp/shared';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, Check, Clock, PlayCircle, SearchX } from 'lucide-react';
import type { ReactNode } from 'react';
import { useParams } from 'react-router';
import { SafeHtml } from '../../components/SafeHtml';
import { ButtonLink } from '../../components/ui/Button';
import { Container } from '../../components/ui/Container';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Skeleton } from '../../components/ui/Skeleton';
import { accessDescription } from '../../features/courses/access';
import { fetchCourse } from '../../features/courses/api';
import { CourseThumbnail } from '../../features/courses/CourseThumbnail';
import { CurriculumAccordion } from '../../features/courses/CurriculumAccordion';
import { PriceTag } from '../../features/courses/PriceTag';
import { EnrollmentPanel } from '../../features/learning/EnrollmentPanel';
import { lessonPath } from '../../features/learning/paths';
import { courseKeys } from '../../features/courses/query-keys';
import { fetchTestimonials } from '../../features/site/api';
import { siteKeys } from '../../features/site/query-keys';
import { TestimonialList } from '../../features/site/TestimonialList';
import { useMetaDescription } from '../../hooks/useMetaDescription';
import { usePageTitle } from '../../hooks/usePageTitle';
import { isApiError } from '../../lib/api-client';
import { formatTotalDuration, pluralize } from '../../lib/duration';

function TextList({ items }: { items: string[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {items.map((item, index) => (
        <li key={index} className="flex gap-3 text-ink">
          <Check aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

function DetailSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <h2 id={id} className="text-2xl font-bold text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}

function CourseView({ course }: { course: PublicCourseDetail }) {
  usePageTitle(course.seoTitle ?? course.title);
  useMetaDescription(course.seoDescription ?? course.shortDescription);
  const duration = formatTotalDuration(course.totalDurationSeconds);
  const previews = course.sections.reduce(
    (count, section) => count + section.lessons.filter((lesson) => lesson.isPreview).length,
    0,
  );

  return (
    <>
      <section className="border-b border-border bg-surface">
        <Container className="grid gap-8 py-10 lg:grid-cols-[1fr_24rem] lg:py-14">
          <div className="flex flex-col gap-4">
            {course.categories.length > 0 && (
              <p className="text-sm font-semibold tracking-wide text-primary uppercase">
                {course.categories.map((category) => category.name).join(' · ')}
              </p>
            )}
            <h1 className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">
              {course.title}
            </h1>
            {course.subtitle && <p className="text-lg text-ink">{course.subtitle}</p>}
            {course.shortDescription && <p className="text-muted">{course.shortDescription}</p>}
            <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted">
              <li className="flex items-center gap-2">
                <PlayCircle aria-hidden="true" className="size-4" />
                {pluralize(course.lessonCount, 'lesson')}
              </li>
              {duration && (
                <li className="flex items-center gap-2">
                  <Clock aria-hidden="true" className="size-4" />
                  {duration} total
                </li>
              )}
              <li className="flex items-center gap-2">
                <CalendarClock aria-hidden="true" className="size-4" />
                {accessDescription(course)}
              </li>
            </ul>
          </div>

          <aside
            aria-label="Enrollment"
            className="self-start overflow-hidden rounded-xl border border-border bg-surface shadow-sm"
          >
            <CourseThumbnail
              url={course.thumbnailUrl}
              srcSet={course.thumbnailSrcSet}
              sizes="(min-width: 1024px) 384px, 100vw"
              eager
            />
            <div className="flex flex-col gap-4 p-4 sm:p-6">
              <PriceTag
                pricePaise={course.pricePaise}
                salePricePaise={course.salePricePaise}
                size="lg"
              />
              <EnrollmentPanel course={course} />
              {previews > 0 && (
                <p className="text-sm text-muted">
                  {pluralize(previews, 'free preview lesson')} — look for the Preview badge in the
                  curriculum.
                </p>
              )}
            </div>
          </aside>
        </Container>
      </section>

      <Container className="grid gap-12 py-10 lg:grid-cols-[1fr_24rem]">
        <div className="flex min-w-0 flex-col gap-12">
          {course.learningOutcomes.length > 0 && (
            <DetailSection id="outcomes-heading" title="What you'll learn">
              <div className="rounded-xl border border-border bg-surface p-4 sm:p-6">
                <TextList items={course.learningOutcomes} />
              </div>
            </DetailSection>
          )}

          <DetailSection id="curriculum-heading" title="Curriculum">
            <p className="text-sm text-muted">
              {pluralize(course.sections.length, 'section')} ·{' '}
              {pluralize(course.lessonCount, 'lesson')}
              {duration && ` · ${duration}`}
            </p>
            {course.sections.length > 0 ? (
              <CurriculumAccordion
                sections={course.sections}
                lessonHref={(lesson) =>
                  lesson.isPreview ? lessonPath(course.id, lesson.id, course.slug) : null
                }
              />
            ) : (
              <p className="text-muted">The curriculum will be published soon.</p>
            )}
          </DetailSection>

          {course.descriptionHtml && (
            <DetailSection id="description-heading" title="About this course">
              <SafeHtml html={course.descriptionHtml} />
            </DetailSection>
          )}

          {course.targetAudience.length > 0 && (
            <DetailSection id="audience-heading" title="Who this course is for">
              <TextList items={course.targetAudience} />
            </DetailSection>
          )}

          {course.requirements.length > 0 && (
            <DetailSection id="requirements-heading" title="Requirements">
              <ul className="list-disc pl-6 text-ink marker:text-muted">
                {course.requirements.map((item, index) => (
                  <li key={index} className="my-1">
                    {item}
                  </li>
                ))}
              </ul>
            </DetailSection>
          )}

          {course.faqs.length > 0 && (
            <DetailSection id="faqs-heading" title="Frequently asked questions">
              <div className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
                {course.faqs.map((faq, index) => (
                  <details key={index} className="group px-4 py-3">
                    <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-ink">
                      {faq.question}
                    </summary>
                    <p className="pb-2 whitespace-pre-line text-muted">{faq.answer}</p>
                  </details>
                ))}
              </div>
            </DetailSection>
          )}

          <CourseTestimonials courseId={course.id} />
        </div>
      </Container>
    </>
  );
}

/** Published quotes linked to this course; the section is left out when there are none. */
function CourseTestimonials({ courseId }: { courseId: string }) {
  const testimonials = useQuery({
    queryKey: siteKeys.testimonials(courseId),
    queryFn: () => fetchTestimonials(courseId),
    staleTime: 5 * 60_000,
  });
  if (!testimonials.data || testimonials.data.length === 0) return null;
  return (
    <DetailSection id="testimonials-heading" title="What students say">
      <TestimonialList testimonials={testimonials.data} showCourse={false} />
    </DetailSection>
  );
}

function CourseDetailSkeleton() {
  return (
    <Container className="py-10">
      <div role="status" className="grid gap-8 lg:grid-cols-[1fr_24rem]">
        <span className="sr-only">Loading course</span>
        <div className="flex flex-col gap-4">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-10 w-3/4" />
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-2/3" />
        </div>
        <Skeleton className="aspect-video w-full" />
      </div>
    </Container>
  );
}

function CourseNotFound() {
  usePageTitle('Course not found');
  return (
    <Container className="py-16">
      <h1 className="sr-only">Course not found</h1>
      <EmptyState
        icon={SearchX}
        title="We couldn't find that course"
        description="It may have been renamed or is no longer available."
        action={<ButtonLink to="/courses">Browse all courses</ButtonLink>}
      />
    </Container>
  );
}

export function CourseDetailPage() {
  const { slug = '' } = useParams();
  const course = useQuery({
    queryKey: courseKeys.detail(slug),
    queryFn: () => fetchCourse(slug),
  });

  if (course.isPending) return <CourseDetailSkeleton />;
  if (course.isError) {
    if (isApiError(course.error, 'NOT_FOUND')) return <CourseNotFound />;
    return (
      <Container className="py-16">
        <h1 className="sr-only">Course</h1>
        <ErrorState
          title="We couldn't load this course"
          message="Check your connection and try again."
          onRetry={() => void course.refetch()}
        />
      </Container>
    );
  }
  return <CourseView course={course.data} />;
}
