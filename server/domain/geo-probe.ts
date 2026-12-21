// Wave 6 Step 3: Admin-only fail-closed geo pipeline status probe (PMTiles + Valhalla evaluation readiness).
// Reports active tileSource/routingEngine, OSRM configuration, and closed-checkpoint Valhalla exclusion readiness
// without making outbound network requests or leaking internal URLs/credentials.
import {
  buildValhallaCostingRequest,
  MAX_EXCLUDE_CHECKPOINTS,
  selectGeoStack,
  type ClosedCheckpointInput,
} from '../../src/geo-pipeline.ts';

type Actor = { id: number; role: string; status: string };
type Context = { user: Actor };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown> | unknown, isPublic?: boolean) => unknown;

type RoadEntry = {
  id?: string | number;
  status?: string | null;
  point?: { latitude?: number; longitude?: number } | null;
  lat?: number | null;
  lng?: number | null;
};

export type GeoPipelineProbeDeps = {
  readRoads: () => Promise<RoadEntry[]> | RoadEntry[];
  need: (user: Actor, ...roles: string[]) => void;
  limit: (key: string, max: number, windowMs: number) => Promise<unknown>;
  osrmUrl: () => string | null | undefined;
};

const RAMALLAH_SAMPLE = { latitude: 31.9038, longitude: 35.2034 };
const NABLUS_SAMPLE = { latitude: 32.2211, longitude: 35.2544 };

function closedCheckpointsFromRoads(roads: readonly RoadEntry[]): ClosedCheckpointInput[] {
  const closed: ClosedCheckpointInput[] = [];
  for (const r of roads) {
    if (r?.status !== 'closed') continue;
    const lat = typeof r.point?.latitude === 'number' ? r.point.latitude : r.lat;
    const lng = typeof r.point?.longitude === 'number' ? r.point.longitude : r.lng;
    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    closed.push({ id: String(r.id ?? closed.length + 1), latitude: lat, longitude: lng });
  }
  return closed;
}

export function registerGeoPipelineRoutes(route: Register, deps: GeoPipelineProbeDeps) {
  route('GET', '/api/admin/geo/pipeline', async ({ user }) => {
    deps.need(user, 'admin');
    await deps.limit(`admin-geo-pipeline:${user.id}`, 60, 60_000);

    const preferPmtiles = process.env.WIND_PREFER_PMTILES === '1';
    const preferValhalla = process.env.WIND_PREFER_VALHALLA === '1';
    let parsedManifest: unknown = null;
    if (process.env.WIND_PMTILES_MANIFEST_JSON) {
      try {
        parsedManifest = JSON.parse(process.env.WIND_PMTILES_MANIFEST_JSON);
      } catch {
        parsedManifest = null;
      }
    }

    // Fail-closed: opt-in cutover requires verified live probes; this read-only endpoint never performs outbound SSRF.
    const stack = selectGeoStack({
      preferPmtiles,
      pmtilesManifest: parsedManifest,
      pmtilesReachable: false,
      preferValhalla,
      valhallaUrl: process.env.WIND_VALHALLA_URL,
      valhallaHealthy: false,
    });

    const roads = await deps.readRoads();
    const closed = closedCheckpointsFromRoads(Array.isArray(roads) ? roads : []);
    const built = buildValhallaCostingRequest(RAMALLAH_SAMPLE, NABLUS_SAMPLE, closed, { lang: 'ar', alternates: 2 });

    return {
      tileSource: stack.tileSource,
      routingEngine: stack.routingEngine,
      osrmConfigured: Boolean(deps.osrmUrl()?.trim()),
      preferPmtiles,
      preferValhalla,
      fallbackReasons: stack.fallbackReasons,
      activeClosedCheckpoints: closed.length,
      valhallaReadyExcludedCount: built.ok ? built.excludedCheckpointCount : 0,
      maxExcludeCheckpoints: MAX_EXCLUDE_CHECKPOINTS,
    };
  });
}
