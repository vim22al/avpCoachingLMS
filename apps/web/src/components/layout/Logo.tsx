import { GraduationCap } from 'lucide-react';
import { Link } from 'react-router';
import { useBrand } from '../../features/site/hooks';

export function Logo({ to = '/' }: { to?: string }) {
  const brand = useBrand();
  return (
    <Link to={to} className="inline-flex items-center gap-2 rounded-md font-bold text-ink">
      <span className="flex size-9 items-center justify-center rounded-lg bg-primary text-white">
        <GraduationCap aria-hidden="true" className="size-5" />
      </span>
      <span className="text-lg tracking-tight">{brand.name}</span>
    </Link>
  );
}
