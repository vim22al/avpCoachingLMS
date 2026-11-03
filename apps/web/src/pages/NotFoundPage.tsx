import { SearchX } from 'lucide-react';
import { ButtonLink } from '../components/ui/Button';
import { Container } from '../components/ui/Container';
import { EmptyState } from '../components/ui/EmptyState';
import { usePageTitle } from '../hooks/usePageTitle';

export function NotFoundPage() {
  usePageTitle('Page not found');
  return (
    <Container className="py-16">
      <h1 className="sr-only">Page not found</h1>
      <EmptyState
        icon={SearchX}
        title="We couldn't find that page"
        description="The link may be broken or the page may have moved."
        action={<ButtonLink to="/">Go to home page</ButtonLink>}
      />
    </Container>
  );
}
