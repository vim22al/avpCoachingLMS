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

/**
 * Formats a signed paise amount, e.g. a net total that refunds push below zero (a refund paid
 * today for last month's sale): -50000 → "-₹500". Prices and payments use formatPaise, which
 * refuses negative amounts.
 */
export function formatSignedPaise(paise: number): string {
  if (!Number.isSafeInteger(paise)) throw new RangeError(`Invalid paise amount: ${paise}`);
  return inrFormatter.format(paise / 100);
}
