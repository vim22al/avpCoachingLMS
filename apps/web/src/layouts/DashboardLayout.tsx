import { Menu, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { Logo } from '../components/layout/Logo';
import { SkipLink } from '../components/layout/SkipLink';
import type { NavItem } from '../config/navigation';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { cn } from '../lib/cn';

interface DashboardLayoutProps {
  /** Shown above the navigation, e.g. "Student" or "Admin". */
  areaLabel: string;
  navItems: NavItem[];
  /** localStorage key for remembering the collapsed sidebar on desktop. */
  storageKey: string;
  /** Right side of the top bar, e.g. the user menu. */
  headerActions?: ReactNode;
  /** Shown above every page in the area, e.g. "verify your email"; brings its own spacing. */
  notice?: ReactNode;
}

function readCollapsed(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeCollapsed(key: string, collapsed: boolean): void {
  try {
    localStorage.setItem(key, collapsed ? '1' : '0');
  } catch {
    // Storage may be unavailable (private mode); the sidebar still works for this visit.
  }
}

function NavLinks({ items, collapsed }: { items: NavItem[]; collapsed: boolean }) {
  return (
    <ul className="flex flex-col gap-1">
      {items.map(({ label, to, icon: Icon, end }) => (
        <li key={to}>
          <NavLink
            to={to}
            end={end}
            title={collapsed ? label : undefined}
            className={({ isActive }) =>
              cn(
                'flex h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors',
                isActive
                  ? 'bg-primary-light text-primary'
                  : 'text-muted hover:bg-background hover:text-ink',
                collapsed && 'justify-center px-0',
              )
            }
          >
            {Icon && <Icon aria-hidden="true" className="size-5 shrink-0" />}
            <span className={cn(collapsed && 'sr-only')}>{label}</span>
          </NavLink>
        </li>
      ))}
    </ul>
  );
}

/** Consecutive items with the same `group` share one heading. */
function groupItems(items: NavItem[]): { group: string | undefined; items: NavItem[] }[] {
  const groups: { group: string | undefined; items: NavItem[] }[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.group === item.group) last.items.push(item);
    else groups.push({ group: item.group, items: [item] });
  }
  return groups;
}

function SidebarNav({ items, collapsed }: { items: NavItem[]; collapsed: boolean }) {
  const groups = groupItems(items);
  if (groups.length === 1 && groups[0]?.group === undefined) {
    return <NavLinks items={items} collapsed={collapsed} />;
  }
  return (
    <div className="flex flex-col gap-4">
      {groups.map(({ group, items: groupItemsList }, index) => (
        <div key={group ?? `group-${index}`} className="flex flex-col gap-1">
          {group &&
            (collapsed ? (
              <hr className="mx-2 border-border" />
            ) : (
              <p className="px-3 text-xs font-semibold tracking-wide text-muted uppercase">
                {group}
              </p>
            ))}
          <NavLinks items={groupItemsList} collapsed={collapsed} />
        </div>
      ))}
    </div>
  );
}

export function DashboardLayout({
  areaLabel,
  navItems,
  storageKey,
  headerActions,
  notice,
}: DashboardLayoutProps) {
  const [collapsed, setCollapsed] = useState(() => readCollapsed(storageKey));
  const { pathname } = useLocation();
  // The drawer belongs to the page it was opened on, so navigating closes it.
  const [drawerOpenOn, setDrawerOpenOn] = useState<string | null>(null);
  const mobileOpen = drawerOpenOn === pathname;
  const setMobileOpen = (open: boolean) => setDrawerOpenOn(open ? pathname : null);
  // The open drawer is modal: focus moves in and stays there until it closes (Escape, the close
  // button, the backdrop or a link), then returns to the menu button.
  const drawerRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  useFocusTrap(drawerRef, mobileOpen, {
    onEscape: () => setDrawerOpenOn(null),
    returnFocus: menuButtonRef,
  });

  const toggleCollapsed = () => {
    setCollapsed((value) => {
      writeCollapsed(storageKey, !value);
      return !value;
    });
  };

  return (
    <div className="min-h-dvh bg-background print:min-h-0 print:bg-white">
      <SkipLink />

      {/* Desktop sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-20 hidden flex-col border-r border-border bg-surface transition-[width] lg:flex print:hidden',
          collapsed ? 'w-20' : 'w-64',
        )}
      >
        <div
          className={cn(
            'flex h-16 items-center border-b border-border px-4',
            collapsed && 'justify-center px-0',
          )}
        >
          {collapsed ? (
            <span className="sr-only">{areaLabel} navigation</span>
          ) : (
            <Logo to={navItems[0]?.to ?? '/'} />
          )}
        </div>
        <nav aria-label={`${areaLabel} navigation`} className="flex-1 overflow-y-auto p-3">
          <SidebarNav items={navItems} collapsed={collapsed} />
        </nav>
        <div className="border-t border-border p-3">
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-expanded={!collapsed}
            className={cn(
              'flex h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-muted hover:bg-background hover:text-ink',
              collapsed && 'justify-center px-0',
            )}
          >
            {collapsed ? (
              <PanelLeftOpen aria-hidden="true" className="size-5" />
            ) : (
              <PanelLeftClose aria-hidden="true" className="size-5" />
            )}
            <span className={cn(collapsed && 'sr-only')}>
              {collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            </span>
          </button>
        </div>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            className="absolute inset-0 cursor-default bg-ink/40"
            onClick={() => setMobileOpen(false)}
          />
          <aside
            ref={drawerRef}
            id="dashboard-drawer"
            role="dialog"
            aria-modal="true"
            aria-label={`${areaLabel} navigation`}
            tabIndex={-1}
            className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-surface shadow-xl"
          >
            <div className="flex h-16 items-center justify-between border-b border-border px-4">
              <Logo to={navItems[0]?.to ?? '/'} />
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="inline-flex size-11 items-center justify-center rounded-lg hover:bg-background"
              >
                <X aria-hidden="true" className="size-5" />
                <span className="sr-only">Close navigation</span>
              </button>
            </div>
            <nav aria-label={`${areaLabel} navigation`} className="flex-1 overflow-y-auto p-3">
              <SidebarNav items={navItems} collapsed={false} />
            </nav>
          </aside>
        </div>
      )}

      <div
        className={cn(
          'flex min-h-dvh flex-col transition-[padding] print:min-h-0 print:pl-0',
          collapsed ? 'lg:pl-20' : 'lg:pl-64',
        )}
      >
        <header className="sticky top-0 z-10 flex h-16 items-center gap-3 border-b border-border bg-surface/95 px-4 backdrop-blur sm:px-6 print:hidden">
          <button
            ref={menuButtonRef}
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-expanded={mobileOpen}
            aria-controls="dashboard-drawer"
            className="inline-flex size-11 items-center justify-center rounded-lg hover:bg-background lg:hidden"
          >
            <Menu aria-hidden="true" className="size-5" />
            <span className="sr-only">Open navigation</span>
          </button>
          <span className="text-sm font-semibold text-muted">{areaLabel}</span>
          {headerActions && <div className="ml-auto">{headerActions}</div>}
        </header>
        <main id="main-content" className="flex-1 px-4 py-6 sm:px-6 lg:px-8 print:p-0">
          {notice && <div className="print:hidden">{notice}</div>}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
