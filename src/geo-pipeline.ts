// Wave 5 Step 3: Self-Hosted PMTiles / Valhalla Geo Pipeline Config, Validation & Dynamic Checkpoint Costing.
// Pure shared module (client + server, zero external dependencies).
// Fail-closed: baseline OSRM MLD + verified vector tiles stay active unless every manifest and health gate passes.

export type TileSourceKind = 'baseline_vector' | 'self_hosted_pmtiles';
export type RoutingEngineKind = 'osrm_mld' | 'valhalla_dynamic';

export type GeoPoint = { latitude: number; longitude: number };

export type ClosedCheckpointInput = {
  id: string;
  latitude: number;
  longitude: number;
  radiusMeters?: number;
};

export type PmtilesManifest = {
  url: string;
  sha256: string;
  bytes: number;
  minZoom: number;
  maxZoom: number;
  /** [west, south, east, north] WGS84 bounds. */
  bounds: readonly [number, number, number, number];
  /** SYSTEM.md §7 rule 5: Arabic UI renders name:ar without falling back to Latin. */
  arabicLabelsVerified: boolean;
  /** SYSTEM.md §7 rule 6: every referenced style sprite icon loads cleanly. */
  spriteComplete: boolean;
};

export type PmtilesValidationResult =
  | { ok: true; manifest: PmtilesManifest }
  | {
      ok: false;
      code:
        | 'invalid_manifest'
        | 'invalid_url'
        | 'invalid_sha256'
        | 'invalid_size'
        | 'invalid_zoom'
        | 'bounds_out_of_coverage'
        | 'arabic_labels_unverified'
        | 'sprite_incomplete';
    };

export type ValhallaCostingRequest = {
  locations: [
    { lat: number; lon: number; type: 'break' },
    { lat: number; lon: number; type: 'break' },
  ];
  costing: 'auto';
  costing_options: {
    auto: {
      use_ferry: 0;
      use_tolls: 0;
      shortest: false;
    };
  };
  directions_options: {
    units: 'kilometers';
    language: 'ar-PS' | 'en-US';
  };
  alternates: number;
  exclude_polygons?: [number, number][][];
};

export type ValhallaBuildResult =
  | { ok: true; request: ValhallaCostingRequest; excludedCheckpointCount: number }
  | { ok: false; code: 'invalid_origin' | 'invalid_destination' | 'invalid_checkpoint' };

export type GeoStackSelection = {
  tileSource: TileSourceKind;
  routingEngine: RoutingEngineKind;
  pmtilesUrl: string | null;
  valhallaUrl: string | null;
  fallbackReasons: string[];
};

/** Minimum Palestine / West Bank coverage required for any self-hosted PMTiles archive. */
export const WEST_BANK_REQUIRED_BBOX = Object.freeze([34.85, 31.25, 35.6, 32.6] as const);
export const MAX_PMTILES_BYTES = 512 * 1024 * 1024; // 512 MiB cap for regional extract
export const MAX_EXCLUDE_CHECKPOINTS = 32;
export const MIN_CHECKPOINT_RADIUS_M = 50;
export const MAX_CHECKPOINT_RADIUS_M = 500;
export const DEFAULT_CHECKPOINT_RADIUS_M = 150;

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const EARTH_METERS_PER_DEG_LAT = 111_320;

export function isValidGeoPoint(p: unknown): p is GeoPoint {
  if (!p || typeof p !== 'object') return false;
  const { latitude, longitude } = p as Record<string, unknown>;
  return (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

function isSafeEndpointUrl(raw: unknown, requirePmtilesExt: boolean): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const isHttps = parsed.protocol === 'https:';
  const isLoopbackHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]');
  if (!isHttps && !isLoopbackHttp) return null;
  if (parsed.username || parsed.password) return null;
  if (requirePmtilesExt && !parsed.pathname.toLowerCase().endsWith('.pmtiles')) return null;
  return parsed.toString();
}

/** Validate a self-hosted PMTiles manifest against Wind's coverage, integrity, Arabic label, and sprite rules. */
export function validatePmtilesManifest(raw: unknown): PmtilesValidationResult {
  if (!raw || typeof raw !== 'object') return { ok: false, code: 'invalid_manifest' };
  const m = raw as Record<string, unknown>;

  const url = isSafeEndpointUrl(m.url, true);
  if (!url) return { ok: false, code: 'invalid_url' };

  const sha256 = typeof m.sha256 === 'string' ? m.sha256.trim().toLowerCase() : '';
  if (!SHA256_HEX_RE.test(sha256)) return { ok: false, code: 'invalid_sha256' };

  const bytes = m.bytes;
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 1024 || bytes > MAX_PMTILES_BYTES) {
    return { ok: false, code: 'invalid_size' };
  }

  const minZoom = m.minZoom;
  const maxZoom = m.maxZoom;
  if (
    typeof minZoom !== 'number' ||
    typeof maxZoom !== 'number' ||
    !Number.isInteger(minZoom) ||
    !Number.isInteger(maxZoom) ||
    minZoom < 0 ||
    maxZoom > 15 ||
    minZoom > maxZoom ||
    maxZoom < 14
  ) {
    return { ok: false, code: 'invalid_zoom' };
  }

  if (!Array.isArray(m.bounds) || m.bounds.length !== 4 || !m.bounds.every(v => typeof v === 'number' && Number.isFinite(v))) {
    return { ok: false, code: 'bounds_out_of_coverage' };
  }
  const [west, south, east, north] = m.bounds as [number, number, number, number];
  if (west < -180 || east > 180 || south < -90 || north > 90) {
    return { ok: false, code: 'bounds_out_of_coverage' };
  }
  const [reqW, reqS, reqE, reqN] = WEST_BANK_REQUIRED_BBOX;
  if (west >= east || south >= north || west > reqW || south > reqS || east < reqE || north < reqN) {
    return { ok: false, code: 'bounds_out_of_coverage' };
  }

  if (m.arabicLabelsVerified !== true) return { ok: false, code: 'arabic_labels_unverified' };
  if (m.spriteComplete !== true) return { ok: false, code: 'sprite_incomplete' };

  return {
    ok: true,
    manifest: {
      url,
      sha256,
      bytes,
      minZoom,
      maxZoom,
      bounds: [west, south, east, north],
      arabicLabelsVerified: true,
      spriteComplete: true,
    },
  };
}

/**
 * Build a deterministic 6-vertex closed GeoJSON exclusion ring ([lon, lat] pairs) around a closed checkpoint
 * for Valhalla's per-request `exclude_polygons`. Radius is clamped to [50m, 500m].
 */
export function buildCheckpointExclusionRing(
  checkpoint: Pick<ClosedCheckpointInput, 'latitude' | 'longitude' | 'radiusMeters'>,
): [number, number][] | null {
  if (!isValidGeoPoint(checkpoint)) return null;
  const rawRadius = checkpoint.radiusMeters === undefined ? DEFAULT_CHECKPOINT_RADIUS_M : checkpoint.radiusMeters;
  if (typeof rawRadius !== 'number' || !Number.isFinite(rawRadius)) return null;
  const radiusM = Math.max(MIN_CHECKPOINT_RADIUS_M, Math.min(MAX_CHECKPOINT_RADIUS_M, rawRadius));

  const latRad = (checkpoint.latitude * Math.PI) / 180;
  const cosLat = Math.max(0.1, Math.cos(latRad));
  const dLat = radiusM / EARTH_METERS_PER_DEG_LAT;
  const dLon = radiusM / (EARTH_METERS_PER_DEG_LAT * cosLat);

  const ring: [number, number][] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (i * Math.PI) / 3;
    let rawLon = checkpoint.longitude + dLon * Math.cos(angle);
    if (rawLon > 180 || rawLon < -180) {
      rawLon = ((((rawLon + 180) % 360) + 360) % 360) - 180;
    }
    const rawLat = Math.max(-90, Math.min(90, checkpoint.latitude + dLat * Math.sin(angle)));
    const lon = Number(rawLon.toFixed(6));
    const lat = Number(rawLat.toFixed(6));
    ring.push([lon, lat]);
  }
  ring.push([ring[0][0], ring[0][1]]); // GeoJSON closed linear ring
  return ring;
}

/**
 * Build a Valhalla `/route` costing request with dynamic `exclude_polygons` for closed West Bank checkpoints.
 */
export function buildValhallaCostingRequest(
  origin: GeoPoint,
  destination: GeoPoint,
  closedCheckpoints: readonly ClosedCheckpointInput[] = [],
  options: { lang?: 'ar' | 'en'; alternates?: number } = {},
): ValhallaBuildResult {
  if (!isValidGeoPoint(origin)) return { ok: false, code: 'invalid_origin' };
  if (!isValidGeoPoint(destination)) return { ok: false, code: 'invalid_destination' };

  const polygons: [number, number][][] = [];
  const list = Array.isArray(closedCheckpoints) ? closedCheckpoints.slice(0, MAX_EXCLUDE_CHECKPOINTS) : [];
  for (const cp of list) {
    const ring = buildCheckpointExclusionRing(cp);
    if (!ring) return { ok: false, code: 'invalid_checkpoint' };
    polygons.push(ring);
  }

  const rawAlternates = options.alternates ?? 2;
  const alternates = Number.isInteger(rawAlternates) ? Math.max(0, Math.min(3, rawAlternates)) : 2;

  const request: ValhallaCostingRequest = {
    locations: [
      { lat: origin.latitude, lon: origin.longitude, type: 'break' },
      { lat: destination.latitude, lon: destination.longitude, type: 'break' },
    ],
    costing: 'auto',
    costing_options: {
      auto: {
        use_ferry: 0,
        use_tolls: 0,
        shortest: false,
      },
    },
    directions_options: {
      units: 'kilometers',
      language: options.lang === 'en' ? 'en-US' : 'ar-PS',
    },
    alternates,
    ...(polygons.length > 0 && { exclude_polygons: polygons }),
  };

  return { ok: true, request, excludedCheckpointCount: polygons.length };
}

/**
 * Fail-closed geo stack selector: keeps baseline OSRM MLD and baseline vector tiles unless
 * opt-in flags, manifest validation, and live health checks all succeed.
 */
export function selectGeoStack(input: {
  preferPmtiles?: boolean;
  pmtilesManifest?: unknown;
  pmtilesReachable?: boolean;
  preferValhalla?: boolean;
  valhallaUrl?: unknown;
  valhallaHealthy?: boolean;
}): GeoStackSelection {
  const fallbackReasons: string[] = [];

  let tileSource: TileSourceKind = 'baseline_vector';
  let pmtilesUrl: string | null = null;
  if (input.preferPmtiles) {
    const validated = validatePmtilesManifest(input.pmtilesManifest);
    if (!validated.ok) {
      fallbackReasons.push(`pmtiles:${validated.code}`);
    } else if (input.pmtilesReachable !== true) {
      fallbackReasons.push('pmtiles:unreachable');
    } else {
      tileSource = 'self_hosted_pmtiles';
      pmtilesUrl = validated.manifest.url;
    }
  }

  let routingEngine: RoutingEngineKind = 'osrm_mld';
  let valhallaUrl: string | null = null;
  if (input.preferValhalla) {
    const safeUrl = isSafeEndpointUrl(input.valhallaUrl, false);
    if (!safeUrl) {
      fallbackReasons.push('valhalla:invalid_url');
    } else if (input.valhallaHealthy !== true) {
      fallbackReasons.push('valhalla:unhealthy');
    } else {
      routingEngine = 'valhalla_dynamic';
      valhallaUrl = safeUrl;
    }
  }

  return { tileSource, routingEngine, pmtilesUrl, valhallaUrl, fallbackReasons };
}
