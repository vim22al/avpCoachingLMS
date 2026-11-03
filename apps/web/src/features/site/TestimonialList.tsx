import type { PublicTestimonial } from '@avp/shared';
import { Star } from 'lucide-react';
import { Link } from 'react-router';

function Rating({ rating }: { rating: number }) {
  return (
    <p className="flex items-center gap-0.5 text-warning">
      <span className="sr-only">Rated {rating} out of 5</span>
      {Array.from({ length: 5 }, (_, index) => (
        <Star
          key={index}
          aria-hidden="true"
          className="size-4"
          fill={index < rating ? 'currentColor' : 'none'}
        />
      ))}
    </p>
  );
}

/** Student quotes (plain text, escaped by React). */
export function TestimonialList({
  testimonials,
  showCourse = true,
}: {
  testimonials: PublicTestimonial[];
  /** Link each quote to its course (off on the course's own page). */
  showCourse?: boolean;
}) {
  return (
    <ul className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
      {testimonials.map((testimonial) => (
        <li key={testimonial.id}>
          <figure className="flex h-full flex-col gap-4 rounded-xl border border-border bg-surface p-6">
            {testimonial.rating !== null && <Rating rating={testimonial.rating} />}
            <blockquote className="flex-1 whitespace-pre-line text-ink">
              “{testimonial.quote}”
            </blockquote>
            <figcaption className="flex items-center gap-3">
              {testimonial.avatarUrl ? (
                <img
                  src={testimonial.avatarUrl}
                  srcSet={testimonial.avatarSrcSet ?? undefined}
                  sizes="48px"
                  alt=""
                  width={48}
                  height={48}
                  loading="lazy"
                  className="size-12 rounded-full object-cover"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="flex size-12 items-center justify-center rounded-full bg-primary-light font-semibold text-primary"
                >
                  {testimonial.authorName.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="flex min-w-0 flex-col text-sm">
                <span className="font-semibold text-ink">{testimonial.authorName}</span>
                {testimonial.authorTitle && (
                  <span className="text-muted">{testimonial.authorTitle}</span>
                )}
                {showCourse && testimonial.course && (
                  <Link
                    to={`/courses/${encodeURIComponent(testimonial.course.slug)}`}
                    className="text-primary hover:underline"
                  >
                    {testimonial.course.title}
                  </Link>
                )}
              </span>
            </figcaption>
          </figure>
        </li>
      ))}
    </ul>
  );
}
