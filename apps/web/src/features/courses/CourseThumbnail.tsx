import { BookOpen } from 'lucide-react';
import { cn } from '../../lib/cn';

interface CourseThumbnailProps {
  url: string | null;
  srcSet: string | null;
  /** How wide the image is drawn, for the browser to pick a size from `srcSet`. */
  sizes: string;
  /** The above-the-fold image of a page loads eagerly; card grids load lazily. */
  eager?: boolean;
  className?: string;
}

/**
 * A 16:9 course image. width/height reserve the space before it loads (no layout shift); the
 * picture is decorative because the course title is always next to it.
 */
export function CourseThumbnail({
  url,
  srcSet,
  sizes,
  eager = false,
  className,
}: CourseThumbnailProps) {
  if (!url) {
    return (
      <div
        aria-hidden="true"
        className={cn(
          'flex aspect-video w-full items-center justify-center bg-linear-to-br from-primary-light to-secondary-light text-primary',
          className,
        )}
      >
        <BookOpen className="size-10" />
      </div>
    );
  }
  return (
    <img
      src={url}
      srcSet={srcSet ?? undefined}
      sizes={sizes}
      width={640}
      height={360}
      alt=""
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      fetchPriority={eager ? 'high' : undefined}
      className={cn('aspect-video w-full bg-background object-cover', className)}
    />
  );
}
