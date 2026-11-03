// The orders list filters by day (`?from=2026-10-01&to=2026-10-31`, both inclusive, in the
// admin's time zone); the API takes instants (`from` inclusive, `to` exclusive).

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A `YYYY-MM-DD` value from the URL, or undefined when it isn't a real date. */
export function readDay(value: string | null): string | undefined {
  if (!value || !DAY.test(value)) return undefined;
  return Number.isNaN(new Date(`${value}T00:00:00`).getTime()) ? undefined : value;
}

/** The start of the day, as an ISO instant. */
export function dayStartIso(day: string): string {
  return new Date(`${day}T00:00:00`).toISOString();
}

/** The start of the next day (the end of an inclusive range), as an ISO instant. */
export function dayEndIso(day: string): string {
  const date = new Date(`${day}T00:00:00`);
  date.setDate(date.getDate() + 1);
  return date.toISOString();
}
