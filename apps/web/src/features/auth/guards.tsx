import type { AuthUser } from '@avp/shared';
import type { ReactNode } from 'react';
import { Navigate, useLocation, useSearchParams } from 'react-router';
import { Container } from '../../components/ui/Container';
import { ErrorState } from '../../components/ui/ErrorState';
import { PageLoader } from '../../components/ui/Spinner';
import { loginPathFor, safeNextPath } from '../../lib/safe-next';
import { NotFoundPage } from '../../pages/NotFoundPage';
import { useAuth } from './hooks';

// These guards only decide what the UI shows. The API checks the session and role on every
// request independently (docs/SECURITY.md §5), so bypassing them in the browser exposes nothing.

/** Where a user lands after login when no (safe) `next` was given. */
export function homePathFor(user: AuthUser): string {
  return user.role === 'ADMIN' ? '/admin' : '/dashboard';
}

function SessionUnknown({ onRetry }: { onRetry: () => void }) {
  return (
    <Container className="py-16">
      <ErrorState
        title="We couldn't check your sign-in"
        message="Check your connection and try again."
        onRetry={onRetry}
      />
    </Container>
  );
}

/** Renders `children` for signed-in users; everyone else goes to /login?next=<this page>. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, isLoading, isError, refetch } = useAuth();
  const { pathname, search, hash } = useLocation();

  if (isLoading) return <PageLoader />;
  if (isError) return <SessionUnknown onRetry={refetch} />;
  if (!user) return <Navigate to={loginPathFor(`${pathname}${search}${hash}`)} replace />;
  return children;
}

/** Admin area: anonymous visitors log in first; signed-in non-admins get a plain 404. */
export function RequireAdmin({ children }: { children: ReactNode }) {
  const { user, isLoading, isError, refetch } = useAuth();
  const { pathname, search, hash } = useLocation();

  if (isLoading) return <PageLoader />;
  if (isError) return <SessionUnknown onRetry={refetch} />;
  if (!user) return <Navigate to={loginPathFor(`${pathname}${search}${hash}`)} replace />;
  if (user.role !== 'ADMIN') {
    return (
      <main id="main-content">
        <NotFoundPage />
      </main>
    );
  }
  return children;
}

/**
 * For login and register: a signed-in user is sent on to the safe `next` path or their home.
 * Logging in updates the cached user, so this is also what redirects after a successful login.
 */
export function RedirectIfAuthenticated({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  const [searchParams] = useSearchParams();

  if (isLoading) return <PageLoader />;
  if (user) {
    return <Navigate to={safeNextPath(searchParams.get('next')) ?? homePathFor(user)} replace />;
  }
  return children;
}
