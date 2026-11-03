// All authoritative amounts are integer paise. These helpers are for display only.

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function assertPaise(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Invalid paise amount: ${value}`);
  }
}

/** Formats integer paise as an INR string, e.g. 499900 → "₹4,999". */
export function formatPaise(paise: number): string {
  assertPaise(paise);
  return inrFormatter.format(paise / 100);
}
