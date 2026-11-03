import { isRouteErrorResponse, useRouteError } from 'react-router';
import { Container } from '../components/ui/Container';
import { ErrorState } from '../components/ui/ErrorState';
import { NotFoundPage } from './NotFoundPage';

/** Catches rendering and lazy-loading errors so users never see a blank screen. */
export function RouteErrorPage() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) {
    return <NotFoundPage />;
  }
  return (
    <Container className="py-16">
      <ErrorState
        message="This page failed to load. Refreshing usually fixes it."
        onRetry={() => window.location.reload()}
      />
    </Container>
  );
}
