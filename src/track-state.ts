import { newerFix, publicFixAgeMs, publicFixClock, retainedPublicFix } from './location-state';
import type { CityId, OrderStatus, Service, Vehicle } from './model';
import { isLiveWatchableStatus } from './order-live-state';
import type { TrackShopState } from './track-shop';

export type Tracking = {
  orderCode: string;
  status: OrderStatus;
  service: Service;
  pickupCity: CityId;
  dropoffCity: CityId;
  updatedAt: number;
  scheduledFor?: number | null;
  driverTrackingEnded?: true;
  shopState?: TrackShopState;
  driver: { firstName: string; vehicle: Vehicle | null; ref: string } | null;
  driverLocation: { latitude: number; longitude: number; updatedAt: number; ageSeconds?: number; heading?: number | null } | null;
};

export type TrackFix = NonNullable<Tracking['driverLocation']>;
export type KeptFix = { assignment: string | null; fix?: TrackFix; clock?: ReturnType<typeof publicFixClock> };
export type TrackLive = { value?: TrackFix | null; driverChanged: boolean; revoked?: boolean; orderChangeSeq: number };

export const normalizeTrackToken = (token?: string) => {
  const normalized = (token ?? '').trim().toLowerCase();
  return { normalized, valid: /^[a-f0-9]{64}$/.test(normalized) };
};

export const trackSnapshotPath = (input: { normalized: string; valid: boolean; revokedToken: string | null }) => {
  if (!input.valid) return null;
  if (input.revokedToken === input.normalized) return null;
  return `/track/${input.normalized}`;
};

export const nextTrackRevocation = (input: {
  normalized: string; revokedToken: string | null;
  error?: string | null; liveRevoked?: boolean; etaError?: string | null;
}) => {
  const anyRevoked = input.error === 'not_found' || !!input.liveRevoked || input.etaError === 'not_found';
  const nextRevokedToken = anyRevoked ? input.normalized : input.revokedToken;
  const ended = anyRevoked || nextRevokedToken === input.normalized;
  return { anyRevoked, nextRevokedToken, ended };
};

export const trackLivePath = (input: { normalized: string; polled: Tracking | undefined; active: boolean }) => {
  if (!input.active) return null;
  if (!input.polled) return null;
  if (!isLiveWatchableStatus(input.polled.status)) return null;
  const base = `/track/${input.normalized}/live`;
  return input.polled.driver ? `${base}?driver=${input.polled.driver.ref}` : base;
};

export const trackEtaPath = (input: {
  normalized: string; polled: Tracking | undefined;
  shown: TrackFix | null; assignment: string | null; driverChanged: boolean;
}) => {
  if (!input.shown) return null;
  if (!input.assignment) return null;
  if (!input.polled) return null;
  if (input.driverChanged) return null;
  return `/track/${input.normalized}/eta?journeyProtocol=1&driver=${encodeURIComponent(input.assignment)}&status=${encodeURIComponent(input.polled.status)}`;
};

const pickFreshFix = (input: { polled: Tracking; live: TrackLive }) =>
  input.live.value === undefined ? input.polled.driverLocation : newerFix(input.live.value, input.polled.driverLocation);

export function resolveTrackDriver(input: { revoked: boolean; polled: Tracking | undefined; live: TrackLive }) {
  if (input.revoked) return { fresh: null, assignment: null };
  if (!input.polled) return { fresh: null, assignment: null };
  return { fresh: pickFreshFix({ polled: input.polled, live: input.live }), assignment: input.polled.driver?.ref ?? null };
}

const driverLocationOverride = (input: { driverChanged: boolean; shown: TrackFix | null }) =>
  input.driverChanged ? { driver: null, driverLocation: null } : { driverLocation: input.shown };

export function resolveTrackData(input: { revoked: boolean; polled: Tracking | undefined; driverChanged: boolean; shown: TrackFix | null }) {
  if (input.revoked) return undefined;
  if (!input.polled) return undefined;
  return { ...input.polled, ...driverLocationOverride(input) };
}

const keptCandidate = (input: { kept: KeptFix | undefined; keptMatches: boolean }) =>
  input.keptMatches ? input.kept?.fix ?? null : null;

export function resolveTrackSample(opts: {
  revoked: boolean;
  polled: Tracking | undefined;
  live: TrackLive;
  kept: KeptFix | undefined;
  now: number;
  monotonic: number;
}) {
  const { fresh, assignment } = resolveTrackDriver(opts);
  const keptMatches = !opts.revoked && opts.kept?.assignment === assignment;
  const candidate = fresh ?? keptCandidate({ kept: opts.kept, keptMatches });
  const fixClock = keptMatches ? opts.kept?.clock : undefined;
  const fixAge = candidate ? publicFixAgeMs(candidate, opts.now, fixClock, opts.monotonic) : Infinity;
  const shown = retainedPublicFix(candidate, opts.now, fixClock, opts.monotonic);
  const data = resolveTrackData({ revoked: opts.revoked, polled: opts.polled, driverChanged: opts.live.driverChanged, shown });
  return { fresh, assignment, candidate, fixClock, fixAge, shown, data };
}

const sameKeptFix = (kept: KeptFix | undefined, fresh: TrackFix | null | undefined) => {
  if (!fresh) return true;
  return fresh.updatedAt === kept?.fix?.updatedAt;
};

const clearKeptFix = (kept: KeptFix | undefined) =>
  kept === undefined ? { changed: false, value: kept } : { changed: true, value: undefined };

export function nextKeptFix(input: {
  kept: KeptFix | undefined; valid: boolean; revoked: boolean;
  assignment: string | null; fresh: TrackFix | null | undefined;
}) {
  if (input.revoked) return clearKeptFix(input.kept);
  if (!input.valid) return clearKeptFix(input.kept);
  if (input.assignment !== input.kept?.assignment) {
    return { changed: true, value: { assignment: input.assignment, fix: input.fresh ?? undefined } };
  }
  if (sameKeptFix(input.kept, input.fresh)) return { changed: false, value: input.kept };
  return { changed: true, value: { assignment: input.assignment, fix: input.fresh! } };
}
