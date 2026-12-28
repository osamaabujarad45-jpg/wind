// Phase 43: Additive public Corridor Reliability Board API (`GET /api/corridors/reliability`).
// Aggregates live checkpoint reports into zero-PII West Bank intercity corridor health & delay estimates.
// Protected by singleflight 15s TTL snapshot caching (invalidated on road writes) + per-IP rate limit.
import type { IncomingMessage } from 'node:http';
import { isServiceCity, type CityId } from '../../src/model.ts';
import { buildCorridorBoard, WEST_BANK_CORRIDORS, type CorridorReliability, type CorridorRoadCheckpoint, type CorridorRoadGeometry } from '../../src/corridor-reliability.ts';

type Fail = (status: number, code: string) => never;
type Context = { query: URLSearchParams; req: IncomingMessage };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown> | unknown, isPublic?: boolean) => unknown;

const DEFAULT_CACHE_MS = 15_000;
const PUBLIC_RATE_MAX = 120;
const PUBLIC_RATE_WINDOW_MS = 60_000;

export type CorridorBoardDeps = {
  readRoads: () => Promise<CorridorRoadCheckpoint[]>;
  /** The road people normally take between two towns. Absent without a router. */
  usualRoad?: (from: CityId, to: CityId) => Promise<readonly [number, number][]>;
  /** Metres within which a checkpoint is on a road, the same as for routing. */
  radius?: () => number;
  fail: Fail;
  clientIp: (req: IncomingMessage) => string;
  limit: (key: string, max: number, windowMs: number) => Promise<unknown>;
  freshWindowMinutes?: number;
  cacheMs?: number;
};

export type CorridorBoardHandle = {
  invalidate: () => void;
  loadRoads: () => Promise<void>;
};

const ROADS_KEEP_MS = 6 * 60 * 60_000;
const ROADS_RETRY_MS = 60_000;
/** Keeps each corridor's usual road. One router call at a time, so riders' own routes are never crowded out. A failed
 * refresh keeps the old line, and a router that is down is asked again once a minute with one call. */
export function usualRoads(find: NonNullable<CorridorBoardDeps['usualRoad']>, changed: () => void, now = Date.now) {
  const lines = new Map<string, readonly [number, number][]>(), loadedAt = new Map<string, number>();
  let nextAt = 0, running: Promise<void> | null = null;
  const sweep = async () => {
    let missing = false, loaded = false;
    for (const [from, to] of WEST_BANK_CORRIDORS) {
      const key = `${from}:${to}`;
      if (now() - (loadedAt.get(key) ?? -Infinity) < ROADS_KEEP_MS) continue;
      try {
        lines.set(key, await find(from, to));
        loadedAt.set(key, now());
        loaded = true;
      } catch (error) {
        missing = true;
        if ((error as { status?: number } | null)?.status !== 404) break; // the router, not this road
      }
    }
    nextAt = missing ? now() + ROADS_RETRY_MS : Math.min(...loadedAt.values()) + ROADS_KEEP_MS; // the oldest line is due first
    if (loaded) changed();
  };
  const refresh = () => {
    if (!running && now() >= nextAt) running = sweep().finally(() => { running = null; });
    return running ?? Promise.resolve();
  };
  return { lines: lines as CorridorRoadGeometry, refresh };
}

export function registerCorridorBoardRoutes(route: Register, deps: CorridorBoardDeps): CorridorBoardHandle {
  const { readRoads, fail, clientIp, limit, freshWindowMinutes = 120, cacheMs = DEFAULT_CACHE_MS } = deps;
  let cached: { generatedAt: number; corridors: CorridorReliability[] } | null = null;
  let inFlight: Promise<{ generatedAt: number; corridors: CorridorReliability[] }> | null = null;
  let generation = 0;

  const invalidate = () => {
    generation++;
    cached = null;
    inFlight = null;
  };

  const usual = deps.usualRoad && usualRoads(deps.usualRoad, invalidate);

  const readBoard = async () => {
    void usual?.refresh(); // in the background: a reader never waits for the router
    const now = Date.now();
    if (cached && now - cached.generatedAt < cacheMs) return cached;
    if (!inFlight) {
      const startGen = generation;
      const current = (async () => {
        const checkpoints = await readRoads();
        const snapshot = { generatedAt: Date.now(), corridors: buildCorridorBoard(checkpoints, undefined, usual?.lines, deps.radius?.()) };
        if (generation === startGen) cached = snapshot;
        return snapshot;
      })().finally(() => { if (inFlight === current) inFlight = null; });
      inFlight = current;
    }
    return inFlight;
  };

  route('GET', '/api/corridors/reliability', async ({ query, req }) => {
    await limit(`corridors:${clientIp(req)}`, PUBLIC_RATE_MAX, PUBLIC_RATE_WINDOW_MS);
    const rawFrom = (query.get('from') ?? '').trim();
    const rawTo = (query.get('to') ?? '').trim();
    if (rawFrom && !isServiceCity(rawFrom)) return fail(400, 'invalid_city');
    if (rawTo && !isServiceCity(rawTo)) return fail(400, 'invalid_city');

    const snapshot = await readBoard();
    let corridors = snapshot.corridors;
    if (rawFrom && rawTo) {
      const from = rawFrom as CityId;
      const to = rawTo as CityId;
      corridors = corridors.filter(c => (c.from === from && c.to === to) || (c.from === to && c.to === from));
    } else if (rawFrom) {
      const from = rawFrom as CityId;
      corridors = corridors.filter(c => c.from === from || c.to === from);
    } else if (rawTo) {
      const to = rawTo as CityId;
      corridors = corridors.filter(c => c.from === to || c.to === to);
    }

    return {
      generatedAt: snapshot.generatedAt,
      freshWindowMinutes,
      corridors,
    };
  }, true);

  return { invalidate, loadRoads: async () => { await usual?.refresh(); } };
}
