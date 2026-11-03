import { isIPv4, isIPv6 } from 'node:net';

/** Expands an IPv6 address to its eight hextets (no `::`), or null if it is not one. */
function ipv6Hextets(address: string): string[] | null {
  if (!isIPv6(address)) return null;
  const [head = '', tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  // An embedded IPv4 tail (e.g. ::ffff:1.2.3.4) counts as two hextets.
  const width = (parts: string[]) => parts.reduce((n, part) => n + (part.includes('.') ? 2 : 1), 0);
  const missing = 8 - width(left) - width(right);
  const all = [...left, ...Array<string>(tail === undefined ? 0 : missing).fill('0'), ...right];
  return all.flatMap((part) => {
    if (!part.includes('.')) return [part.toLowerCase()];
    const [a = 0, b = 0, c = 0, d = 0] = part.split('.').map(Number);
    return [((a << 8) | b).toString(16), ((c << 8) | d).toString(16)];
  });
}

/**
 * A coarse form of an IP address for the user's own session list: IPv4 keeps its /24
 * (`203.0.113.x`), IPv6 its /48 (`2001:db8:1::/48`). Enough to recognise "my home network",
 * not enough to locate anyone. Returns null for missing or unparseable values.
 */
export function approximateIp(address: string | null | undefined): string | null {
  if (!address) return null;
  // IPv4-mapped IPv6 (how Node reports IPv4 clients on a dual-stack socket).
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  const ip = mapped?.[1] ?? address;
  if (isIPv4(ip)) {
    return `${ip.split('.').slice(0, 3).join('.')}.x`;
  }
  const hextets = ipv6Hextets(ip);
  if (!hextets) return null;
  const prefix = hextets.slice(0, 3).map((part) => part.replace(/^0+(?=.)/, ''));
  return `${prefix.join(':')}::/48`;
}
