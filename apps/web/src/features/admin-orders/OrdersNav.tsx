import { NavLink } from 'react-router';
import { cn } from '../../lib/cn';

const LINKS = [
  { to: '/admin/orders', label: 'Orders' },
  { to: '/admin/payments', label: 'Payments' },
];

/** Switches between the orders and payments lists. */
export function OrdersNav() {
  return (
    <nav aria-label="Orders and payments" className="flex gap-1 border-b border-border">
      {LINKS.map((link) => (
        <NavLink
          key={link.to}
          to={link.to}
          end
          className={({ isActive }) =>
            cn(
              '-mb-px flex h-11 items-center border-b-2 px-4 text-sm font-semibold',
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
