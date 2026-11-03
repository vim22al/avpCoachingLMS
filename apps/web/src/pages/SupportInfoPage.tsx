import { LifeBuoy } from 'lucide-react';
import { Navigate } from 'react-router';
import { ButtonLink } from '../components/ui/Button';
import { Container } from '../components/ui/Container';
import { EmptyState } from '../components/ui/EmptyState';
import { PageLoader } from '../components/ui/Spinner';
import { useAuth } from '../features/auth/hooks';
import { usePageTitle } from '../hooks/usePageTitle';
import { loginPathFor } from '../lib/safe-next';

const TICKETS_PATH = '/dashboard/support';

/** /support — signed-in students go to their tickets; visitors are asked to log in first. */
export function SupportInfoPage() {
  usePageTitle('Support');
  const { user, isLoading } = useAuth();
  if (isLoading) return <PageLoader />;
  if (user) return <Navigate to={TICKETS_PATH} replace />;
  return (
    <Container className="py-16">
      <h1 className="sr-only">Support</h1>
      <EmptyState
        icon={LifeBuoy}
        title="Need help?"
        description="Log in to open a support ticket about a course, a payment or your account. We reply on your dashboard."
        action={<ButtonLink to={loginPathFor(TICKETS_PATH)}>Log in to get help</ButtonLink>}
      />
    </Container>
  );
}
