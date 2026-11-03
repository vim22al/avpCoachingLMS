import { ChevronDown, LogOut } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { accountNav } from '../../config/navigation';
import { useAuth } from '../../features/auth/hooks';
import { useLogoutAction } from '../../features/auth/useLogoutAction';
import { cn } from '../../lib/cn';

const ITEM_CLASSES =
  'flex h-11 w-full items-center gap-3 rounded-md px-3 text-left text-sm font-medium text-ink hover:bg-background disabled:opacity-60';

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? [parts[0], parts[parts.length - 1]] : parts;
  return letters.map((part) => (part ?? '').charAt(0).toUpperCase()).join('') || '?';
}

/** Avatar button with a disclosure menu. Renders nothing when signed out. */
export function UserMenu({ className }: { className?: string }) {
  const { user, isAdmin } = useAuth();
  const { logout, isPending } = useLogoutAction();
  const { pathname } = useLocation();
  const menuId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // The menu belongs to the page it was opened on, so navigating closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenOn(null);
        buttonRef.current?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpenOn(null);
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  if (!user) return null;

  return (
    <div ref={containerRef} className={cn('relative', className)}>
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpenOn(open ? null : pathname)}
        className="flex h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-ink hover:bg-background"
      >
        <span
          aria-hidden="true"
          className="flex size-8 items-center justify-center rounded-full bg-primary-light text-xs font-bold text-primary"
        >
          {initialsOf(user.name)}
        </span>
        {/* The name is the button's text, so its accessible name contains what sighted users
            read (WCAG 2.5.3); on phones only the initials show. */}
        <span className="sr-only sm:not-sr-only sm:max-w-32 sm:truncate">{user.name}</span>{' '}
        <span className="sr-only">account menu</span>
        <ChevronDown aria-hidden="true" className="size-4 text-muted" />
      </button>

      {open && (
        <div
          id={menuId}
          className="absolute right-0 z-40 mt-2 w-64 rounded-xl border border-border bg-surface p-2 shadow-lg"
        >
          <div className="border-b border-border px-3 pt-1 pb-3">
            <p className="truncate text-sm font-semibold text-ink">{user.name}</p>
            <p className="truncate text-sm text-muted">{user.email}</p>
          </div>
          <ul className="flex flex-col gap-1 pt-2">
            {accountNav(isAdmin).map(({ label, to, icon: Icon }) => (
              <li key={to}>
                <Link to={to} className={ITEM_CLASSES} onClick={() => setOpenOn(null)}>
                  {Icon && <Icon aria-hidden="true" className="size-4 text-muted" />}
                  {label}
                </Link>
              </li>
            ))}
            <li>
              <button type="button" className={ITEM_CLASSES} disabled={isPending} onClick={logout}>
                <LogOut aria-hidden="true" className="size-4 text-muted" />
                Log out
              </button>
            </li>
          </ul>
        </div>
      )}
    </div>
  );
}
