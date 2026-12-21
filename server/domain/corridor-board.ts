// Phase 43: Additive public Corridor Reliability Board API (`GET /api/corridors/reliability`).
// Aggregates live checkpoint reports into zero-PII West Bank intercity corridor health & delay estimates.
// Protected by singleflight 15s TTL snapshot caching (invalidated on road writes) + per-IP rate limit.
import type { IncomingMessage } from 'node:http';
import { isServiceCity, type CityId } from '../../src/model.ts';
import { buildCorridorBoard, type CorridorReliability, type CorridorRoadCheckpoint } from '../../src/corridor-reliability.ts';

type Fail = (status: number, code: string) => never;
type Context = { query: URLSearchParams; req: IncomingMessage };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown> | unknown, isPublic?: boolean) => unknown;

const DEFAULT_CACHE_MS = 15_000;
const PUBLIC_RATE_MAX = 120;
const PUBLIC_RATE_WINDOW_MS = 60_000;

export type CorridorBoardDeps = {
  readRoads: () => Promise<CorridorRoadCheckpoint[]>;
  fail: Fail;
  clientIp: (req: IncomingMessage) => string;
  limit: (key: string, max: number, windowMs: number) => Promise<unknown>;
  freshWindowMinutes?: number;
  cacheMs?: number;
};

export type CorridorBoardHandle = {
  invalidate: () => void;
};

export function registerCorridorBoardRoutes(route: Register, deps: CorridorBoardDeps): CorridorBoardHandle {
  const { readRoads, fail, clientIp, limit, freshWindowMinutes = 120, cacheMs = DEFAULT_CACHE_MS } = deps;
  let cached: { generatedAt: number; corridors: CorridorReliability[] } | null = null;
  let inFlight: Promise<{ generatedAt: number; corridors: CorridorReliability[] }> | null = null;
  let generation = 0;

  const invalidate = () => {
    generation++;
    cached = null;
  };

  const readBoard = async () => {
    const now = Date.now();
    if (cached && now - cached.generatedAt < cacheMs) return cached;
    if (!inFlight) {
      const startGen = generation;
      inFlight = (async () => {
        const checkpoints = await readRoads();
        const snapshot = { generatedAt: Date.now(), corridors: buildCorridorBoard(checkpoints) };
        if (generation === startGen) cached = snapshot;
        return snapshot;
      })().finally(() => { inFlight = null; });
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

  return { invalidate };
}
