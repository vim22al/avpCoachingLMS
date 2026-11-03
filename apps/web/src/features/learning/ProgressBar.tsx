import { cn } from '../../lib/cn';

/** A labelled progress bar (0–100). */
export function ProgressBar({
  value,
  label,
  className,
}: {
  value: number;
  /** Accessible name, e.g. "Course progress". */
  label: string;
  className?: string;
}) {
  const percent = Math.min(100, Math.max(0, Math.round(value)));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={`${percent}% complete`}
      className={cn('h-2 w-full overflow-hidden rounded-full bg-background', className)}
    >
      <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
    </div>
  );
}
