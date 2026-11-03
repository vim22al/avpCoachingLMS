import type { ReactNode } from 'react';
import { Card, CardContent, CardFooter } from '../../components/ui/Card';
import { Container } from '../../components/ui/Container';
import { useFocusOnMount } from '../../hooks/useFocusOnMount';

export const TEXT_LINK_CLASSES = 'font-semibold text-primary hover:underline';

interface AuthCardProps {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  /** Secondary links under the card, e.g. "No account? Register". */
  footer?: ReactNode;
  /**
   * Moves focus to the title when the card appears. For result cards that replace a form the
   * user just submitted ("Check your email"), so focus doesn't drop to the page body.
   */
  focusTitle?: boolean;
}

/** The narrow centred card shared by the login, register and account-recovery pages. */
export function AuthCard({ title, description, children, footer, focusTitle }: AuthCardProps) {
  const titleRef = useFocusOnMount<HTMLHeadingElement>(focusTitle === true);
  return (
    <Container className="py-10 sm:py-16">
      <Card className="mx-auto w-full max-w-md">
        <CardContent>
          <h1
            ref={titleRef}
            tabIndex={focusTitle ? -1 : undefined}
            className="text-2xl font-bold text-ink focus:outline-none"
          >
            {title}
          </h1>
          {description && <div className="mt-2 text-sm text-muted">{description}</div>}
          <div className="mt-6">{children}</div>
        </CardContent>
        {footer && (
          <CardFooter className="justify-center text-center text-sm text-muted">
            {footer}
          </CardFooter>
        )}
      </Card>
    </Container>
  );
}
