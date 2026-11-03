import type { PublicCourseCard } from '@avp/shared';
import { Link } from 'react-router';
import { Skeleton } from '../../components/ui/Skeleton';
import { formatTotalDuration, pluralize } from '../../lib/duration';
import { CourseThumbnail } from './CourseThumbnail';
import { PriceTag } from './PriceTag';

// Cards are a full column on phones, half on tablets and a third on desktops.
const CARD_IMAGE_SIZES = '(min-width: 1024px) 384px, (min-width: 640px) 50vw, 100vw';

export const COURSE_GRID_CLASSES = 'grid gap-6 sm:grid-cols-2 lg:grid-cols-3';

/** One course in a grid. The whole card is clickable through the title link's stretched area. */
export function CourseCard({ course }: { course: PublicCourseCard }) {
  const duration = formatTotalDuration(course.totalDurationSeconds);
  return (
    <article className="group relative flex flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-sm transition-shadow focus-within:ring-2 focus-within:ring-primary hover:shadow-md">
      <CourseThumbnail
        url={course.thumbnailUrl}
        srcSet={course.thumbnailSrcSet}
        sizes={CARD_IMAGE_SIZES}
      />
      <div className="flex flex-1 flex-col gap-2 p-4">
        {course.categories.length > 0 && (
          <p className="text-xs font-semibold tracking-wide text-primary uppercase">
            {course.categories.map((category) => category.name).join(' · ')}
          </p>
        )}
        <h3 className="text-lg font-semibold text-ink">
          <Link
            to={`/courses/${course.slug}`}
            className="after:absolute after:inset-0 group-hover:text-primary"
          >
            {course.title}
          </Link>
        </h3>
        {course.shortDescription && (
          <p className="line-clamp-3 text-sm text-muted">{course.shortDescription}</p>
        )}
        <p className="mt-auto pt-2 text-sm text-muted">
          {pluralize(course.lessonCount, 'lesson')}
          {duration && ` · ${duration}`}
        </p>
        <PriceTag pricePaise={course.pricePaise} salePricePaise={course.salePricePaise} />
      </div>
    </article>
  );
}

export function CourseCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      <Skeleton className="aspect-video w-full rounded-none" />
      <div className="flex flex-col gap-3 p-4">
        <Skeleton className="h-3 w-1/3" />
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    </div>
  );
}

/** Loading placeholder for a course grid, announced once for screen readers. */
export function CourseGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div role="status">
      <span className="sr-only">Loading courses</span>
      <div className={COURSE_GRID_CLASSES}>
        {Array.from({ length: count }, (_, index) => (
          <CourseCardSkeleton key={index} />
        ))}
      </div>
    </div>
  );
}
