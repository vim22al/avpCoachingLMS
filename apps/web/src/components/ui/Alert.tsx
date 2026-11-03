import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import { cn } from '../../lib/cn';

type AlertVariant = 'error' | 'success' | 'info' | 'warning';

const VARIANTS: Record<AlertVariant, { classes: string; icon: LucideIcon; iconClass: string }> = {
  error: {
    classes: 'border-danger/30 bg-danger-light',
    icon: CircleAlert,
    iconClass: 'text-danger',
  },
  success: {
    classes: 'border-success/30 bg-success-light',
    icon: CircleCheck,
    iconClass: 'text-success',
  },
  info: { classes: 'border-primary/20 bg-primary-light', icon: Info, iconClass: 'text-primary' },
  warning: {
    classes: 'border-warning/30 bg-warning-light',
    icon: TriangleAlert,
    iconClass: 'text-warning',
  },
};

interface AlertProps {
  variant?: AlertVariant;
  title?: string;
  children?: ReactNode;
  className?: string;
}

/**
 * An inline message box. Errors use role="alert" so they are announced when they appear;
 * the others are plain status messages.
 */
export function Alert({ variant = 'info', title, children, className }: AlertProps) {
  const { classes, icon: Icon, iconClass } = VARIANTS[variant];
  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      className={cn('flex items-start gap-3 rounded-lg border p-4 text-sm', classes, className)}
    >
      <Icon aria-hidden="true" className={cn('mt-0.5 size-5 shrink-0', iconClass)} />
      <div className="min-w-0 flex-1 text-ink">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cn(title && 'mt-1')}>{children}</div>}
      </div>
    </div>
  );
}
