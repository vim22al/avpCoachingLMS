// All authoritative amounts are integer paise. These helpers are for display only.

// Whole rupees without decimals ("₹4,999"); with paise always two digits ("₹4,499.10", never
// "₹4,499.1", which a 10 % coupon on ₹4,999 would otherwise show on the Pay button).
const wholeRupees = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});
const withPaise = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatInr(paise: number): string {
  return (paise % 100 === 0 ? wholeRupees : withPaise).format(paise / 100);
}

export function assertPaise(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Invalid paise amount: ${value}`);
  }
}

/** Formats integer paise as an INR string, e.g. 499900 → "₹4,999". */
export function formatPaise(paise: number): string {
  assertPaise(paise);
  return formatInr(paise);
}

/**
 * Formats a signed paise amount, e.g. a net total that refunds push below zero (a refund paid
 * today for last month's sale): -50000 → "-₹500". Prices and payments use formatPaise, which
 * refuses negative amounts.
 */
export function formatSignedPaise(paise: number): string {
  if (!Number.isSafeInteger(paise)) throw new RangeError(`Invalid paise amount: ${paise}`);
  return formatInr(paise);
}
