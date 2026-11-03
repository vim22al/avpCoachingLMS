const MAX_LABEL_LENGTH = 100;

// Order matters: many browsers include the tokens of the ones they are based on
// (Edge and Opera also say "Chrome", Chrome also says "Safari", Android also says "Linux").
const BROWSERS: [RegExp, string][] = [
  [/\bEdg(e|A|iOS)?\//, 'Edge'],
  [/\b(OPR|Opera)\//, 'Opera'],
  [/\bSamsungBrowser\//, 'Samsung Internet'],
  [/\b(Firefox|FxiOS)\//, 'Firefox'],
  [/\b(Chrome|CriOS|Chromium)\//, 'Chrome'],
  [/\bVersion\/[\d.]+.*\bSafari\//, 'Safari'],
];

const SYSTEMS: [RegExp, string][] = [
  [/\bWindows\b/, 'Windows'],
  [/\bAndroid\b/, 'Android'],
  [/\b(iPhone|iPod)\b/, 'iPhone'],
  [/\biPad\b/, 'iPad'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bMac OS X\b|\bMacintosh\b/, 'macOS'],
  [/\bLinux\b/, 'Linux'],
];

/**
 * A human-readable label such as "Chrome on Windows", shown in the device list. Display only:
 * the User-Agent is client-controlled, so the label is never used for any security decision.
 */
export function deviceLabelFromUserAgent(userAgent: string | undefined): string {
  if (!userAgent) return 'Unknown device';
  const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1];
  const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];
  let label: string;
  if (browser && system) label = `${browser} on ${system}`;
  else label = browser ?? system ?? 'Unknown device';
  return label.slice(0, MAX_LABEL_LENGTH);
}
