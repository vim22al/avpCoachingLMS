import { formatPaise, MAX_PRICE_PAISE } from '@avp/shared';

// Admins type prices in rupees; the API stores integer paise (docs/API.md §1 "Money").
// The conversion is done on the digits as text, never with floating-point maths, so
// "19.99" is exactly 1999 paise.

const RUPEES_PATTERN = /^(\d+)(?:\.(\d{1,2}))?$/;

export type RupeesParseResult = { ok: true; paise: number | null } | { ok: false; message: string };

/**
 * Parses a rupee amount typed by an admin ("4,999", "499.5", "0") into integer paise.
 * An empty field gives `null` (the caller decides whether that means "free" or "no sale").
 */
export function rupeesToPaise(input: string): RupeesParseResult {
  // Indian digit grouping ("1,49,999") and stray spaces or a ₹ sign are fine to type.
  const text = input.replace(/[\s,₹]/g, '');
  if (text === '') return { ok: true, paise: null };
  const match = RUPEES_PATTERN.exec(text);
  if (!match) {
    return { ok: false, message: 'Enter an amount in rupees, e.g. 499 or 499.50' };
  }
  const rupees = match[1] ?? '0';
  const fraction = (match[2] ?? '').padEnd(2, '0');
  const paise = Number(rupees) * 100 + Number(fraction);
  if (!Number.isSafeInteger(paise) || paise > MAX_PRICE_PAISE) {
    return { ok: false, message: 'Amount is too large' };
  }
  return { ok: true, paise };
}

/** Integer paise as an editable rupee string: 49900 → "499", 49950 → "499.50". */
export function paiseToRupees(paise: number | null): string {
  if (paise === null) return '';
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  return rest === 0 ? String(rupees) : `${rupees}.${String(rest).padStart(2, '0')}`;
}

/** Display price: "Free" for zero, otherwise "₹4,999". */
export function formatPrice(paise: number): string {
  return paise === 0 ? 'Free' : formatPaise(paise);
}

/** The price a buyer pays now: the sale price when there is one. */
export function effectivePricePaise(pricePaise: number, salePricePaise: number | null): number {
  return salePricePaise !== null && salePricePaise < pricePaise ? salePricePaise : pricePaise;
}
