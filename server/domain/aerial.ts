// Aerial orthophoto tile proxy (GeoMOLG West Bank 2024 15cm, anonymous MapServer export, never any token).
// GET /api/map/aerial/{z}/{x}/{y}.jpg — public like map tiles (no cookie), z 15-19 only, served West Bank area only.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { servedCity, serviceCities, type Point } from '../../src/model.ts';
import { inWestBankBox, WEST_BANK_BOX } from './postcode.ts';

export const DEFAULT_AERIAL_URL =
  'https://orthophotos.geomolg.ps/adaptor/rest/services/Orthophotos_WB_2024_15cm_tif_PG1923/MapServer/export';

export const AERIAL_MIN_ZOOM = 15;
export const AERIAL_MAX_ZOOM = 19;
export const AERIAL_TILE_SIZE = 512; // 512 px tiles stay sharp on 2x screens
export const AERIAL_MAX_BYTES = 400 * 1024;
export const AERIAL_MAX_IN_FLIGHT = 6;
export const AERIAL_CACHE_BYTES = 48 * 1024 * 1024;
export const AERIAL_TIMEOUT_MS = 6_000;
export const AERIAL_CACHE_CONTROL = 'public, max-age=2592000, immutable';
const WEB_MERCATOR_HALF_WORLD = 20037508.342789244;
const USER_AGENT = 'Wind/1.0 (delivery app; small pilot)';
const TILE_PATH = /^\/api\/map\/aerial\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})\.jpg$/;

function validTileIndices(z: number, x: number, y: number): boolean {
  if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y)) return false;
  if (z < AERIAL_MIN_ZOOM || z > AERIAL_MAX_ZOOM) return false;
  const max = 2 ** z;
  return x >= 0 && x < max && y >= 0 && y < max;
}

/** Pure XYZ tile to EPSG:3857 Web Mercator bounding box `[minX, minY, maxX, maxY]`, or null when out of z 15-19 bounds. */
export function tileToWebMercatorBbox(z: number, x: number, y: number): [number, number, number, number] | null {
  if (!validTileIndices(z, x, y)) return null;
  const n = 2 ** z;
  const world = 2 * WEB_MERCATOR_HALF_WORLD;
  const step = world / n;
  const minX = -WEB_MERCATOR_HALF_WORLD + x * step;
  const maxX = minX + step;
  const maxY = WEB_MERCATOR_HALF_WORLD - y * step;
  const minY = maxY - step;
  return [minX, minY, maxX, maxY];
}

/** Pure XYZ tile to WGS84 latitude/longitude bounds. */
export function tileToLatLngBounds(z: number, x: number, y: number): { south: number; west: number; north: number; east: number } | null {
  if (!validTileIndices(z, x, y)) return null;
  const n = 2 ** z;
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const latOf = (row: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
  const north = latOf(y);
  const south = latOf(y + 1);
  return { south, west, north, east };
}

/** True only when the z 15-19 tile intersects Wind's served West Bank area. */
export function tileIntersectsServedArea(z: number, x: number, y: number): boolean {
  const b = tileToLatLngBounds(z, x, y);
  if (!b) return false;
  if (b.east < WEST_BANK_BOX.minLng || b.west > WEST_BANK_BOX.maxLng || b.north < WEST_BANK_BOX.minLat || b.south > WEST_BANK_BOX.maxLat) {
    return false;
  }
  const midLat = (b.south + b.north) / 2;
  const midLng = (b.west + b.east) / 2;
  const probes: Point[] = [
    { latitude: midLat, longitude: midLng },
    { latitude: b.south, longitude: b.west },
    { latitude: b.south, longitude: b.east },
    { latitude: b.north, longitude: b.west },
    { latitude: b.north, longitude: b.east },
  ];
  if (probes.some(p => inWestBankBox(p) && servedCity(p) !== null)) return true;
  return serviceCities.some(c => c.latitude >= b.south && c.latitude <= b.north && c.longitude >= b.west && c.longitude <= b.east);
}

/** Verifies JPEG SOI + marker magic bytes (`FF D8 FF`). */
export function isJpegBytes(buf: Uint8Array): boolean {
  return buf.byteLength >= 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function validateAerialUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\?+$/, '');
  let parsed: URL;
  try { parsed = new URL(trimmed); } catch { throw new Error('invalid_aerial_url'); }
  const loopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) {
    throw new Error('aerial_url_must_be_https');
  }
  if (parsed.username || parsed.password || parsed.hash || parsed.search) throw new Error('invalid_aerial_url');
  return parsed.toString();
}

async function readBoundedBytes(res: Response, maxBytes: number): Promise<Buffer | null> {
  const contentLength = Number(res.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    try { await res.body?.cancel(); } catch { /* ignore */ }
    return null;
  }
  const reader = res.body?.getReader();
  if (!reader) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) return null;
    return Buffer.from(ab);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* ignore */ }
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map(c => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
}

export type AerialHandlerOptions = {
  baseUrl?: string;
  enabled?: () => boolean;
  limitIp?: (req: IncomingMessage) => Promise<unknown>;
  timeoutMs?: number;
  maxBytes?: number;
  maxInFlight?: number;
  maxCacheBytes?: number;
  fetchImpl?: typeof fetch;
};

export function createAerialTileHandler(options: AerialHandlerOptions = {}) {
  const base = validateAerialUrl(options.baseUrl ?? process.env.AERIAL_URL ?? DEFAULT_AERIAL_URL);
  const isEnabled = options.enabled ?? (() => process.env.WIND_AERIAL !== 'off');
  const limitIp = options.limitIp;
  const timeoutMs = options.timeoutMs ?? AERIAL_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? AERIAL_MAX_BYTES;
  const maxInFlight = options.maxInFlight ?? AERIAL_MAX_IN_FLIGHT;
  const maxCacheBytes = options.maxCacheBytes ?? AERIAL_CACHE_BYTES;
  const doFetch = options.fetchImpl ?? fetch;

  const cache = new Map<string, Buffer>();
  let cachedBytes = 0;
  const inFlight = new Map<string, Promise<Buffer | null>>();
  let active = 0;

  const cacheGet = (key: string): Buffer | undefined => {
    const hit = cache.get(key);
    if (!hit) return undefined;
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  };

  const cacheSet = (key: string, bytes: Buffer) => {
    if (bytes.byteLength > maxCacheBytes) return;
    const old = cache.get(key);
    if (old) {
      cachedBytes -= old.byteLength;
      cache.delete(key);
    }
    cache.set(key, bytes);
    cachedBytes += bytes.byteLength;
    while (cachedBytes > maxCacheBytes && cache.size > 0) {
      const oldestKey = cache.keys().next().value!;
      const oldestVal = cache.get(oldestKey)!;
      cache.delete(oldestKey);
      cachedBytes -= oldestVal.byteLength;
    }
  };

  const fetchTile = async (z: number, x: number, y: number): Promise<Buffer | null> => {
    const key = `${z}/${x}/${y}`;
    const cached = cacheGet(key);
    if (cached) return cached;
    const existing = inFlight.get(key);
    if (existing) return existing;
    if (active >= maxInFlight) return null;

    const bbox = tileToWebMercatorBbox(z, x, y);
    if (!bbox) return null;

    const work = (async () => {
      active += 1;
      try {
        const params = new URLSearchParams({
          bbox: bbox.map(n => n.toFixed(3)).join(','),
          bboxSR: '3857',
          imageSR: '3857',
          size: `${AERIAL_TILE_SIZE},${AERIAL_TILE_SIZE}`,
          format: 'jpg',
          f: 'image',
        });
        const res = await doFetch(`${base}?${params.toString()}`, {
          method: 'GET',
          redirect: 'error',
          headers: { 'User-Agent': USER_AGENT, Accept: 'image/jpeg' },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) {
          try { await res.body?.cancel(); } catch { /* ignore */ }
          return null;
        }
        const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
        if (!contentType.startsWith('image/jpeg')) {
          try { await res.body?.cancel(); } catch { /* ignore */ }
          return null;
        }
        const bytes = await readBoundedBytes(res, maxBytes);
        if (!bytes || !isJpegBytes(bytes)) return null;
        cacheSet(key, bytes);
        return bytes;
      } catch {
        return null;
      } finally {
        active -= 1;
      }
    })().finally(() => {
      if (inFlight.get(key) === work) inFlight.delete(key);
    });
    inFlight.set(key, work);
    return work;
  };

  /** Serves `GET /api/map/aerial/{z}/{x}/{y}.jpg`. Returns true if the path matched and was handled. */
  const handle = async (pathname: string, req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const match = TILE_PATH.exec(pathname);
    if (!match) return false;

    if (!isEnabled()) {
      res.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ error: 'not_found' }));
      return true;
    }

    const z = Number(match[1]), x = Number(match[2]), y = Number(match[3]);
    if (!tileIntersectsServedArea(z, x, y)) {
      res.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ error: 'not_found' }));
      return true;
    }

    if (limitIp) await limitIp(req);

    const bytes = await fetchTile(z, x, y);
    if (!bytes) {
      res.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ error: 'not_found' }));
      return true;
    }

    res.writeHead(200, {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(bytes.byteLength),
      'Cache-Control': AERIAL_CACHE_CONTROL,
      'X-Content-Type-Options': 'nosniff',
    }).end(bytes);
    return true;
  };

  return { handle, fetchTile, stats: () => ({ entries: cache.size, cachedBytes }) };
}
