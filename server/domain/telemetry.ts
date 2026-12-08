const API_PREFIX = '/api/';
const percentile = (values: readonly number[], fraction: number): number | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1));
  return Math.round(sorted[index]! * 100) / 100;
};

const pathSegments = (pathname: string) => pathname.split('?')[0]!.replace(/\/+/g, '/').replace(/\/$/, '').split('/').filter(Boolean);
// Any segment in a dynamic position is treated as an identifier. The explicit patterns document
// common forms while the fallback prevents arbitrary phones, order references, or tokens entering keys.
const dynamic = (segment: string | undefined) => !!segment;

/** Maps an API path to a bounded, PII-free route key. */
export function normalizeRouteGroup(pathname: string): string {
  const segments = pathSegments(pathname);
  if (segments[0] !== 'api') return '/other';
  const root = segments[1];
  if (!root) return '/api/other';
  if (root === 'admin') return '/api/admin/*';
  if (root === 'orders' || root === 'jobs' || root === 'offers') {
    if (!dynamic(segments[2])) return `/api/${root}`;
    const suffix = segments[3] === 'live' && root === 'orders' ? '/live' : '';
    return `/api/${root}/:id${suffix}`;
  }
  if (root === 'track') {
    if (!dynamic(segments[2])) return '/api/track';
    const suffix = segments[3] === 'live' ? '/live' : segments[3] === 'eta' ? '/eta' : '';
    return `/api/track/:token${suffix}`;
  }
  if (root === 'places' && segments[2] === 'suggest') return '/api/places/suggest';
  const staticRoutes = new Set(['health', 'ready', 'route', 'price', 'runtime', 'auth', 'me', 'config', 'settings', 'stats']);
  if (staticRoutes.has(root)) return `/api/${root}`;
  return '/api/other';
}

/** Long-poll endpoints are counted but excluded from ordinary latency quantiles. */
export function isLongPollRoute(pathname: string): boolean {
  const segments = pathSegments(pathname);
  return segments[0] === 'api' && ((segments[1] === 'orders' && dynamic(segments[2]) && segments[3] === 'live')
    || (segments[1] === 'track' && dynamic(segments[2]) && segments[3] === 'live'));
}

type Sample = { pathname: string; status: number; durationMs: number };
type RouteBucket = { count: number; error5xx: number; samples: number[]; next: number; size: number };
export type TelemetrySnapshot = {
  scope: 'process_lifetime';
  uptimeSeconds: number;
  totalRequests: number;
  longPollCount: number;
  status2xx: number;
  status4xx: number;
  status5xx: number;
  errorRate5xx: number;
  latencySamples: number;
  latencyMs: { p50: number; p95: number; p99: number; max: number } | null;
  byRoute: Record<string, { count: number; error5xx: number; p95Ms: number | null }>;
};

export class OperationalTelemetry {
  private readonly maxSamples: number;
  private readonly maxRoutes: number;
  private readonly startedAt = Date.now();
  private readonly durations: number[];
  private durationNext = 0;
  private durationSize = 0;
  private readonly routes = new Map<string, RouteBucket>();
  private totalRequests = 0;
  private longPollCount = 0;
  private status2xx = 0;
  private status4xx = 0;
  private status5xx = 0;

  constructor({ maxSamples = 512, maxRoutes = 64 }: { maxSamples?: number; maxRoutes?: number } = {}) {
    this.maxSamples = Number.isSafeInteger(maxSamples) && maxSamples > 0 ? maxSamples : 512;
    this.maxRoutes = Number.isSafeInteger(maxRoutes) && maxRoutes > 0 ? maxRoutes : 64;
    this.durations = new Array(this.maxSamples);
  }

  record({ pathname, status, durationMs }: Sample): void {
    if (!pathname.startsWith(API_PREFIX) || !Number.isFinite(durationMs) || durationMs < 0) return;
    this.totalRequests++;
    if (status >= 200 && status < 300) this.status2xx++;
    else if (status >= 400 && status < 500) this.status4xx++;
    else if (status >= 500 && status < 600) this.status5xx++;
    const longPoll = isLongPollRoute(pathname);
    if (longPoll) this.longPollCount++;
    let route = normalizeRouteGroup(pathname);
    let bucket = this.routes.get(route);
    if (!bucket) {
      if (this.routes.size >= this.maxRoutes) {
        route = 'other';
        bucket = this.routes.get(route);
        if (!bucket) {
          const first = this.routes.keys().next().value as string | undefined;
          if (first) this.routes.delete(first);
        }
      }
      if (!bucket) {
        bucket = { count: 0, error5xx: 0, samples: new Array(this.maxSamples), next: 0, size: 0 };
        this.routes.set(route, bucket);
      }
    }
    bucket.count++;
    if (status >= 500 && status < 600) bucket.error5xx++;
    if (!longPoll) {
      this.durations[this.durationNext] = durationMs;
      this.durationNext = (this.durationNext + 1) % this.maxSamples;
      this.durationSize = Math.min(this.maxSamples, this.durationSize + 1);
      bucket.samples[bucket.next] = durationMs;
      bucket.next = (bucket.next + 1) % this.maxSamples;
      bucket.size = Math.min(this.maxSamples, bucket.size + 1);
    }
  }

  snapshot(now = Date.now()): TelemetrySnapshot {
    const durations = this.durations.slice(0, this.durationSize).filter(value => Number.isFinite(value));
    const byRoute: TelemetrySnapshot['byRoute'] = {};
    for (const [route, bucket] of this.routes) {
      byRoute[route] = { count: bucket.count, error5xx: bucket.error5xx,
        p95Ms: percentile(bucket.samples.slice(0, bucket.size).filter(value => Number.isFinite(value)), 0.95) };
    }
    const latency = durations.length ? {
      p50: percentile(durations, 0.5)!, p95: percentile(durations, 0.95)!, p99: percentile(durations, 0.99)!, max: Math.round(Math.max(...durations) * 100) / 100,
    } : null;
    return { scope: 'process_lifetime', uptimeSeconds: Math.max(0, Math.floor((now - this.startedAt) / 1000)),
      totalRequests: this.totalRequests, longPollCount: this.longPollCount,
      status2xx: this.status2xx, status4xx: this.status4xx, status5xx: this.status5xx,
      errorRate5xx: this.totalRequests ? this.status5xx / this.totalRequests : 0,
      latencySamples: durations.length, latencyMs: latency, byRoute };
  }
}
