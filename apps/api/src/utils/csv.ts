// CSV for spreadsheet exports (docs/SECURITY.md: CSV injection). Every text cell is quoted, and a
// cell that a spreadsheet would read as a formula (starts with = + - @, tab or carriage return)
// gets a leading apostrophe so it is shown as text instead of being evaluated.

const FORMULA_START = /^[=+\-@\t\r]/;

export type CsvValue = string | number | null | undefined;

export function csvCell(value: CsvValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return `"${text.replaceAll('"', '""')}"`;
}

/** One CSV line (RFC 4180 CRLF ending). */
export function csvRow(cells: readonly CsvValue[]): string {
  return `${cells.map(csvCell).join(',')}\r\n`;
}

/** Paise as rupees with two decimals, e.g. 499900 → "4999.00" (plain number for spreadsheets). */
export function paiseToRupees(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}
