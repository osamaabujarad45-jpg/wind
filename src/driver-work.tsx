import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import * as Location from 'expo-location';
import { api, ApiError, apiSessionRevision, errorCode } from './api';
import { activeStatuses, type Order } from './model';
import { serverNow } from './api-clock';
import { useSession } from './session';
import { activeGpsTestEnabled, backgroundLocationDiagnostics, backgroundLocationEnabled, backgroundLocationState, deliverForegroundDriverFix, startBackgroundLocation, stopBackgroundLocation } from './background-location';
import { MIN_GAP, clockProblem, fixAge, locationCadence, movingHeading, type LocationProblem, type TrackingReceipt } from './location-delivery';
import { driverLocationDiagnostics, sameDiagnostics, type DriverLocationDiagnostics } from './driver-location-diagnostics';
import { deliverPresenceFix, startPresence, stopPresence, subscribePresence, subscribePresenceError, suspendPresence } from './driver-presence-runtime';
import type { PresenceState } from './driver-presence';
import { requestBackgroundTracking, type BackgroundResult } from './background-permission';
import { createPresenceStartGuard } from './presence-start-guard';
import { keepScreenOn } from './keep-screen-on';
import { createLocationWebClock } from './location-web-clock';
import { boundedPermission } from './location-permission-timeout';

function toAcceptedPosition(fix: Location.LocationObject | null) {
  if (!fix) return;
  const age = fixAge(fix.timestamp);
  if (age == null) return;
  const { latitude, longitude, accuracy } = fix.coords;
  if (accuracy == null) return;
  return { latitude, longitude, accuracy, at: serverNow() - age }; // the server compares it with its own clock
}

/** A single foreground fix after the captain has granted tracking permission. */
export async function acceptPosition(service: Order['service']) {
  if (service !== 'parcel' && service !== 'freight') return;
  const fix = await boundedPermission(() => Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), 4_000).catch(() => null);
  return toAcceptedPosition(fix);
}

type Tracking = 'idle' | 'off' | 'starting' | 'sharing';
type ForegroundPermission = NonNullable<Work['permission']>;
type PermissionResult = { actor: number; revision: number; value: ForegroundPermission };
type ServicesResult = { actor: number; revision: number; enabled: boolean };
type PresenceResult = { actor: number | null; revision: number; state: PresenceState | 'permission_denied' };
type BgResult = { actor: number | null; granted: boolean } | null;
type WebReceipt = { actor: number; orderId: number; session: number; receipt: TrackingReceipt };
type TrackingResult = {
  actor: number;
  orderId: number;
  value: Exclude<Tracking, 'idle'>;
  diagnostics?: DriverLocationDiagnostics;
  revision?: number;
  session?: number;
};
type Lifecycle = { active: boolean; revision: number };
type RefBox<T> = { current: T };
type StateSetter<T> = (value: T | ((previous: T) => T)) => void;
type Work = { order: Order | null; orders: Order[]; known: boolean; error?: string; tracking: Tracking; diagnostics: DriverLocationDiagnostics; reload: () => Promise<void>; update: (order: Order) => void;
  permission: ReturnType<typeof Location.useForegroundPermissions>[0]; requestPermission: ReturnType<typeof Location.useForegroundPermissions>[1]; prepareTracking: () => Promise<boolean>;
  presenceState: PresenceState | 'permission_denied'; presencePending:boolean; presenceError?:string|ApiError; presenceConsentAccepted:boolean;
  enablePresence:()=>Promise<void>; disablePresence:()=>Promise<void>; backgroundGranted: boolean | null; requestBackgroundTracking:()=>Promise<BackgroundResult> };
const Context = createContext<Work | null>(null);
type WorkResult = { actor: number; revision: number; orders: Order[]; error?: string };
type WorkScope = { actor: number; revision: number };
const EMPTY_ORDERS: Order[] = [];
const sameOrders = (a: Order[], b: Order[]) =>
  a === b || (a.length === b.length && (a.length === 0 || JSON.stringify(a) === JSON.stringify(b)));
const samePermission = (a: ForegroundPermission | undefined, b: ForegroundPermission) =>
  a !== undefined && a.granted === b.granted && a.status === b.status && a.canAskAgain === b.canAskAgain && a.expires === b.expires;

const isMineActive = (order: Order, actor: number) => order.driverId === actor && activeStatuses.includes(order.status);
const isPresenceLive = (state: PresenceState | 'permission_denied') => ['stale', 'online', 'reconnecting'].includes(state);
const isPresenceActive = (state: PresenceState | 'permission_denied') => state === 'starting' || isPresenceLive(state);
const sameScope = (entry: WorkScope | undefined, actor: number | null, revision: number) =>
  entry !== undefined && entry.actor === actor && entry.revision === revision;

function samePermissionResult(previous: PermissionResult | undefined, next: PermissionResult): boolean {
  if (!sameScope(previous, next.actor, next.revision)) return false;
  return samePermission(previous?.value, next.value);
}

function sameServicesResult(previous: ServicesResult | undefined, next: ServicesResult): boolean {
  if (!sameScope(previous, next.actor, next.revision)) return false;
  return previous?.enabled === next.enabled;
}

function samePresenceResult(previous: PresenceResult | undefined, next: PresenceResult): boolean {
  if (!previous) return false;
  if (previous.actor !== next.actor) return false;
  if (previous.revision !== next.revision) return false;
  return previous.state === next.state;
}

function sameTrackingResult(
  previous: TrackingResult | undefined,
  next: TrackingResult & { diagnostics: DriverLocationDiagnostics },
): boolean {
  if (!previous) return false;
  if (previous.actor !== next.actor || previous.orderId !== next.orderId) return false;
  if (previous.value !== next.value || previous.revision !== next.revision) return false;
  if (previous.session !== next.session) return false;
  return sameDiagnostics(previous.diagnostics, next.diagnostics);
}

function sameOffTrackingResult(previous: TrackingResult | undefined, actor: number, orderId: number): boolean {
  if (!previous) return false;
  if (previous.actor !== actor || previous.orderId !== orderId) return false;
  return previous.value === 'off';
}

function sameManagedOffResult(previous: TrackingResult | undefined, actor: number, orderId: number): boolean {
  return sameOffTrackingResult(previous, actor, orderId) && previous?.diagnostics === undefined;
}

function sameBgResult(previous: BgResult, actor: number, granted: boolean): boolean {
  if (!previous) return false;
  return previous.actor === actor && previous.granted === granted;
}

function updateOrdersSuccess(previous: WorkResult | undefined, scope: WorkScope, orders: Order[]): WorkResult {
  const unchanged = sameScope(previous, scope.actor, scope.revision) && previous?.error === undefined;
  if (unchanged && previous && sameOrders(previous.orders, orders)) return previous;
  return { actor: scope.actor, revision: scope.revision, orders };
}

function updateOrdersError(previous: WorkResult | undefined, scope: WorkScope, code: string): WorkResult {
  const orders = previous?.actor === scope.actor ? previous.orders : EMPTY_ORDERS;
  const unchanged = sameScope(previous, scope.actor, scope.revision) && previous?.error === code;
  if (unchanged && previous && previous.orders === orders) return previous;
  return { actor: scope.actor, revision: scope.revision, orders, error: code };
}

function resolvePresenceState(result: PresenceResult | undefined, actor: number | null, revision: number): PresenceState | 'permission_denied' {
  if (result?.actor !== actor) return 'offline';
  if (result.revision !== revision && isPresenceLive(result.state)) return 'reconnecting';
  return result.state;
}

function resolveTrackingState(
  hasOrder: boolean,
  canShare: boolean,
  saved: Exclude<Tracking, 'idle'> | undefined,
  hasProblem: boolean,
): Tracking {
  if (!hasOrder) return 'idle';
  if (!canShare) return 'off';
  if (saved === 'sharing' && hasProblem) return 'starting'; // the last good place may be under a minute old, but nothing is being shared now
  return saved ?? 'starting';
}

function resolveDiagnostics(
  result: TrackingResult | undefined,
  actor: number | null,
  orderId: number | undefined,
  fallback: DriverLocationDiagnostics,
): DriverLocationDiagnostics {
  if (!result?.diagnostics) return fallback;
  if (result.actor !== actor || result.orderId !== orderId) return fallback;
  return result.diagnostics;
}

function isDiagnosticsFresh(
  result: TrackingResult | undefined,
  revision: number,
  canShare: boolean,
): boolean {
  if (!canShare || !result) return false;
  return result.revision === revision && result.session === apiSessionRevision();
}

function activeOrderIdsKey(orders: Order[]): string {
  if (!activeGpsTestEnabled) return '';
  return orders.map(value => value.id).sort((a, b) => a - b).join(',');
}

function parseOrderIds(activeOrderKey: string): number[] | undefined {
  return activeGpsTestEnabled ? activeOrderKey.split(',').map(Number) : undefined;
}

function applyOrderUpdate(previous: WorkResult | undefined, actor: number, revision: number, order: Order): WorkResult | undefined {
  const mine = isMineActive(order, actor);
  const prior = previous?.actor === actor ? previous.orders : EMPTY_ORDERS;
  if (!mine && !prior.some(o => o.id === order.id)) return previous;
  const base = mine && previous?.revision !== revision ? EMPTY_ORDERS : prior;
  const nextOrders = mine ? [order, ...base.filter(o => o.id !== order.id)] : base.filter(o => o.id !== order.id);
  const nextRevision = mine ? revision : previous!.revision;
  const unchanged = previous?.actor === actor && previous.revision === nextRevision && previous.error === undefined;
  return unchanged && sameOrders(previous.orders, nextOrders) ? previous : { actor, revision: nextRevision, orders: nextOrders };
}

function toLocationObject(position: GeolocationPosition): Location.LocationObject {
  const { latitude, longitude, accuracy, altitude, altitudeAccuracy, heading, speed } = position.coords;
  return { timestamp: position.timestamp, coords: { latitude, longitude, accuracy, altitude, altitudeAccuracy, heading, speed } };
}

function computeWebDelay(position: GeolocationPosition, sinceAttempt: number): number {
  const cadence = Math.max(MIN_GAP, locationCadence(position.coords.speed, position.coords.accuracy));
  return Math.max(0, cadence - sinceAttempt);
}

function buildWebLocationPayload(position: GeolocationPosition, age: number) {
  const { latitude, longitude, accuracy, heading, speed } = position.coords;
  const validHeading = movingHeading(heading, speed, accuracy);
  const validAccuracy = accuracy != null && accuracy >= 0 && accuracy <= 5000 ? accuracy : undefined;
  return {
    latitude,
    longitude,
    age,
    ...(validHeading != null && { heading: validHeading }),
    ...(validAccuracy !== undefined && { accuracy: validAccuracy }),
  };
}

function pickNewerQueued(queued: GeolocationPosition | null, position: GeolocationPosition): GeolocationPosition {
  if (!queued || position.timestamp > queued.timestamp) return position;
  return queued;
}

function nextAckReceipt(receipt: TrackingReceipt | null, receivedAt: number, reason?: string): TrackingReceipt {
  return {
    id: '',
    lastSentAt: 0,
    fixAt: receipt?.fixAt ?? 0,
    acknowledgedAt: receivedAt,
    problem: reason ? 'gps' : receipt?.problem,
  };
}

function buildWebTrackingResult(
  ctx: WebLocationContext,
  value: Exclude<Tracking, 'idle'>,
  diagnosticReceipt: TrackingReceipt | null,
  session: number,
): TrackingResult & { diagnostics: DriverLocationDiagnostics } {
  const diagnostics = driverLocationDiagnostics(diagnosticReceipt, value !== 'off', null, 'web');
  return { actor: ctx.actor, orderId: ctx.orderId, value, diagnostics, revision: ctx.revision, session };
}

function monotonicNow(): number {
  return globalThis.performance?.now?.() ?? Date.now();
}

const WEB_GEO_OPTIONS = { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 };

function startWebPresenceWatch(
  publish: (fix: Location.LocationObject) => void,
  onDenied: () => void,
  isStopped: () => boolean,
  lastObserved: RefBox<number>,
) {
  const geo = navigator.geolocation;
  const options = { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 };
  const receive = (position: GeolocationPosition) => publish(toLocationObject(position));
  const fail = (error: GeolocationPositionError) => {
    if (error.code === 1 && !isStopped()) onDenied();
  };
  const watch = geo.watchPosition(receive, fail, options);
  const timer = setInterval(() => {
    if (!isStopped() && Date.now() - lastObserved.current >= 15000) geo.getCurrentPosition(receive, fail, options);
  }, 15000);
  return () => { clearInterval(timer); geo.clearWatch(watch); };
}

function startNativePresenceWatch(
  publish: (fix: Location.LocationObject) => void,
  onUnavailable: () => void,
  isStopped: () => boolean,
  lastObserved: RefBox<number>,
) {
  let refreshing = false;
  let subscription: Location.LocationSubscription | undefined;
  void Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 5000, distanceInterval: 0 }, publish).then(value => {
    if (isStopped()) value.remove(); else subscription = value;
  }).catch(() => { if (!isStopped()) onUnavailable(); });
  const timer = setInterval(() => {
    if (isStopped() || refreshing || Date.now() - lastObserved.current < 15000) return;
    refreshing = true;
    void boundedPermission(() => Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), 10_000)
      .then(fix => { if (fix) publish(fix); }, () => {})
      .finally(() => { refreshing = false; });
  }, 15000);
  return () => { clearInterval(timer); subscription?.remove(); };
}

function startPresenceWatch(
  actor: number,
  lifecycleRef: RefBox<Lifecycle>,
  updatePresenceResult: (nextActor: number | null, revision: number, state: PresenceState | 'permission_denied') => void,
) {
  let stopped = false;
  const lastObserved = { current: 0 };
  const isStopped = () => stopped;
  const publish = (fix: Location.LocationObject) => {
    if (stopped) return;
    lastObserved.current = Date.now();
    void deliverPresenceFix(fix).catch(() => {});
  };
  const stopWith = (state: PresenceState | 'permission_denied') => {
    void stopPresence().catch(() => {});
    updatePresenceResult(actor, lifecycleRef.current.revision, state);
  };
  const cleanup = Platform.OS === 'web'
    ? startWebPresenceWatch(publish, () => stopWith('permission_denied'), isStopped, lastObserved)
    : startNativePresenceWatch(publish, () => stopWith('unavailable'), isStopped, lastObserved);
  return () => { stopped = true; cleanup(); };
}

type WebLocationContext = {
  actor: number;
  orderId: number;
  revision: number;
  actorRef: RefBox<number | null>;
  webReceipt: RefBox<WebReceipt | null>;
  setTrackingResult: StateSetter<TrackingResult | undefined>;
  reload: () => Promise<void>;
};

// Web, foreground only. The browser's own watch, not Expo's: Expo 57 on web drops errors and high accuracy,
// clears the wrong watch ID and serves a cached first fix of any age. "sharing" only after the API accepts a fix.
function startWebLocationWatch(ctx: WebLocationContext) {
  const { actor, orderId, actorRef, webReceipt, setTrackingResult, reload } = ctx;
  const geolocation = navigator.geolocation;
  let stopped = false;
  let publishing = false;
  let queued: GeolocationPosition | null = null;
  let wait: ReturnType<typeof setTimeout> | undefined;
  const clock = createLocationWebClock();
  // The last accepted fix and acknowledgement outlive a foreground toggle, as the native stored receipt does.
  // Scoped to the signed-in session: a new sign-in on the same job starts without the old one's failed send.
  const kept = webReceipt.current, opened = apiSessionRevision();
  let diagnosticReceipt: TrackingReceipt | null = kept?.actor === actor && kept.orderId === orderId && kept.session === opened ? kept.receipt : null;
  let current: Exclude<Tracking, 'idle'> = 'starting'; // the last state shown, so an answered send can refresh the diagnostics alone
  let denied = false; // a denial holds "off" over sends still in flight; the next valid fix from the browser lifts it
  let denials = 0; // counts denials, so a send or a heartbeat begun before one cannot undo it
  // A send that settles after this effect stopped, or for another driver or session, must not touch the receipt or the state.
  const live = (session: number) => !stopped && actorRef.current === actor && apiSessionRevision() === session;
  const setState = (value: Exclude<Tracking, 'idle'>, session = apiSessionRevision()) => {
    if (!live(session)) return;
    current = value;
    if (diagnosticReceipt) webReceipt.current = { actor, orderId, session, receipt: diagnosticReceipt };
    const next = buildWebTrackingResult(ctx, value, diagnosticReceipt, session);
    setTrackingResult(previous => sameTrackingResult(previous, next) ? previous : next);
  };
  const blame = (problem: LocationProblem) => {
    if (diagnosticReceipt?.problem === problem) return;
    diagnosticReceipt = { ...(diagnosticReceipt ?? { id: '', lastSentAt: 0, fixAt: 0 }), problem };
    setState(current);
  };
  // Keep only the latest fresh callback while a request or cadence window is active.
  const later = () => { if (!wait && queued && !stopped && !denied) wait = setTimeout(flush, computeWebDelay(queued, clock.sinceAttempt(monotonicNow()))); };
  const flush = () => { wait = undefined; const next = queued; queued = null; if (next) void publish(next); };
  // `fresh`: straight from the browser. Only such a fix, once it passes the checks below, lifts a denial; a queued one never sends after it.
  const publish = async (position: GeolocationPosition, fresh = false) => {
    const { timestamp } = position;
    if (clock.observe(Date.now())) queued = null;
    const age = fixAge(timestamp);
    if (age === null && !stopped && clockProblem()) blame('clock');
    // A late or replayed fix must not move the driver backward.
    if (stopped || (denied && !fresh) || !clock.isNew(timestamp) || age === null) return;
    if (fresh) denied = false;
    if (publishing || computeWebDelay(position, clock.sinceAttempt(monotonicNow())) > 0) {
      queued = pickNewerQueued(queued, position);
      if (!publishing) later();
      return;
    }
    publishing = true; clock.attempted(monotonicNow());
    const session = apiSessionRevision(), at = denials;
    try {
      // Heading/accuracy only draw the marker; drop values the API would refuse rather than lose the fix.
      const receipt = await api<{ accepted?: boolean; reason?: string }>('/location', buildWebLocationPayload(position, age));
      if (!live(session)) return;
      const receivedAt = Date.now();
      diagnosticReceipt = nextAckReceipt(diagnosticReceipt, receivedAt, receipt.reason);
      if (clock.observe(receivedAt)) queued = null;
      if (!denied && denials === at && receipt.accepted !== false && fixAge(timestamp, receivedAt) !== null) {
        clock.accepted(timestamp, monotonicNow());
        diagnosticReceipt.fixAt = timestamp; diagnosticReceipt.problem = undefined;
        setState('sharing', session);
      } // a refused or late fix leaves the state as it was, as on native; the diagnostics drop a failed send and show the acknowledgement
      else setState(current, session);
    } catch {
      queued = null; // do not replay a location after a network failure
      if (!live(session)) return;
      // Say the send failed, as the native receipt does (K18); the next answered send writes a receipt without it.
      diagnosticReceipt = { ...(diagnosticReceipt ?? { id: '', lastSentAt: 0, fixAt: 0 }), failed: true, problem: undefined };
      setState(denied || denials !== at ? current : 'starting', session);
      void reload();
    } finally {
      publishing = false;
      later();
    }
  };
  // Timeouts and lost signal keep the last state; the heartbeat retries. Only a denial turns sharing off.
  const fail = (error: GeolocationPositionError) => {
    if (error.code !== 1) return;
    denials++; // every denial, even a repeat: a heartbeat begun before it must not lift it
    denied = true; queued = null; clearTimeout(wait); wait = undefined; // nothing waiting may send after a denial
    setState('off');
  };
  const fix = (position: GeolocationPosition) => { void publish(position, true); };
  const options = WEB_GEO_OPTIONS;
  setState('starting');
  const watch = geolocation.watchPosition(fix, fail, options);
  // Watches can stay silent at a stop. Obtain a new fix rather than re-stamping an old one.
  const heartbeat = setInterval(() => {
    if (clock.sincePublished(monotonicNow()) < 15_000) return;
    const at = denials; // a fix asked for before a denial and answered after it is dropped
    geolocation.getCurrentPosition(position => { if (denials === at) fix(position); }, fail, options);
  }, 15_000);
  return () => { stopped = true; clearInterval(heartbeat); clearTimeout(wait); geolocation.clearWatch(watch); };
}

type NativeLocationGate = {
  actor: number | null;
  nativeOrderId: number | undefined;
  resultActor: number | undefined;
  nativeOrdersKnown: boolean;
  permission: ForegroundPermission | null;
  servicesEnabled: boolean;
};

function hasMissingNativeOrder(state: NativeLocationGate): boolean {
  if (state.actor === null) return true;
  return state.resultActor === state.actor && !state.nativeOrderId;
}

function resolveNativeAction(state: NativeLocationGate): 'stop' | 'wait' | 'run' {
  if (activeGpsTestEnabled && !state.nativeOrdersKnown) return 'stop';
  if (hasMissingNativeOrder(state)) return 'stop';
  if (state.nativeOrderId === undefined) return 'wait';
  if (state.permission === null) return 'wait';
  if (!state.permission.granted) return 'stop';
  return state.servicesEnabled ? 'run' : 'stop';
}

type NativeLocationContext = {
  actor: number;
  orderId: number;
  activeOrderKey: string;
  revision: number;
  language: 'ar' | 'en';
  actorRef: RefBox<number | null>;
  lifecycleRef: RefBox<Lifecycle>;
  watcherEnded: RefBox<boolean>;
  setTrackingResult: StateSetter<TrackingResult | undefined>;
  setBgResult: StateSetter<BgResult>;
};

function readNativeDiagnostics(actor: number, orderId: number) {
  return backgroundLocationDiagnostics(actor, orderId)
    .catch(() => driverLocationDiagnostics(null, null, null, Platform.OS, backgroundLocationEnabled()));
}

function pollNativeStatus(ctx: NativeLocationContext, isCancelled: () => boolean) {
  const session = apiSessionRevision();
  return Promise.all([backgroundLocationState(), readNativeDiagnostics(ctx.actor, ctx.orderId)]).then(([value, diagnostics]) => {
    // The poll runs every three seconds: keep the same object while nothing changed, so consumers do not re-render for nothing.
    if (isCancelled() || ctx.actorRef.current !== ctx.actor || apiSessionRevision() !== session) return;
    const next = { actor: ctx.actor, orderId: ctx.orderId, value, diagnostics, revision: ctx.revision, session };
    ctx.setTrackingResult(previous => sameTrackingResult(previous, next) ? previous : next);
  }).catch(() => {});
}

function publishNativeOff(ctx: NativeLocationContext) {
  const next = { actor: ctx.actor, orderId: ctx.orderId, value: 'off' as const, revision: ctx.revision, session: apiSessionRevision() };
  ctx.setTrackingResult(previous => sameOffTrackingResult(previous, ctx.actor, ctx.orderId) ? previous : next);
}

function deliverAndCheckOff(
  fix: Location.LocationObject,
  status: () => Promise<void>,
  isStopped: () => boolean,
  setOff: () => void,
) {
  void deliverForegroundDriverFix(fix).then(async () => {
    await status();
    if (!isStopped() && (await backgroundLocationState()) === 'off') setOff();
  }).catch(() => {});
}

function watchForegroundFixes(onFix: (fix: Location.LocationObject) => void, setOff: () => void) {
  return Location.watchPositionAsync(
    { accuracy: Location.Accuracy.High, timeInterval: 5_000, distanceInterval: 0, mayShowUserSettingsDialog: false },
    onFix,
    setOff,
  );
}

function startForegroundNativeWatch(ctx: NativeLocationContext) {
  let stopped = false;
  let subscription: Location.LocationSubscription | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const isStopped = () => stopped;
  const status = () => pollNativeStatus(ctx, isStopped);
  const close = () => {
    if (timer) clearInterval(timer);
    subscription?.remove();
    subscription = undefined;
    void stopBackgroundLocation().catch(() => {});
  };
  const setOff = () => {
    if (stopped) return;
    stopped = true;
    ctx.watcherEnded.current = true;
    close();
    publishNativeOff(ctx);
  };
  const isActive = () => !stopped && ctx.lifecycleRef.current.active && ctx.lifecycleRef.current.revision === ctx.revision;
  const onFix = (fix: Location.LocationObject) => { if (!stopped) deliverAndCheckOff(fix, status, isStopped, setOff); };
  const attach = async (armed: boolean) => {
    if (stopped) return;
    if (!armed) { setOff(); return; }
    await status();
    if (stopped) return;
    const opened = await watchForegroundFixes(onFix, setOff);
    if (stopped) opened.remove(); else subscription = opened;
  };
  ctx.watcherEnded.current = false;
  void startBackgroundLocation(ctx.actor, ctx.orderId, parseOrderIds(ctx.activeOrderKey), isActive, ctx.language)
    .then(attach).catch(setOff);
  timer = setInterval(() => { void status(); }, 3_000);
  return () => { if (stopped) return; stopped = true; close(); };
}

function startManagedNativeWatch(ctx: NativeLocationContext) {
  let cancelled = false;
  const isCancelled = () => cancelled;
  const status = () => pollNativeStatus(ctx, isCancelled);
  void Location.getBackgroundPermissionsAsync().then(p => {
    if (!cancelled) ctx.setBgResult(previous => sameBgResult(previous, ctx.actor, p.granted) ? previous : { actor: ctx.actor, granted: p.granted });
  }).catch(() => {});
  const isActive = () => !cancelled && ctx.lifecycleRef.current.active && ctx.lifecycleRef.current.revision === ctx.revision;
  void startBackgroundLocation(ctx.actor, ctx.orderId, parseOrderIds(ctx.activeOrderKey), isActive, ctx.language)
    .then(status).catch(() => {
      if (cancelled) return;
      ctx.setTrackingResult(previous =>
        sameManagedOffResult(previous, ctx.actor, ctx.orderId) ? previous : { actor: ctx.actor, orderId: ctx.orderId, value: 'off' });
    });
  const timer = setInterval(status, 3_000);
  return () => { cancelled = true; clearInterval(timer); };
}

function startNativeLocationWatch(ctx: NativeLocationContext) {
  if (activeGpsTestEnabled) void stopBackgroundLocation().catch(() => {});
  if (!backgroundLocationEnabled()) return startForegroundNativeWatch(ctx);
  return startManagedNativeWatch(ctx);
}

// One assignment source for offer availability and foreground tracking, including the order screen.
export function DriverWorkProvider({ children }: { children: ReactNode }) {
  const { me, ready, signingOut, locationCleanupRequired, recoveryGate, language } = useSession();
  const isCaptain = me?.user.role === 'driver' && (!me.accountProfile || me.accountProfile.mode === 'captain');
  // Signing out ends location first, before the server and push steps that can take seconds.
  const actor = !signingOut && !locationCleanupRequired && !recoveryGate && isCaptain && me.user.status === 'active' ? me.user.id : null;
  const actorRef = useRef(actor);
  useLayoutEffect(() => { actorRef.current = actor; }, [actor]);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [lifecycle, setLifecycle] = useState({ active: AppState.currentState === 'active', revision: 0 });
  const lifecycleRef = useRef(lifecycle);
  const foreground = lifecycle.active;
  // Every active order: one ride or freight load, or many parcels (SPEC-parcel-standard.md).
  const [result, setResult] = useState<WorkResult>();
  const generation = useRef(0);
  const invalidate = useCallback(() => { generation.current++; }, []);
  const pending = useRef<{ generation: number; promise: Promise<void> } | null>(null);
  const [, askPermission, getPermission] = Location.useForegroundPermissions({ get: false });
  const permissionGeneration = useRef(0);
  const invalidatePermission = useCallback(() => { permissionGeneration.current++; }, []);
  const [permissionResult, setPermissionResult] = useState<PermissionResult>();
  const permission = sameScope(permissionResult, actor, lifecycle.revision) ? permissionResult!.value : null;
  const servicesGeneration = useRef(0);
  const [servicesResult, setServicesResult] = useState<ServicesResult>();
  const webReceipt = useRef<WebReceipt | null>(null);
  const [trackingResult, setTrackingResult] = useState<TrackingResult>();
  const [trackingRetry, setTrackingRetry] = useState(0);
  const watcherEnded = useRef(false); // the foreground watcher failed or was refused: only then does a tap start another
  const [presenceResult, setPresenceResult] = useState<PresenceResult>();
  const [bgResult, setBgResult] = useState<BgResult>(null);
  const [presenceError, setPresenceError] = useState<string | ApiError>();
  const [presencePending, setPresencePending] = useState(false);
  const [presenceConsentAccepted, setPresenceConsentAccepted] = useState(false);
  const presenceGeneration = useRef(0), presenceRunning = useRef(false);
  const [presenceStartGuard] = useState(createPresenceStartGuard);

  const updatePresenceResult = useCallback((nextActor: number | null, revision: number, state: PresenceState | 'permission_denied') => {
    const next = { actor: nextActor, revision, state };
    setPresenceResult(previous => samePresenceResult(previous, next) ? previous : next);
  }, []);

  const updatePermissionResult = useCallback((nextActor: number, revision: number, value: ForegroundPermission) => {
    const next = { actor: nextActor, revision, value };
    setPermissionResult(previous => samePermissionResult(previous, next) ? previous : next);
  }, []);

  const updateServicesResult = useCallback((nextActor: number, revision: number, enabled: boolean) => {
    const next = { actor: nextActor, revision, enabled };
    setServicesResult(previous => sameServicesResult(previous, next) ? previous : next);
  }, []);

  useEffect(() => {
    const generationRef = presenceGeneration, current = ++generationRef.current;
    presenceRunning.current = false; suspendPresence();
    void Promise.resolve().then(() => {
      if (generationRef.current !== current) return;
      setPresenceConsentAccepted(false); setPresenceError(undefined); setPresencePending(false);
    });
    if (actor === null) return () => { generationRef.current++; };
    setLifecycle(previous => previous.active === lifecycleRef.current.active && previous.revision === lifecycleRef.current.revision ? previous : lifecycleRef.current);
    const unsubscribe = subscribePresence(state => updatePresenceResult(actor, lifecycleRef.current.revision, state));
    const unsubscribeError = subscribePresenceError(error => setPresenceError(previous => {
      const next = error ?? undefined;
      return previous === next ? previous : next;
    }));
    return () => { generationRef.current++; unsubscribe(); unsubscribeError(); suspendPresence(); };
  }, [actor, updatePresenceResult]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      const next = { active: state === 'active', revision: lifecycleRef.current.revision + 1 };
      lifecycleRef.current = next;
      if (actorRef.current === null) return;
      setLifecycle(next);
      presenceStartGuard.invalidate();
      if (!next.active) void stopPresence().catch(() => {});
    });
    return () => sub.remove();
  }, [presenceStartGuard]);

  useEffect(() => {
    const current = ++permissionGeneration.current;
    if (actor !== null && foreground) getPermission().then(value => {
      if (permissionGeneration.current === current) updatePermissionResult(actor, lifecycle.revision, value);
    }).catch(() => {}); // unknown permission keeps GPS off until the next foreground check or explicit request
    return invalidatePermission;
  }, [actor, foreground, lifecycle.revision, getPermission, invalidatePermission, updatePermissionResult]);

  const requestPermission = useCallback(async () => {
    const current = ++permissionGeneration.current;
    const value = await askPermission();
    if (permissionGeneration.current === current && actor !== null && foreground) {
      updatePermissionResult(actor, lifecycle.revision, value);
    }
    return value;
  }, [actor, foreground, lifecycle.revision, askPermission, updatePermissionResult]);

  const refreshServices = useCallback(async () => {
    const current = ++servicesGeneration.current;
    if (actor === null || !foreground) return false;
    try {
      const enabled = await Location.hasServicesEnabledAsync();
      if (servicesGeneration.current === current) updateServicesResult(actor, lifecycle.revision, enabled);
      return enabled;
    } catch {
      if (servicesGeneration.current === current) updateServicesResult(actor, lifecycle.revision, false);
      return false;
    }
  }, [actor, foreground, lifecycle.revision, updateServicesResult]);

  useEffect(() => {
    if (permission?.granted) void Promise.resolve().then(refreshServices);
  }, [permission?.granted, refreshServices]);

  // Called only from an explicit driver action. It requests foreground permission at the point it is needed,
  // then lets Android offer its high-accuracy location dialog when services are off.
  // Background permission is a separate, optional action and does not guarantee delivery.
  const prepareTracking = useCallback(async () => {
    if (actor === null || !foreground) return false;
    const session = apiSessionRevision();
    let revision = lifecycleRef.current.revision;
    const current = () => mounted.current && actorRef.current === actor && lifecycleRef.current.active
      && lifecycleRef.current.revision === revision && apiSessionRevision() === session;
    // A system sheet pauses the app, which moves the lifecycle revision. The answer still stands if the same courier came straight back.
    const backFromSheet = async () => {
      for (let waited = 0; !lifecycleRef.current.active && mounted.current && actorRef.current === actor && apiSessionRevision() === session && waited < 60_000; waited += 50) await new Promise(done => setTimeout(done, 50));
      revision = lifecycleRef.current.revision;
    };
    const asked = !permission?.granted;
    const value = permission?.granted ? permission : Platform.OS === 'web'
      ? await boundedPermission(requestPermission) : await requestPermission();
    if (asked) await backFromSheet();
    if (!current() || !value?.granted) return false;
    let enabled = await refreshServices();
    if (!current()) return false;
    if (!enabled && Platform.OS === 'android') {
      try { await Location.enableNetworkProviderAsync(); }
      catch { return false; }
      await backFromSheet();
      if (!current()) return false;
      enabled = await refreshServices();
    }
    const ready = current() && enabled;
    if (ready && watcherEnded.current) { watcherEnded.current = false; setTrackingRetry(value => value + 1); }
    return ready;
  }, [actor, foreground, permission, refreshServices, requestPermission]);
  // The caller must show its own explanation before invoking this optional OS prompt.
  const requestBackgroundPermission = useCallback(async () => {
    if (Platform.OS === 'web' || actor === null || !foreground || !backgroundLocationEnabled()) return 'unavailable' as const;
    return requestBackgroundTracking({ foreground: prepareTracking, current: Location.getBackgroundPermissionsAsync,
      request: Location.requestBackgroundPermissionsAsync, provider: Location.getProviderStatusAsync, services:Location.hasServicesEnabledAsync });
  }, [actor, foreground, prepareTracking]);

  const reload = useCallback((): Promise<void> => {
    if (actor === null || !foreground) return Promise.resolve();
    const current = generation.current;
    if (pending.current?.generation === current) return pending.current.promise;
    const scope = { actor, revision: lifecycle.revision };
    const promise = api<Order[]>('/orders?active=1').then(orders => {
      if (generation.current !== current) return;
      const active = orders.filter(order => isMineActive(order, actor));
      if (active.length) presenceStartGuard.invalidate();
      setResult(previous => updateOrdersSuccess(previous, scope, active));
    }, error => {
      if (generation.current !== current) return;
      presenceStartGuard.invalidate();
      setResult(previous => updateOrdersError(previous, scope, errorCode(error)));
    }).finally(() => { if (pending.current?.generation === current) pending.current = null; });
    pending.current = { generation: current, promise };
    return promise;
  }, [actor, foreground, lifecycle.revision, presenceStartGuard]);

  useEffect(() => {
    invalidate();
    if (actor === null || !foreground) return invalidate;
    void reload();
    const timer = setInterval(reload, 10_000);
    return () => { invalidate(); clearInterval(timer); };
  }, [actor, foreground, reload, invalidate]);

  const update = useCallback((order: Order) => {
    const currentActor = actorRef.current;
    const currentRevision = lifecycleRef.current.revision;
    if (currentActor === null) return;
    if (isMineActive(order, currentActor)) presenceStartGuard.invalidate();
    generation.current++; // any acknowledged order mutation invalidates earlier in-flight polls
    setResult(previous => applyOrderUpdate(previous, currentActor, currentRevision, order));
  }, [presenceStartGuard]);

  const own = sameScope(result, actor, lifecycle.revision) ? result : undefined;
  const orders = own?.orders ?? EMPTY_ORDERS;
  const order = orders[0] ?? null; // one location stream serves every order the driver carries
  const activeOrderId = order?.id;
  const known = !!own && !own.error;
  const servicesEnabled = sameScope(servicesResult, actor, lifecycle.revision) && !!servicesResult?.enabled;
  const presenceState = resolvePresenceState(presenceResult, actor, lifecycle.revision);

  const enablePresence = useCallback(async () => {
    if (actor === null || !foreground || activeOrderId !== undefined || !known || presenceRunning.current) return;
    const current = presenceGeneration.current, askedAt = lifecycleRef.current.revision;
    let ticket = presenceStartGuard.snapshot();
    presenceRunning.current = true; setPresencePending(true); setPresenceError(undefined);
    try {
      if (!await prepareTracking()) { if (current === presenceGeneration.current) updatePresenceResult(actor, lifecycleRef.current.revision, 'permission_denied'); return; }
      if(lifecycleRef.current.revision!==askedAt)ticket=presenceStartGuard.snapshot(); // the permission sheet paused the app, which voids the first ticket; prepareTracking already judged the return
      if (current !== presenceGeneration.current || !presenceStartGuard.allows(ticket, { foreground: lifecycleRef.current.active, known, hasOrder: activeOrderId !== undefined })) return;
      if (await startPresence(true) && current === presenceGeneration.current) setPresenceConsentAccepted(true);
    } catch (error) { if (current === presenceGeneration.current) setPresenceError(errorCode(error)); }
    finally { if (current === presenceGeneration.current) { presenceRunning.current = false; setPresencePending(false); } }
  }, [actor, foreground, activeOrderId, known, prepareTracking, presenceStartGuard, updatePresenceResult]);

  const disablePresence = useCallback(async () => {
    presenceStartGuard.invalidate();
    const current = presenceGeneration.current;
    presenceRunning.current = true; setPresencePending(true); setPresenceError(undefined);
    try { await stopPresence(); } catch (error) { if (current === presenceGeneration.current) setPresenceError(errorCode(error)); }
    finally { if (current === presenceGeneration.current) { presenceRunning.current = false; setPresencePending(false); } }
  }, [presenceStartGuard]);

  // Active-job tracking has its own purpose and transport; stop preassignment collection immediately.
  useEffect(() => {
    if ((activeOrderId !== undefined || !known) && isPresenceActive(presenceState)) void stopPresence().catch(() => {});
  }, [activeOrderId, known, presenceState]);

  useEffect(() => {
    if (actor === null || !foreground || !permission || !isPresenceLive(presenceState)) return;
    const denied = !permission.granted;
    const servicesOff = sameScope(servicesResult, actor, lifecycle.revision) && !servicesResult?.enabled;
    const state = denied ? 'permission_denied' : servicesOff ? 'unavailable' : undefined;
    if (!state) return;
    const current = presenceGeneration.current;
    void stopPresence().catch(() => {});
    void Promise.resolve().then(() => { if (current === presenceGeneration.current) updatePresenceResult(actor, lifecycleRef.current.revision, state); });
  }, [actor, foreground, permission, presenceState, servicesResult, lifecycle.revision, updatePresenceResult]);

  // Presence uses its own consented, foreground-only watch. It never writes to the active-job channel.
  useEffect(() => {
    if (actor === null || !foreground || !known || activeOrderId !== undefined || !permission?.granted || !servicesEnabled || !isPresenceLive(presenceState)) return;
    return startPresenceWatch(actor, lifecycleRef, updatePresenceResult);
  }, [actor, foreground, known, activeOrderId, permission, servicesEnabled, presenceState, updatePresenceResult]);

  useEffect(() => {
    const orderId = order?.id;
    if (Platform.OS !== 'web' || actor === null || orderId === undefined) return;
    if (!foreground || !permission?.granted || !servicesEnabled) return;
    return startWebLocationWatch({ actor, orderId, revision: lifecycle.revision, actorRef, webReceipt, setTrackingResult, reload });
  }, [actor, foreground, order?.id, permission?.granted, reload, servicesEnabled, lifecycle.revision]);

  // Reconcile only in the foreground. AppState changes must not tear down the native service.
  const nativeOrderId = result?.actor === actor ? result.orders[0]?.id : undefined;
  const nativeOrdersKnown = !activeGpsTestEnabled || known;
  const activeOrderKey = activeOrderIdsKey(orders);
  useEffect(() => {
    if (Platform.OS === 'web' || !ready || !foreground) return;
    const action = resolveNativeAction({ actor, nativeOrderId, resultActor: result?.actor, nativeOrdersKnown, permission, servicesEnabled });
    if (action === 'stop') { void stopBackgroundLocation().catch(() => {}); return; }
    if (action === 'wait' || actor === null || nativeOrderId === undefined) return;
    return startNativeLocationWatch({ actor, orderId: nativeOrderId, activeOrderKey, revision: lifecycle.revision, language, actorRef, lifecycleRef, watcherEnded, setTrackingResult, setBgResult });
  }, [actor, ready, foreground, nativeOrderId, result?.actor, permission, servicesEnabled, activeOrderKey, nativeOrdersKnown, lifecycle.revision, language, trackingRetry]);

  const savedTracking = trackingResult?.actor === actor && trackingResult.orderId === order?.id ? trackingResult.value : undefined;
  const canShare = foreground && !!permission?.granted && servicesEnabled;
  const tracking = resolveTrackingState(!!order, canShare, savedTracking, !!trackingResult?.diagnostics?.problem);
  const hasOrder = !!order;
  // Without background location a locked phone stops the customer's map, so Wind holds the screen on while it shares.
  const holdScreen = (tracking === 'starting' || tracking === 'sharing') && (Platform.OS === 'web' || !backgroundLocationEnabled());
  useEffect(() => holdScreen ? keepScreenOn('wind-active-delivery') : undefined, [holdScreen]);
  const fallbackDiagnostics = useMemo(() => driverLocationDiagnostics(null, hasOrder ? null : false, null, Platform.OS, backgroundLocationEnabled()), [hasOrder]);
  const diagnostics = isDiagnosticsFresh(trackingResult, lifecycle.revision, canShare)
    ? resolveDiagnostics(trackingResult, actor, order?.id, fallbackDiagnostics) : fallbackDiagnostics;
  const error = own?.error;
  const backgroundGranted = bgResult?.actor === actor ? bgResult.granted : null;
  const value = useMemo<Work>(() => ({
    order, orders, known, error, tracking, diagnostics, reload, update, permission, requestPermission, prepareTracking,
    presenceState, presencePending, presenceError, presenceConsentAccepted, enablePresence, disablePresence,
    requestBackgroundTracking: requestBackgroundPermission, backgroundGranted,
  }), [order, orders, known, error, tracking, diagnostics, reload, update, permission, requestPermission, prepareTracking,
    presenceState, presencePending, presenceError, presenceConsentAccepted, enablePresence, disablePresence,
    requestBackgroundPermission, backgroundGranted]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useDriverWork() {
  const work = useContext(Context);
  if (!work) throw new Error('DriverWorkProvider is missing');
  return work;
}
