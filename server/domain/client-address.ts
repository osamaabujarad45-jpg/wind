import type { IncomingMessage } from 'node:http';

/**
 * The address a per-address limit is keyed on.
 *
 * Behind a proxy the leftmost `X-Forwarded-For` entry is written by the caller and is
 * therefore attacker-chosen: one fresh value per attempt means the bucket never fills.
 * The rightmost entry is appended by the hop closest to us — the ingress we trust — so it
 * is the client address whether that hop appends to or replaces the header.
 * `X-Real-IP` is ignored for the same reason: nothing proves the ingress sets it.
 */
export function clientAddress(req: IncomingMessage, trustProxy = process.env.WIND_TRUST_PROXY === '1'): string {
  const forwarded = req.headers['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded.join(',') : forwarded;
  if (trustProxy && typeof raw === 'string') {
    const hops = raw.split(',').map(h => h.trim()).filter(Boolean);
    const nearest = hops[hops.length - 1];
    if (nearest) return nearest;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

/** One subscriber's addresses. An IPv4 address stands for itself; an IPv6 line is given a whole /64, so a fresh address from the same
 *  line is still the same caller. */
export function addressBlock(address: string): string {
  const plain = address.replace(/%.*$/, '').toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(plain);
  if (mapped) return mapped[1];
  if (!/^[0-9a-f:]*:[0-9a-f:.]*$/.test(plain)) return address;
  const [head, tail] = plain.split('::');
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}
