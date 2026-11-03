import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { cn } from '../../lib/cn';
import { buttonClasses } from './Button';

interface PaginationProps {
  page: number;
  totalPages: number;
  /** The link for a page, e.g. the current URL with `?page=` changed. */
  hrefForPage: (page: number) => string;
  /** Names the navigation landmark, e.g. "Course pages". */
  label?: string;
  className?: string;
}

/**
 * Previous/next links with "Page X of Y". Links (not buttons) so every page has a URL that can
 * be shared, bookmarked and reached with the browser's back button.
 */
export function Pagination({
  page,
  totalPages,
  hrefForPage,
  label = 'Pagination',
  className,
}: PaginationProps) {
  if (totalPages <= 1) return null;
  const hasPrevious = page > 1;
  const hasNext = page < totalPages;
  const disabledClasses = buttonClasses('secondary', 'md', 'pointer-events-none opacity-50');

  return (
    <nav aria-label={label} className={cn('flex items-center justify-between gap-3', className)}>
      {hasPrevious ? (
        <Link to={hrefForPage(page - 1)} className={buttonClasses('secondary')} rel="prev">
          <ChevronLeft aria-hidden="true" className="size-4" />
          Previous<span className="sr-only"> page</span>
        </Link>
      ) : (
        <span aria-hidden="true" className={disabledClasses}>
          <ChevronLeft aria-hidden="true" className="size-4" />
          Previous
        </span>
      )}
      <p className="text-sm text-muted" aria-current="page">
        Page {page} of {totalPages}
      </p>
      {hasNext ? (
        <Link to={hrefForPage(page + 1)} className={buttonClasses('secondary')} rel="next">
          Next<span className="sr-only"> page</span>
          <ChevronRight aria-hidden="true" className="size-4" />
        </Link>
      ) : (
        <span aria-hidden="true" className={disabledClasses}>
          Next
          <ChevronRight aria-hidden="true" className="size-4" />
        </span>
      )}
    </nav>
  );
}
