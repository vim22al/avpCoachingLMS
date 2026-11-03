import { formatPaise } from '@avp/shared';
import { cn } from '../../lib/cn';
import { effectivePricePaise, formatPrice } from '../../lib/money';

interface PriceTagProps {
  pricePaise: number;
  salePricePaise: number | null;
  size?: 'md' | 'lg';
  className?: string;
}

/** The current price, with the original struck through while a sale runs. */
export function PriceTag({ pricePaise, salePricePaise, size = 'md', className }: PriceTagProps) {
  const current = effectivePricePaise(pricePaise, salePricePaise);
  const onSale = current < pricePaise;
  return (
    <p className={cn('flex flex-wrap items-baseline gap-x-2', className)}>
      <span className={cn('font-bold text-ink', size === 'lg' ? 'text-3xl' : 'text-lg')}>
        {onSale && <span className="sr-only">Sale price: </span>}
        {formatPrice(current)}
      </span>
      {onSale && (
        <span className={cn('text-muted line-through', size === 'lg' ? 'text-lg' : 'text-sm')}>
          <span className="sr-only">Original price: </span>
          {formatPaise(pricePaise)}
        </span>
      )}
    </p>
  );
}
