import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../../lib/cn';
import { ToastContext, type ToastApi, type ToastOptions, type ToastVariant } from './toast-context';

interface ToastRecord {
  id: number;
  title: string;
  description?: string;
  variant: ToastVariant;
  duration: number;
}

const VARIANT_CLASSES: Record<ToastVariant, string> = {
  success: 'border-success/30 bg-success-light',
  error: 'border-danger/30 bg-danger-light',
  info: 'border-border bg-surface',
};

const VARIANT_ICONS: Record<ToastVariant, { icon: LucideIcon; className: string }> = {
  success: { icon: CircleCheck, className: 'text-success' },
  error: { icon: CircleAlert, className: 'text-danger' },
  info: { icon: Info, className: 'text-primary' },
};

const REGION_CLASSES = 'flex w-full flex-col items-center gap-2 sm:items-end';

interface ToastProviderProps {
  children: ReactNode;
  /** Default auto-dismiss time in milliseconds. */
  duration?: number;
  /** Oldest toasts are dropped once more than this many are on screen. */
  maxVisible?: number;
}

export function ToastProvider({ children, duration = 5000, maxVisible = 3 }: ToastProviderProps) {
  const [toasts, setToasts] = useState<ToastRecord[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (options: ToastOptions) => {
      const id = nextId.current++;
      const record: ToastRecord = {
        id,
        title: options.title,
        description: options.description,
        variant: options.variant ?? 'info',
        duration: options.duration ?? duration,
      };
      setToasts((current) => [...current, record].slice(-maxVisible));
      return id;
    },
    [duration, maxVisible],
  );

  const api = useMemo<ToastApi>(() => ({ toast, dismiss }), [toast, dismiss]);

  // Both live regions stay mounted so screen readers notice toasts added to them.
  // Errors interrupt (assertive); everything else waits its turn (polite).
  const errors = toasts.filter((item) => item.variant === 'error');
  const others = toasts.filter((item) => item.variant !== 'error');

  return (
    <ToastContext value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col gap-2 p-4">
        <div aria-live="polite" className={REGION_CLASSES}>
          {others.map((item) => (
            <ToastItem key={item.id} toast={item} onDismiss={dismiss} />
          ))}
        </div>
        <div aria-live="assertive" className={REGION_CLASSES}>
          {errors.map((item) => (
            <ToastItem key={item.id} toast={item} onDismiss={dismiss} />
          ))}
        </div>
      </div>
    </ToastContext>
  );
}

function ToastItem({ toast, onDismiss }: { toast: ToastRecord; onDismiss: (id: number) => void }) {
  const { id, duration } = toast;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const remaining = useRef(duration);
  const paused = hovered || focused;

  // The countdown pauses while the toast is hovered or focused so it can be read and reached
  // by keyboard (WCAG 2.2.1), then resumes with whatever time was left.
  useEffect(() => {
    if (duration <= 0 || paused) return;
    const startedAt = Date.now();
    const timer = window.setTimeout(() => onDismiss(id), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current -= Date.now() - startedAt;
    };
  }, [id, duration, paused, onDismiss]);

  const { icon: Icon, className: iconClassName } = VARIANT_ICONS[toast.variant];

  return (
    <div
      className={cn(
        'pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border p-4 shadow-lg',
        VARIANT_CLASSES[toast.variant],
      )}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <Icon aria-hidden="true" className={cn('mt-0.5 size-5 shrink-0', iconClassName)} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-ink">{toast.title}</p>
        {toast.description && <p className="mt-1 text-sm text-ink">{toast.description}</p>}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(id)}
        aria-label={`Dismiss notification: ${toast.title}`}
        className="-m-2.5 flex size-11 shrink-0 items-center justify-center rounded-lg text-muted hover:text-ink"
      >
        <X aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}
