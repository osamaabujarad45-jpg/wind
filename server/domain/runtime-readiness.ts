import { createHash } from 'node:crypto';
import type { User } from '../../src/model.ts';
import { readRuntimeConfiguration, runtimeValues } from '../../src/runtime-config.ts';
import type { Persistence } from '../db/persistence.ts';
import { boardingEnabled } from './ride-lifecycle.ts';
import { dispatchEnabled } from './eligibility.ts';
import { readDiagnostics } from '../../src/client-diagnostics.ts';
import type { SqliteOutboxSummary } from './sqlite-outbox.ts';
import type { TelemetrySnapshot } from './telemetry.ts';

/** Every migration the explicit PostgreSQL runner records (server/db/postgres-schema.ts, POSTGRES_SCHEMA_VERSION); 24 was never
 *  issued. A capability is schema-compatible only when every migration up to its own is applied, so a gap below it is reported. */
export const schemaMigrations: readonly number[] = Object.freeze([3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,25,26,27,28,29,
  30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78]);
/** The migration that completes each capability's schema. Payments and operations name their repair migrations (25: COD
 *  remittance columns, 23: approval and cash-resolution columns) because the code writes those columns; their runtime gates
 *  (payments.ts 17, ops.ts 18) only prove the tables exist. */
export const capabilityMigrations = {
  durableCommands: 4, measuredEligibility: 8, activeGps: 10, lockedQuotes: 11,
  nativePush: 12, dispatch: 13, boarding: 14, declaredScope: 15,
  ledger: 16, payments: 25, operations: 23, freightCrew: 28, boardingMetadata: 29,
} as const;
export type RuntimeCapability = keyof typeof capabilityMigrations;
type Register = (method: string, path: string, handler: (ctx: { user: User; body: Record<string, unknown> }) => Promise<unknown>) => unknown;
type RuntimeTelemetry = { snapshot: (now?: number) => TelemetrySnapshot };
type BackupStatus = { configured: boolean; markerFresh: boolean | null; clockSkew?: boolean; lastBackupAt: number | null; ageSeconds: number | null; maxAgeSeconds: number };
type DispatchTelemetry = Record<string, unknown>;
let diagnosticSamples = 0;
let diagnosticDuplicates = 0;
const MAX_SEEN_DIAGNOSTIC_IDS = 1024;
const seenDiagnosticIds = new Set<string>();
const seenDiagnosticOrder: string[] = [];
function rememberDiagnosticId(id: string): boolean {
  if (seenDiagnosticIds.has(id)) return false;
  seenDiagnosticIds.add(id);
  seenDiagnosticOrder.push(id);
  if (seenDiagnosticOrder.length > MAX_SEEN_DIAGNOSTIC_IDS) {
    const oldest = seenDiagnosticOrder.shift();
    if (oldest) seenDiagnosticIds.delete(oldest);
  }
  return true;
}
type DiagnosticCategorySummary = { total: number; ok: number; error: number };
const diagnosticByCategory: Record<string, DiagnosticCategorySummary> = {};
const mapReadyDurations: number[] = [];
const percentile = (values: readonly number[], fraction: number): number | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))] ?? null;
};
export function diagnosticsSummary() {
  const byCategory: Record<string, DiagnosticCategorySummary> = {};
  for (const [category, summary] of Object.entries(diagnosticByCategory)) byCategory[category] = { ...summary };
  return { byCategory, duplicatesDropped: diagnosticDuplicates, mapReadyMs: { count: mapReadyDurations.length, p50: percentile(mapReadyDurations, 0.5), p95: percentile(mapReadyDurations, 0.95) } };
}

export function capabilityState(applied: readonly number[], env: NodeJS.ProcessEnv = process.env, postgres = true) {
  const has = new Set(applied);
  return Object.fromEntries(Object.entries(capabilityMigrations).map(([name, version]) => {
    const missing = schemaMigrations.filter(v => v <= version && !has.has(v));
    const enabled = name === 'dispatch' ? dispatchEnabled(env) : (name === 'boarding' || name === 'boardingMetadata') ? boardingEnabled(env)
      : name === 'activeGps' ? env.NODE_ENV === 'test' && env.WIND_TEST_ACTIVE_GPS === '1' : true;
    return [name, { schemaCompatible: postgres && missing.length === 0, enabled,
      state: !postgres || missing.length ? 'unavailable' : !enabled ? 'disabled' : 'configured',
      // Provider delivery, operating approvals and field health are never inferred from schema/configuration.
      operationalEvidence: 'not_checked', missingMigrations: missing }];
  }));
}

export function clientConfiguration(env: NodeJS.ProcessEnv = process.env, now = Date.now()) {
  const input = env.WIND_CLIENT_CONFIGURATION ? JSON.parse(env.WIND_CLIENT_CONFIGURATION) : {};
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['values', 'mapProviders'].includes(key))) throw new Error('invalid_runtime_configuration');
  const values = runtimeValues(input.values ?? {});
  const mapProviders = input.mapProviders ?? { initialMapProvider: 'baseline', fallbackMapProviders: ['baseline'], missingProviderDefault: 'baseline' };
  const revision = createHash('sha256').update(JSON.stringify({ values, mapProviders })).digest('hex').slice(0, 24);
  return readRuntimeConfiguration({ schemaVersion: 1, revision, issuedAt: now, expiresAt: now + 30 * 60_000, values, mapProviders }, now);
}

/** Forced-upgrade gate: a client that reports a build below WIND_MIN_CLIENT_BUILD gets 426 and shows the update screen. */
export function clientUpdateRequired(sent: string | string[] | undefined, env: NodeJS.ProcessEnv = process.env) {
  // ponytail: no header passes (builds before the forced-upgrade gate, scripts, public pages); only builds that send it can
  // be gated here. Production cash writes have their own gate below (cashClientFenced).
  // A repeated header arrives joined ("10012, 10013"); the first value is what the client sent. Empty or 0 is below any minimum.
  const min = Number(env.WIND_MIN_CLIENT_BUILD || 0), build = Number(typeof sent === 'string' ? sent.split(',')[0].trim() : NaN);
  return Number.isSafeInteger(min) && min > 0 && Number.isSafeInteger(build) && build < min;
}

const CLIENT_UPDATE_EXEMPT_GETS = new Set(['/api/health', '/api/auth/options', '/api/support/thread']);

/** Safe read-only endpoints kept reachable while a client build is below WIND_MIN_CLIENT_BUILD.
 *  All mutations (new jobs, accepts, advances, cash, support posts) stay strictly blocked with 426.
 *  /api/health?clientCheck=... opts back into the gate so clients can probe whether the floor dropped. */
export function clientUpdateExempt(method: string | undefined, pathname: string, query?: URLSearchParams): boolean {
  if (method !== 'GET') return false;
  if (pathname === '/api/health') return !query?.has('clientCheck');
  return CLIENT_UPDATE_EXEMPT_GETS.has(pathname);
}

/** Cashier protocol (Sol R10-H2, Haiku r9 M2): from client build 10105 a pending cash command lives in its own slot and
 *  every positive adjustment says payout or charge. A fresh cash write from an older bundle, or in production from a
 *  bundle that sends no build header at all (builds before the forced-upgrade gate), is refused with 426. Outside
 *  production a request without the header is a script or a test, not a cashier. Digits only (Haiku r10 N2). */
export const cashProtocolBuild = 10105;
/** D-7 (1.1.6): from client build 10106 a captain's app asks for the rider's trip code. An older captain app sends no code for a
 *  ride, so ending one would only count wrong codes until the lock: it is told to update instead (426). As for cash, an omitted
 *  header is a pre-gate bundle in production and a script or test elsewhere (Haiku recheck, PR #117). */
export const tripCodeBuild = 10106;
export function tripCodeClientTooOld(sent: string | string[] | undefined, production: boolean) {
  if (sent === undefined) return production;
  const first = (Array.isArray(sent) ? sent[0] : sent).split(',')[0].trim();
  return !(/^\d{1,9}$/.test(first) && Number(first) >= tripCodeBuild);
}
export function cashClientFenced(sent: string | string[] | undefined, production: boolean) {
  // An omitted header is a pre-gate bundle (production) or a script or test (elsewhere). An explicitly empty one is fenced
  // by this cash gate in every environment; the global gate fences nothing unless WIND_MIN_CLIENT_BUILD is set (Sol R17-L5).
  if (sent === undefined) return production;
  const first = (Array.isArray(sent) ? sent[0] : sent).split(',')[0].trim();
  return !(/^\d{1,9}$/.test(first) && Number(first) >= cashProtocolBuild);
}

export type RuntimeFlagValue = boolean | number | string | readonly string[];
export type RuntimeFlagsPayload = {
  schemaVersion: 1;
  revision: string;
  issuedAt: number;
  expiresAt: number;
  flags: Record<string, RuntimeFlagValue>;
};
const FLAG_KEY_RE = /^[a-z][a-zA-Z0-9_]{0,47}$/;

/** Parse and validate optional WIND_RUNTIME_FLAGS JSON overrides (called eagerly at boot to fail fast). */
export function parseRuntimeFlagOverrides(env: NodeJS.ProcessEnv = process.env): Record<string, RuntimeFlagValue> {
  const out: Record<string, RuntimeFlagValue> = {};
  if (!env.WIND_RUNTIME_FLAGS?.trim()) return out;
  let parsed: unknown;
  try { parsed = JSON.parse(env.WIND_RUNTIME_FLAGS); } catch { throw new Error('invalid_runtime_flags'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid_runtime_flags');
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length > 32) throw new Error('invalid_runtime_flags');
  for (const [key, value] of entries) {
    if (!FLAG_KEY_RE.test(key)) throw new Error('invalid_runtime_flags');
    if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.length <= 64)) {
      out[key] = value;
    } else {
      throw new Error('invalid_runtime_flags');
    }
  }
  return out;
}

/** Phase 5: additive feature/operational flags payload (keeps /api/runtime/configuration vc77 byte-for-byte frozen). */
export function runtimeFlagsSnapshot(
  baseFlags: Record<string, RuntimeFlagValue>,
  env: NodeJS.ProcessEnv = process.env,
  now = Date.now(),
): RuntimeFlagsPayload {
  const merged: Record<string, RuntimeFlagValue> = {};
  for (const key of Object.keys(baseFlags).sort()) {
    if (!FLAG_KEY_RE.test(key)) continue;
    merged[key] = baseFlags[key]!;
  }
  Object.assign(merged, parseRuntimeFlagOverrides(env));
  const canonical: Record<string, RuntimeFlagValue> = {};
  for (const key of Object.keys(merged).sort()) canonical[key] = merged[key]!;
  const revision = createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 24);
  return { schemaVersion: 1, revision, issuedAt: now, expiresAt: now + 5 * 60_000, flags: canonical };
}

/** Additive operator detail; bare legacy /ready remains a storage probe, not a feature activation claim. */
export function registerRuntimeRoutes(route: Register, deps: { db: Persistence; need: (user: User, role: 'admin') => void;
  needActive: (user: User) => void; fail: (status: number, message: string) => never; limit: (key: string, count: number, window: number) => Promise<unknown>;
  telemetry?: RuntimeTelemetry; backupStatus?: () => BackupStatus | Promise<BackupStatus>; dispatchTelemetry?: () => DispatchTelemetry | Promise<DispatchTelemetry>;
  outboxSummary?: () => SqliteOutboxSummary | Promise<SqliteOutboxSummary>;
  runtimeFlags?: () => Record<string, RuntimeFlagValue> | Promise<Record<string, RuntimeFlagValue>> }) {
  // Validate static deployment flag overrides eagerly at startup so malformed config fails boot instead of returning 500s.
  parseRuntimeFlagOverrides(process.env);
  const installed = async () => deps.db.backend === 'postgres'
    ? (await deps.db.all('SELECT version FROM schema_migrations')).map(row => Number(row.version)) : [];
  route('GET', '/api/runtime/configuration', async () => clientConfiguration());
  route('GET', '/api/runtime/flags', async () => runtimeFlagsSnapshot(deps.runtimeFlags ? await deps.runtimeFlags() : { dbBackend: deps.db.backend }));
  route('GET', '/api/runtime/capabilities', async () => {
    const states = capabilityState(await installed(), process.env, deps.db.backend === 'postgres');
    return { schemaVersion: 1, capabilities: Object.fromEntries(Object.entries(states).map(([name, detail]) =>
      [name, { state: detail.state, operationalEvidence: detail.operationalEvidence }])) };
  });
  route('POST', '/api/runtime/diagnostics', async ({ user, body }) => {
    deps.needActive(user);
    await deps.limit(`client_diagnostics:${user.id}`, 30, 10 * 60_000);
    if (body.schemaVersion !== 1 || typeof body.batchId !== 'string' || !/^[a-f0-9-]{36}$/i.test(body.batchId)
      || Object.keys(body).some(key => !['schemaVersion','batchId','events'].includes(key))) deps.fail(400, 'invalid_diagnostics');
    let events;
    try { events = readDiagnostics(body.events); } catch { deps.fail(400, 'invalid_diagnostics'); }
    const uniqueEvents = events!.filter(event => {
      if (rememberDiagnosticId(event.id)) return true;
      diagnosticDuplicates++;
      return false;
    });
    diagnosticSamples += uniqueEvents.length;
    for (const event of uniqueEvents) {
      const summary = diagnosticByCategory[event.category] ?? (diagnosticByCategory[event.category] = { total: 0, ok: 0, error: 0 });
      summary.total++;
      if (event.outcome === 'ok') summary.ok++;
      if (event.outcome === 'error') summary.error++;
      if (event.category === 'map_ready' && event.outcome === 'ok' && Number.isSafeInteger(event.durationMs)) {
        if (mapReadyDurations.length >= 256) mapReadyDurations.shift();
        mapReadyDurations.push(event.durationMs!);
      }
    }
    if (uniqueEvents.length) console.info(JSON.stringify({ category: 'client_diagnostic_sample', events: uniqueEvents }));
    // Acknowledge all valid events (including deduped replays) so clients drain their buffer after a lost reply.
    return { accepted: events!.length, counted: uniqueEvents.length };
  });
  route('GET', '/api/admin/runtime', async ({ user }) => {
    deps.need(user, 'admin');
    const operational = deps.telemetry || deps.backupStatus || deps.dispatchTelemetry;
    const outbox = deps.outboxSummary ? await deps.outboxSummary() : undefined;
    return { schemaVersion: 1, backend: deps.db.backend, configurationRevision: clientConfiguration().revision,
      diagnostics: { scope: 'process_lifetime', sampleCount: diagnosticSamples, duplicatePossible: true, ...diagnosticsSummary() },
      capabilities: capabilityState(await installed(), process.env, deps.db.backend === 'postgres'),
      ...(outbox ? { outbox } : {}),
      ...(operational ? { telemetry: {
        http: deps.telemetry ? deps.telemetry.snapshot() : null,
        backup: deps.backupStatus ? await deps.backupStatus() : null,
        dispatch: deps.dispatchTelemetry ? await deps.dispatchTelemetry() : null,
      } } : {}) };
  });
}
