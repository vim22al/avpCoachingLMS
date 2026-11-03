import type { ReactNode } from 'react';
import { Link } from 'react-router';

/**
 * A link the admin typed into site content: a path on this site goes through the router, an
 * https:// or mailto: link is a plain anchor (the API only accepts those three forms).
 */
export function SiteLink({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) {
  if (href.startsWith('/')) {
    return (
      <Link to={href} className={className}>
        {children}
      </Link>
    );
  }
  return (
    <a href={href} className={className} rel="noopener noreferrer">
      {children}
    </a>
  );
}
