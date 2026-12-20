// S-08: Strict global-unicast IP check & connect-time DNS SSRF guard (zero DNS-rebinding TOCTOU).
import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';

export type HostLookup = (hostname: string) => Promise<{ address: string; family?: number }[]>;

function isPublicIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return false; // unspecified, RFC1918, loopback
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return false; // link-local & cloud IMDS (169.254.169.254)
  if (a === 172 && b >= 16 && b <= 31) return false; // RFC1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // IETF / TEST-NET-1
  if (a === 192 && b === 168) return false; // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmark 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  if (a >= 224) return false; // multicast + reserved + broadcast
  return true;
}

function expandIpv6(raw: string): number[] | null {
  const lower = raw.toLowerCase().split('%')[0];
  const v4Match = /:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  let text = lower;
  if (v4Match) {
    const octets = v4Match[1].split('.').map(Number);
    if (octets.length !== 4 || octets.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    text = `${lower.slice(0, v4Match.index)}:${hi}:${lo}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 1) return null;
  const full = [...left, ...Array<string>(missing).fill('0'), ...right];
  if (full.length !== 8) return null;
  const groups = full.map(g => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : -1));
  return groups.some(n => n < 0) ? null : groups;
}

export function isPublicIp(address: string): boolean {
  const cleaned = address.trim().replace(/^\[|\]$/g, '');
  const version = isIP(cleaned.split('%')[0]);
  if (version === 4) return isPublicIpv4(cleaned);
  if (version !== 6) return false;
  const g = expandIpv6(cleaned);
  if (!g) return false;
  const allZero = g.every(x => x === 0);
  if (allZero) return false; // ::
  if (g.slice(0, 7).every(x => x === 0) && g[7] === 1) return false; // ::1 loopback
  // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96 or NAT64 64:ff9b::/96
  if ((g.slice(0, 5).every(x => x === 0) && (g[5] === 0xffff || g[5] === 0))
    || (g[0] === 0x0064 && g[1] === 0xff9b && g.slice(2, 6).every(x => x === 0))) {
    const v4 = `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`;
    return isPublicIpv4(v4);
  }
  if ((g[0] & 0xfe00) === 0xfc00) return false; // fc00::/7 ULA
  if ((g[0] & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
  if ((g[0] & 0xffc0) === 0xfec0) return false; // fec0::/10 site-local
  if ((g[0] & 0xff00) === 0xff00) return false; // ff00::/8 multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false; // 2001:db8::/32 documentation
  return (g[0] & 0xe000) === 0x2000; // global unicast 2000::/3 only
}

const defaultLookup: HostLookup = hostname => dnsLookup(hostname, { all: true });

export async function resolvePublicHost(hostname: string, lookup: HostLookup = defaultLookup): Promise<{ address: string; family: 4 | 6 }> {
  const host = hostname.trim().replace(/^\[|\]$/g, '');
  if (!host) throw new Error('ssrf_blocked');
  const literal = isIP(host);
  if (literal) {
    if (!isPublicIp(host)) throw new Error('ssrf_blocked');
    return { address: host, family: literal as 4 | 6 };
  }
  const records = await lookup(host);
  if (!Array.isArray(records) || !records.length) throw new Error('ssrf_blocked');
  for (const record of records) {
    if (!record?.address || !isPublicIp(record.address)) throw new Error('ssrf_blocked');
  }
  const first = records[0];
  const family = (isIP(first.address) || first.family || 4) as 4 | 6;
  return { address: first.address, family };
}

export async function assertPublicHost(hostname: string, lookup: HostLookup = defaultLookup): Promise<void> {
  await resolvePublicHost(hostname, lookup);
}

/** Connect-time pinned HTTPS request (no redirects, no body read) using the exact validated IP to eliminate DNS-rebinding TOCTOU. */
export async function pinnedHttpsRequest(
  rawUrl: string,
  init: RequestInit,
  lookup: HostLookup = defaultLookup,
): Promise<Response> {
  const url = new URL(rawUrl);
  if (url.protocol !== 'https:') throw new Error('ssrf_blocked');
  const pinned = await resolvePublicHost(url.hostname, lookup);
  return new Promise<Response>((resolve, reject) => {
    const req = httpsRequest({
      hostname: url.hostname,
      port: url.port ? Number(url.port) : 443,
      path: `${url.pathname}${url.search}`,
      method: init.method ?? 'GET',
      headers: (init.headers ?? {}) as Record<string, string>,
      servername: url.hostname,
      signal: init.signal ?? undefined,
      lookup: (_host, opts, cb) => {
        if (typeof opts === 'object' && opts?.all) {
          cb(null, [{ address: pinned.address, family: pinned.family }]);
        } else {
          cb(null, pinned.address, pinned.family);
        }
      },
    }, res => {
      res.resume();
      const headers = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        if (Array.isArray(v)) { for (const item of v) headers.append(k, item); }
        else if (v !== undefined) headers.set(k, v);
      }
      resolve(new Response(null, { status: res.statusCode ?? 502, headers }));
    });
    req.on('error', reject);
    req.end();
  });
}
