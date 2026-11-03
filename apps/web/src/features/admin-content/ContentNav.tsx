import { NavLink } from 'react-router';
import { cn } from '../../lib/cn';

const LINKS = [
  { to: '/admin/content', label: 'Site sections', end: true },
  { to: '/admin/content/featured', label: 'Featured courses', end: true },
  { to: '/admin/content/pages', label: 'Pages', end: false },
  { to: '/admin/content/testimonials', label: 'Testimonials', end: true },
  { to: '/admin/content/leads', label: 'Leads', end: true },
];

/** Tabs between the parts of the website content editor. */
export function ContentNav() {
  return (
    <nav aria-label="Website content" className="flex gap-1 overflow-x-auto border-b border-border">
      {LINKS.map((link) => (
        <NavLink
          key={link.to}
          to={link.to}
          end={link.end}
          className={({ isActive }) =>
            cn(
              '-mb-px flex h-11 shrink-0 items-center border-b-2 px-4 text-sm font-semibold whitespace-nowrap',
              isActive
                ? 'border-primary text-primary'
                : 'border-transparent text-muted hover:text-ink',
            )
          }
        >
          {link.label}
        </NavLink>
      ))}
    </nav>
  );
}

/** Heading + tabs shared by every content page. */
export function ContentHeader() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold text-ink">Website content</h1>
      <ContentNav />
    </div>
  );
}
