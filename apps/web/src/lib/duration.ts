/** A lesson length as a clock: 75 → "1:15", 3725 → "1:02:05". */
export function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** A course or section length in words: 0 → "", 50 → "1 min", 4500 → "1 h 15 min". */
export function formatTotalDuration(totalSeconds: number): string {
  if (totalSeconds <= 0) return '';
  const minutes = Math.max(1, Math.round(totalSeconds / 60));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** "1 lesson", "12 lessons". */
export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/**
 * A length typed by an admin, in whole seconds: "12" (minutes), "12:30" (m:ss) or "1:02:05"
 * (h:mm:ss). Null when it can't be read.
 */
export function parseClock(text: string): number | null {
  const value = text.trim();
  if (/^\d{1,4}$/.test(value)) return Number(value) * 60;
  const match = /^(?:(\d{1,2}):)?(\d{1,3}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [, h = '0', m = '0', s = '0'] = match;
  if (Number(s) > 59 || (match[1] !== undefined && Number(m) > 59)) return null;
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
}

/** Bytes for people: 1536 → "1.5 KB", 2_500_000_000 → "2.3 GB". */
export function formatBytes(bytes: number): string {
  const units = ['bytes', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return unit === 0 ? `${value} bytes` : `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}
