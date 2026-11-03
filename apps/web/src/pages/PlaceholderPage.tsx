import { Hammer } from 'lucide-react';
import { Container } from '../components/ui/Container';
import { EmptyState } from '../components/ui/EmptyState';
import { usePageTitle } from '../hooks/usePageTitle';

interface PlaceholderPageProps {
  title: string;
  phase: number;
  /** Public pages need their own container; dashboard pages are already padded by the layout. */
  contained?: boolean;
}

/** Marks a route that exists in the navigation but is implemented in a later phase. */
export function PlaceholderPage({ title, phase, contained = false }: PlaceholderPageProps) {
  usePageTitle(title);
  const content = (
    <>
      <h1 className="text-2xl font-bold text-ink">{title}</h1>
      <div className="mt-6">
        <EmptyState
          icon={Hammer}
          title="Not available yet"
          description={`This section is built in Phase ${phase}.`}
        />
      </div>
    </>
  );
  return contained ? <Container className="py-10">{content}</Container> : content;
}
