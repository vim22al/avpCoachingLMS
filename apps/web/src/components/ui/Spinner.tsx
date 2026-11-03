import { LoaderCircle } from 'lucide-react';
import { cn } from '../../lib/cn';

interface SpinnerProps {
  size?: 'sm' | 'md' | 'lg';
  /** Screen-reader text. Pass an empty string when the parent already announces loading. */
  label?: string;
  className?: string;
}

const SIZES = { sm: 'size-4', md: 'size-6', lg: 'size-8' } as const;

export function Spinner({ size = 'md', label = 'Loading', className }: SpinnerProps) {
  return (
    <span role={label ? 'status' : undefined} className={cn('inline-flex', className)}>
      <LoaderCircle aria-hidden="true" className={cn('animate-spin', SIZES[size])} />
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}

export function PageLoader() {
  return (
    <div className="flex min-h-[40vh] items-center justify-center text-primary">
      <Spinner size="lg" label="Loading page" />
    </div>
  );
}
