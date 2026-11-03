import type { PublicCourseCard, PublicSite } from '@avp/shared';
import { MAX_PAGE_SIZE, SITE_DEFAULTS } from '@avp/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CircleCheck } from 'lucide-react';
import { ButtonLink, buttonClasses } from '../components/ui/Button';
import { Container } from '../components/ui/Container';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { fetchCourses, type CourseListParams } from '../features/courses/api';
import {
  COURSE_GRID_CLASSES,
  CourseCard,
  CourseGridSkeleton,
} from '../features/courses/CourseCard';
import { courseKeys } from '../features/courses/query-keys';
import { fetchTestimonials } from '../features/site/api';
import { useBrand, useSite } from '../features/site/hooks';
import { siteKeys } from '../features/site/query-keys';
import { SiteLink } from '../features/site/SiteLink';
import { TestimonialList } from '../features/site/TestimonialList';
import { useMetaDescription } from '../hooks/useMetaDescription';
import { usePageTitle } from '../hooks/usePageTitle';

// Everything on this page is admin-editable site content (GET /site, PRD §4.1). Until it loads —
// or if it can't — the hero shows the install defaults and the newest courses stand in for the
// featured ones; empty lists (benefits, steps, FAQs, testimonials) leave their section out.

const NEWEST_COURSES: CourseListParams = { sort: 'newest', pageSize: 6 };
/** Featured ids are matched against the public catalogue (one page of the largest size). */
const CATALOGUE: CourseListParams = { sort: 'newest', pageSize: MAX_PAGE_SIZE };
const MAX_HOME_TESTIMONIALS = 6;

const DEFAULT_HERO: PublicSite['hero'] = {
  ...SITE_DEFAULTS.hero,
  imageUrl: null,
  imageSrcSet: null,
};

function CourseGrid({ courses }: { courses: PublicCourseCard[] }) {
  return (
    <div className={COURSE_GRID_CLASSES}>
      {courses.map((course) => (
        <CourseCard key={course.id} course={course} />
      ))}
    </div>
  );
}

/** The admin's featured courses in their order, or the newest ones when none are chosen. */
function HomeCourses({ featuredIds }: { featuredIds: string[] }) {
  const featured = featuredIds.length > 0;
  const params = featured ? CATALOGUE : NEWEST_COURSES;
  const courses = useQuery({
    queryKey: courseKeys.list(params),
    queryFn: () => fetchCourses(params),
  });

  if (courses.isPending) return <CourseGridSkeleton count={3} />;
  if (courses.isError) {
    return (
      <ErrorState
        title="We couldn't load the courses"
        message="Check your connection and try again."
        onRetry={() => void courses.refetch()}
      />
    );
  }
  const byId = new Map(courses.data.data.map((course) => [course.id, course]));
  const shown = featured
    ? featuredIds.flatMap((id) => byId.get(id) ?? [])
    : courses.data.data.slice(0, NEWEST_COURSES.pageSize);
  if (shown.length === 0) {
    return (
      <EmptyState
        title="No courses published yet"
        description="Published courses will appear here."
      />
    );
  }
  return <CourseGrid courses={shown} />;
}

function Hero({ hero }: { hero: PublicSite['hero'] }) {
  return (
    <section className="border-b border-border bg-surface">
      <Container className="grid items-center gap-10 py-16 sm:py-24 lg:grid-cols-2">
        <div className="max-w-2xl">
          <h1 className="text-4xl font-bold tracking-tight text-ink sm:text-5xl">{hero.title}</h1>
          {hero.description && (
            <p className="mt-4 text-lg whitespace-pre-line text-muted">{hero.description}</p>
          )}
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            {hero.ctaLabel && hero.ctaHref && (
              <SiteLink href={hero.ctaHref} className={buttonClasses('primary', 'lg')}>
                {hero.ctaLabel} <ArrowRight aria-hidden="true" className="size-5" />
              </SiteLink>
            )}
            <ButtonLink to="/register" variant="secondary" size="lg">
              Create a free account
            </ButtonLink>
          </div>
        </div>
        {hero.imageUrl && (
          <img
            src={hero.imageUrl}
            srcSet={hero.imageSrcSet ?? undefined}
            sizes="(min-width: 1024px) 50vw, 100vw"
            alt={hero.imageAlt}
            width={1280}
            height={720}
            fetchPriority="high"
            className="aspect-video w-full rounded-xl object-cover shadow-sm"
          />
        )}
      </Container>
    </section>
  );
}

function HomeTestimonials() {
  const testimonials = useQuery({
    queryKey: siteKeys.testimonials(),
    queryFn: () => fetchTestimonials(),
    staleTime: 5 * 60_000,
  });
  const shown = testimonials.data?.slice(0, MAX_HOME_TESTIMONIALS) ?? [];
  if (shown.length === 0) return null;
  return (
    <section aria-labelledby="testimonials-heading" className="py-16">
      <Container>
        <h2 id="testimonials-heading" className="text-2xl font-bold text-ink">
          What students say
        </h2>
        <div className="mt-8">
          <TestimonialList testimonials={shown} />
        </div>
      </Container>
    </section>
  );
}

export function HomePage() {
  usePageTitle();
  const site = useSite();
  const brand = useBrand();
  useMetaDescription(site?.seo.defaultDescription || site?.hero.description);
  const featuredIds = site?.featuredCourseIds ?? [];

  return (
    <>
      <Hero hero={site?.hero ?? DEFAULT_HERO} />

      <Container className="py-16">
        <section aria-labelledby="courses-heading">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <h2 id="courses-heading" className="text-2xl font-bold text-ink">
              {featuredIds.length > 0 ? 'Featured courses' : 'Latest courses'}
            </h2>
            <ButtonLink to="/courses" variant="ghost">
              View all courses <ArrowRight aria-hidden="true" className="size-4" />
            </ButtonLink>
          </div>
          <div className="mt-6">
            <HomeCourses featuredIds={featuredIds} />
          </div>
        </section>
      </Container>

      {site && site.benefits.length > 0 && (
        <section aria-labelledby="benefits-heading" className="bg-surface py-16">
          <Container>
            <h2 id="benefits-heading" className="text-2xl font-bold text-ink">
              Why learn with {brand.name}
            </h2>
            <ul className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {site.benefits.map((benefit, index) => (
                <li key={index} className="flex flex-col gap-2">
                  <span className="flex size-11 items-center justify-center rounded-lg bg-primary-light text-primary">
                    <CircleCheck aria-hidden="true" className="size-5" />
                  </span>
                  <h3 className="font-semibold text-ink">{benefit.title}</h3>
                  {benefit.description && (
                    <p className="text-sm whitespace-pre-line text-muted">{benefit.description}</p>
                  )}
                </li>
              ))}
            </ul>
          </Container>
        </section>
      )}

      {site && site.howItWorks.length > 0 && (
        <section aria-labelledby="how-heading" className="py-16">
          <Container>
            <h2 id="how-heading" className="text-2xl font-bold text-ink">
              How it works
            </h2>
            <ol className="mt-8 grid gap-6 md:grid-cols-3">
              {site.howItWorks.map((step, index) => (
                <li key={index} className="rounded-xl border border-border bg-surface p-6">
                  <span
                    aria-hidden="true"
                    className="flex size-11 items-center justify-center rounded-lg bg-primary-light font-bold text-primary"
                  >
                    {index + 1}
                  </span>
                  <h3 className="mt-4 font-semibold text-ink">
                    <span className="sr-only">Step {index + 1}: </span>
                    {step.title}
                  </h3>
                  {step.description && (
                    <p className="mt-1 text-sm whitespace-pre-line text-muted">
                      {step.description}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </Container>
        </section>
      )}

      <HomeTestimonials />

      {site && site.faqs.length > 0 && (
        <section aria-labelledby="faq-heading" className="bg-surface py-16">
          <Container>
            <h2 id="faq-heading" className="text-2xl font-bold text-ink">
              Frequently asked questions
            </h2>
            <div className="mt-6 flex max-w-3xl flex-col divide-y divide-border rounded-xl border border-border">
              {site.faqs.map((faq, index) => (
                <details key={index} className="px-4 py-3">
                  <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-ink">
                    {faq.question}
                  </summary>
                  <p className="pb-2 whitespace-pre-line text-muted">{faq.answer}</p>
                </details>
              ))}
            </div>
          </Container>
        </section>
      )}
    </>
  );
}
