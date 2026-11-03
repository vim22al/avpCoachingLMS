import { LogOut, Menu, X } from 'lucide-react';
import { useState } from 'react';
import { NavLink, useLocation } from 'react-router';
import { accountNav, PUBLIC_NAV } from '../../config/navigation';
import { useAuth } from '../../features/auth/hooks';
import { useLogoutAction } from '../../features/auth/useLogoutAction';
import { cn } from '../../lib/cn';
import { Button, ButtonLink } from '../ui/Button';
import { Container } from '../ui/Container';
import { Logo } from './Logo';
import { UserMenu } from './UserMenu';

function navLinkClasses({ isActive }: { isActive: boolean }): string {
  return cn(
    'rounded-md px-3 py-2 text-sm font-medium transition-colors',
    isActive ? 'text-primary' : 'text-muted hover:text-ink',
  );
}

export function SiteHeader() {
  const { pathname } = useLocation();
  // The menu belongs to the page it was opened on, so navigating closes it.
  const [menuOpenOn, setMenuOpenOn] = useState<string | null>(null);
  const menuOpen = menuOpenOn === pathname;
  const { user, isAdmin, isLoading } = useAuth();
  const { logout, isPending: loggingOut } = useLogoutAction();

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur">
      <Container className="flex h-16 items-center justify-between gap-4">
        <Logo />

        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {PUBLIC_NAV.map((item) => (
            <NavLink key={item.to} to={item.to} className={navLinkClasses}>
              {item.label}
            </NavLink>
          ))}
        </nav>

        {/* Nothing until /auth/me answers, so signed-in users don't see "Log in" flash. */}
        <div className="hidden min-w-40 items-center justify-end gap-2 md:flex">
          {user ? (
            <UserMenu />
          ) : (
            !isLoading && (
              <>
                <ButtonLink to="/login" variant="ghost">
                  Log in
                </ButtonLink>
                <ButtonLink to="/register">Get started</ButtonLink>
              </>
            )
          )}
        </div>

        <button
          type="button"
          className="inline-flex size-11 items-center justify-center rounded-lg text-ink hover:bg-background md:hidden"
          aria-expanded={menuOpen}
          aria-controls="mobile-menu"
          onClick={() => setMenuOpenOn(menuOpen ? null : pathname)}
        >
          {menuOpen ? (
            <X aria-hidden="true" className="size-6" />
          ) : (
            <Menu aria-hidden="true" className="size-6" />
          )}
          <span className="sr-only">{menuOpen ? 'Close menu' : 'Open menu'}</span>
        </button>
      </Container>

      {menuOpen && (
        <div id="mobile-menu" className="border-t border-border bg-surface md:hidden">
          <Container className="flex flex-col gap-1 py-4">
            <nav aria-label="Main" className="flex flex-col">
              {PUBLIC_NAV.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={(state) => cn(navLinkClasses(state), 'py-3 text-base')}
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
            {user ? (
              <nav aria-label="Account" className="mt-3 flex flex-col border-t border-border pt-3">
                <p className="truncate px-3 pb-2 text-sm text-muted">
                  Signed in as <span className="font-medium text-ink">{user.name}</span>
                </p>
                {accountNav(isAdmin).map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end
                    className={(state) => cn(navLinkClasses(state), 'py-3 text-base')}
                  >
                    {item.label}
                  </NavLink>
                ))}
                <Button variant="secondary" className="mt-2" loading={loggingOut} onClick={logout}>
                  <LogOut aria-hidden="true" className="size-4" />
                  Log out
                </Button>
              </nav>
            ) : (
              !isLoading && (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <ButtonLink to="/login" variant="secondary">
                    Log in
                  </ButtonLink>
                  <ButtonLink to="/register">Get started</ButtonLink>
                </div>
              )
            )}
          </Container>
        </div>
      )}
    </header>
  );
}
