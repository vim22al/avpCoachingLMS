// CSV for spreadsheet exports (docs/SECURITY.md: CSV injection). Every text cell is quoted, and a
// cell that a spreadsheet would read as a formula (starts with = + - @, tab or carriage return)
// gets a leading apostrophe so it is shown as text instead of being evaluated.
import { once } from 'node:events';
import type { Writable } from 'node:stream';

const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * Writes one chunk of a streamed export and waits while the client's buffer is full. Returns
 * false once the client has gone away (download cancelled): waiting for `drain` alone would then
 * hold the request forever.
 */
export async function writeChunk(out: Writable, chunk: string): Promise<boolean> {
  if (out.destroyed || out.writableEnded) return false;
  if (out.write(chunk)) return true;
  const stop = new AbortController();
  try {
    return await Promise.race([
      once(out, 'drain', { signal: stop.signal }).then(() => true),
      once(out, 'close', { signal: stop.signal }).then(() => false),
    ]);
  } finally {
    stop.abort();
  }
}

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
