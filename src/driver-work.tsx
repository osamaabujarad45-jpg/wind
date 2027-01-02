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

/** A single foreground fix after the captain has granted tracking permission. */
export async function acceptPosition(service: Order['service']) {
  if (service !== 'parcel' && service !== 'freight') return;
  const fix = await boundedPermission(() => Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), 4_000).catch(() => null);
  const age = fix && fixAge(fix.timestamp);
  if (!fix || fix.coords.accuracy == null || age == null) return;
  const { latitude, longitude, accuracy } = fix.coords;
  return { latitude, longitude, accuracy, at: serverNow() - age }; // the server compares it with its own clock
}

type Tracking = 'idle' | 'off' | 'starting' | 'sharing';
type Work = { order: Order | null; orders: Order[]; known: boolean; error?: string; tracking: Tracking; diagnostics: DriverLocationDiagnostics; reload: () => Promise<void>; update: (order: Order) => void;
  permission: ReturnType<typeof Location.useForegroundPermissions>[0]; requestPermission: ReturnType<typeof Location.useForegroundPermissions>[1]; prepareTracking: () => Promise<boolean>;
  presenceState: PresenceState | 'permission_denied'; presencePending:boolean; presenceError?:string|ApiError; presenceConsentAccepted:boolean;
  enablePresence:()=>Promise<void>; disablePresence:()=>Promise<void>; backgroundGranted: boolean | null; requestBackgroundTracking:()=>Promise<BackgroundResult> };
const Context = createContext<Work | null>(null);
type WorkResult = { actor: number; revision: number; orders: Order[]; error?: string };
const EMPTY_ORDERS: Order[] = [];
const sameOrders = (a: Order[], b: Order[]) =>
  a === b || (a.length === b.length && (a.length === 0 || JSON.stringify(a) === JSON.stringify(b)));
const samePermission = (a: NonNullable<Work['permission']> | undefined, b: NonNullable<Work['permission']>) =>
  a !== undefined && a.granted === b.granted && a.status === b.status && a.canAskAgain === b.canAskAgain && a.expires === b.expires;

function applyOrderUpdate(previous: WorkResult | undefined, actor: number, revision: number, order: Order): WorkResult | undefined {
  const mine = order.driverId === actor && activeStatuses.includes(order.status);
  const prior = previous?.actor === actor ? previous.orders : EMPTY_ORDERS;
  if (!mine && !prior.some(o => o.id === order.id)) return previous;
  const base = mine && previous?.revision !== revision ? EMPTY_ORDERS : prior;
  const nextOrders = mine ? [order, ...base.filter(o => o.id !== order.id)] : base.filter(o => o.id !== order.id);
  const nextRevision = mine ? revision : previous!.revision;
  const unchanged = previous?.actor === actor && previous.revision === nextRevision && previous.error === undefined;
  return unchanged && sameOrders(previous.orders, nextOrders) ? previous : { actor, revision: nextRevision, orders: nextOrders };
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
  const lifecycleRef=useRef(lifecycle);
  const foreground = lifecycle.active;
  // Every active order: one ride or freight load, or many parcels (SPEC-parcel-standard.md).
  const [result, setResult] = useState<WorkResult>();
  const generation = useRef(0);
  const invalidate = useCallback(() => { generation.current++; }, []);
  const pending = useRef<{ generation: number; promise: Promise<void> } | null>(null);
  const [, askPermission, getPermission] = Location.useForegroundPermissions({ get: false });
  const permissionGeneration = useRef(0);
  const invalidatePermission = useCallback(() => { permissionGeneration.current++; }, []);
  const [permissionResult, setPermissionResult] = useState<{ actor: number; revision: number;
    value: NonNullable<Work['permission']> }>();
  const permission = permissionResult?.actor === actor && permissionResult.revision === lifecycle.revision ? permissionResult.value : null;
  const servicesGeneration = useRef(0);
  const [servicesResult, setServicesResult] = useState<{ actor: number; revision: number; enabled: boolean }>();
  const webReceipt = useRef<{ actor: number; orderId: number; session: number; receipt: TrackingReceipt } | null>(null);
  const [trackingResult, setTrackingResult] = useState<{ actor: number; orderId: number; value: Exclude<Tracking, 'idle'>;
    diagnostics?: DriverLocationDiagnostics; revision?: number; session?: number }>();
  const [trackingRetry, setTrackingRetry] = useState(0);
  const watcherEnded = useRef(false); // the foreground watcher failed or was refused: only then does a tap start another
  const [presenceResult,setPresenceResult]=useState<{actor:number|null;revision:number;state:PresenceState|'permission_denied'}>();
  const [bgResult, setBgResult] = useState<{ actor: number | null; granted: boolean } | null>(null);
  const [presenceError,setPresenceError]=useState<string|ApiError>();
  const [presencePending,setPresencePending]=useState(false);
  const [presenceConsentAccepted,setPresenceConsentAccepted]=useState(false);
  const presenceGeneration=useRef(0),presenceRunning=useRef(false);
  const [presenceStartGuard]=useState(createPresenceStartGuard);

  const updatePresenceResult = useCallback((nextActor: number | null, revision: number, state: PresenceState | 'permission_denied') => {
    setPresenceResult(previous =>
      previous?.actor === nextActor && previous.revision === revision && previous.state === state
        ? previous : { actor: nextActor, revision, state });
  }, []);

  useEffect(()=>{
    const generationRef=presenceGeneration,current=++generationRef.current;presenceRunning.current=false;suspendPresence();
    void Promise.resolve().then(()=>{if(generationRef.current===current){setPresenceConsentAccepted(false);setPresenceError(undefined);setPresencePending(false);}});
    if(actor===null)return ()=>{generationRef.current++;};
    setLifecycle(previous=>previous.active===lifecycleRef.current.active&&previous.revision===lifecycleRef.current.revision?previous:lifecycleRef.current);
    const unsubscribe=subscribePresence(state=>updatePresenceResult(actor,lifecycleRef.current.revision,state));
    const unsubscribeError=subscribePresenceError(error=>setPresenceError(previous=>{
      const next=error??undefined;
      return previous===next?previous:next;
    }));
    return ()=>{generationRef.current++;unsubscribe();unsubscribeError();suspendPresence();};
  },[actor,updatePresenceResult]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      const next={active:state==='active',revision:lifecycleRef.current.revision+1};lifecycleRef.current=next;
      if (actorRef.current === null) return;
      setLifecycle(next);
      presenceStartGuard.invalidate();
      if(!next.active)void stopPresence().catch(()=>{});
    });
    return () => sub.remove();
  }, [presenceStartGuard]);

  useEffect(() => {
    const current = ++permissionGeneration.current;
    if (actor !== null && foreground) getPermission().then(value => {
      if (permissionGeneration.current === current) setPermissionResult(previous =>
        previous?.actor === actor && previous.revision === lifecycle.revision && samePermission(previous.value, value)
          ? previous : { actor, revision: lifecycle.revision, value });
    }).catch(() => {}); // unknown permission keeps GPS off until the next foreground check or explicit request
    return invalidatePermission;
  }, [actor, foreground, lifecycle.revision, getPermission, invalidatePermission]);

  const requestPermission = useCallback(async () => {
    const current = ++permissionGeneration.current;
    const value = await askPermission();
    if (permissionGeneration.current === current && actor !== null && foreground)
      setPermissionResult(previous =>
        previous?.actor === actor && previous.revision === lifecycle.revision && samePermission(previous.value, value)
          ? previous : { actor, revision: lifecycle.revision, value });
    return value;
  }, [actor, foreground, lifecycle.revision, askPermission]);

  const refreshServices = useCallback(async () => {
    const current = ++servicesGeneration.current;
    if (actor === null || !foreground) return false;
    try {
      const enabled = await Location.hasServicesEnabledAsync();
      if (servicesGeneration.current === current) setServicesResult(previous =>
        previous?.actor === actor && previous.revision === lifecycle.revision && previous.enabled === enabled
          ? previous : { actor, revision: lifecycle.revision, enabled });
      return enabled;
    } catch {
      if (servicesGeneration.current === current) setServicesResult(previous =>
        previous?.actor === actor && previous.revision === lifecycle.revision && previous.enabled === false
          ? previous : { actor, revision: lifecycle.revision, enabled: false });
      return false;
    }
  }, [actor, foreground, lifecycle.revision]);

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
  const requestBackgroundPermission=useCallback(async()=>{
    if(Platform.OS==='web'||actor===null||!foreground||!backgroundLocationEnabled())return 'unavailable' as const;
    return requestBackgroundTracking({foreground:prepareTracking,current:Location.getBackgroundPermissionsAsync,
      request:Location.requestBackgroundPermissionsAsync,provider:Location.getProviderStatusAsync,services:Location.hasServicesEnabledAsync});
  },[actor,foreground,prepareTracking]);

  const reload = useCallback((): Promise<void> => {
    if (actor === null || !foreground) return Promise.resolve();
    const current = generation.current;
    if (pending.current?.generation === current) return pending.current.promise;
    const promise = api<Order[]>('/orders?active=1').then(orders => {
      if (generation.current === current) {
        const active=orders.filter(order => order.driverId === actor && activeStatuses.includes(order.status));
        if(active.length)presenceStartGuard.invalidate();
        setResult(previous =>
          previous && previous.actor === actor && previous.revision === lifecycle.revision
            && previous.error === undefined && sameOrders(previous.orders, active)
            ? previous : { actor, revision: lifecycle.revision, orders: active });
      }
    }, error => {
      if (generation.current === current) {
        presenceStartGuard.invalidate();
        const code = errorCode(error);
        setResult(previous => {
          const orders = previous?.actor === actor ? previous.orders : EMPTY_ORDERS;
          if (previous && previous.actor === actor && previous.revision === lifecycle.revision
            && previous.error === code && previous.orders === orders) return previous;
          return { actor, revision: lifecycle.revision, orders, error: code };
        });
      }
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
    const mine = order.driverId === currentActor && activeStatuses.includes(order.status);
    if (mine) presenceStartGuard.invalidate();
    setResult(previous => {
      const next = applyOrderUpdate(previous, currentActor, currentRevision, order);
      if (next !== previous) generation.current++; // acknowledged mutations win over an earlier poll
      return next;
    });
  }, [presenceStartGuard]);
  const own = result?.actor === actor && result.revision === lifecycle.revision ? result : undefined;
  const orders = own?.orders ?? EMPTY_ORDERS;
  const order = orders[0] ?? null; // one location stream serves every order the driver carries
  const activeOrderId=order?.id;
  const presenceOrdersKnown=!!own && !own.error;
  const servicesEnabled = servicesResult?.actor === actor && servicesResult.revision === lifecycle.revision && servicesResult.enabled;
  const presenceState=presenceResult?.actor!==actor?'offline':presenceResult.revision!==lifecycle.revision && ['stale','online','reconnecting'].includes(presenceResult.state)
    ?'reconnecting':presenceResult.state;
  const enablePresence=useCallback(async()=>{
    if(actor===null || !foreground || activeOrderId!==undefined || !presenceOrdersKnown || presenceRunning.current)return;
    const current=presenceGeneration.current,askedAt=lifecycleRef.current.revision;let ticket=presenceStartGuard.snapshot();presenceRunning.current=true;setPresencePending(true);setPresenceError(undefined);
    try {
      if(!await prepareTracking()) {if(current===presenceGeneration.current)updatePresenceResult(actor,lifecycleRef.current.revision,'permission_denied');return;}
      if(lifecycleRef.current.revision!==askedAt)ticket=presenceStartGuard.snapshot(); // the permission sheet paused the app, which voids the first ticket; prepareTracking already judged the return
      if(current!==presenceGeneration.current || !presenceStartGuard.allows(ticket,{foreground:lifecycleRef.current.active,known:presenceOrdersKnown,hasOrder:activeOrderId!==undefined}))return;
      if(await startPresence(true) && current===presenceGeneration.current)setPresenceConsentAccepted(true);
    } catch(error) {if(current===presenceGeneration.current)setPresenceError(errorCode(error));}
    finally {if(current===presenceGeneration.current){presenceRunning.current=false;setPresencePending(false);}}
  },[actor,foreground,activeOrderId,presenceOrdersKnown,prepareTracking,presenceStartGuard,updatePresenceResult]);
  const disablePresence=useCallback(async()=>{
    presenceStartGuard.invalidate();
    const current=presenceGeneration.current;presenceRunning.current=true;setPresencePending(true);setPresenceError(undefined);
    try {await stopPresence();}catch(error){if(current===presenceGeneration.current)setPresenceError(errorCode(error));}
    finally {if(current===presenceGeneration.current){presenceRunning.current=false;setPresencePending(false);}}
  },[presenceStartGuard]);

  // Active-job tracking has its own purpose and transport; stop preassignment collection immediately.
  useEffect(()=>{if((activeOrderId!==undefined || !presenceOrdersKnown) && ['starting','stale','online','reconnecting'].includes(presenceState))void stopPresence().catch(()=>{});},[activeOrderId,presenceOrdersKnown,presenceState]);
  useEffect(()=>{
    if(actor===null||!foreground||!permission || !['stale','online','reconnecting'].includes(presenceState))return;
    const state=!permission.granted?'permission_denied':servicesResult?.actor===actor && servicesResult.revision===lifecycle.revision && !servicesResult.enabled?'unavailable':undefined;
    if(state){const current=presenceGeneration.current;void stopPresence().catch(()=>{});void Promise.resolve().then(()=>{if(current===presenceGeneration.current)updatePresenceResult(actor,lifecycleRef.current.revision,state);});}
  },[actor,foreground,permission,presenceState,servicesResult,lifecycle.revision,updatePresenceResult]);

  // Presence uses its own consented, foreground-only watch. It never writes to the active-job channel.
  useEffect(()=>{
    if(actor===null||!foreground||!presenceOrdersKnown||activeOrderId!==undefined||!permission?.granted||!servicesEnabled || !['stale','online','reconnecting'].includes(presenceState))return;
    let stopped=false,refreshing=false,lastObservedAt=0;
    const publish=(fix:Location.LocationObject)=>{if(stopped)return;lastObservedAt=Date.now();void deliverPresenceFix(fix).catch(()=>{});};
    if(Platform.OS==='web') {
      const geo=navigator.geolocation,options={enableHighAccuracy:true,maximumAge:0,timeout:20000};
      const receive=(position:GeolocationPosition)=>publish({timestamp:position.timestamp,coords:{latitude:position.coords.latitude,longitude:position.coords.longitude,
        accuracy:position.coords.accuracy,altitude:position.coords.altitude,altitudeAccuracy:position.coords.altitudeAccuracy,heading:position.coords.heading,speed:position.coords.speed}});
      const fail=(error:GeolocationPositionError)=>{if(error.code===1&&!stopped){void stopPresence().catch(()=>{});updatePresenceResult(actor,lifecycleRef.current.revision,'permission_denied');}};
      const watch=geo.watchPosition(receive,fail,options);
      const timer=setInterval(()=>{if(!stopped&&Date.now()-lastObservedAt>=15000)geo.getCurrentPosition(receive,fail,options);},15000);
      return ()=>{stopped=true;clearInterval(timer);geo.clearWatch(watch);};
    }
    let subscription:Location.LocationSubscription|undefined;
    void Location.watchPositionAsync({accuracy:Location.Accuracy.High,timeInterval:5000,distanceInterval:0},publish).then(value=>{
      if(stopped)value.remove();else subscription=value;
    }).catch(()=>{if(!stopped){void stopPresence().catch(()=>{});updatePresenceResult(actor,lifecycleRef.current.revision,'unavailable');}});
    const timer=setInterval(()=>{
      if(stopped||refreshing||Date.now()-lastObservedAt<15000)return;
      refreshing=true;
      void boundedPermission(() => Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), 10_000)
        .then(fix => { if (fix) publish(fix); }, () => {})
        .finally(() => { refreshing = false; });
    },15000);
    return ()=>{stopped=true;clearInterval(timer);subscription?.remove();};
  },[actor,foreground,presenceOrdersKnown,activeOrderId,permission,servicesEnabled,presenceState,updatePresenceResult]);

  // Web, foreground only. The browser's own watch, not Expo's: Expo 57 on web drops errors and high accuracy,
  // clears the wrong watch ID and serves a cached first fix of any age. "sharing" only after the API accepts a fix.
  useEffect(() => {
    const orderId = order?.id;
    if (Platform.OS !== 'web' || actor === null || orderId === undefined) return;
    if (!foreground || !permission?.granted || !servicesEnabled) return;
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
    const monotonic = () => globalThis.performance?.now?.() ?? Date.now();
    let current: Exclude<Tracking, 'idle'> = 'starting'; // the last state shown, so an answered send can refresh the diagnostics alone
    let denied = false; // a denial holds "off" over sends still in flight; the next valid fix from the browser lifts it
    let denials = 0; // counts denials, so a send or a heartbeat begun before one cannot undo it
    // A send that settles after this effect stopped, or for another driver or session, must not touch the receipt or the state.
    const live = (session: number) => !stopped && actorRef.current === actor && apiSessionRevision() === session;
    const setState = (value: Exclude<Tracking, 'idle'>, session = apiSessionRevision()) => {
      if (!live(session)) return;
      current = value;
      if (diagnosticReceipt) webReceipt.current = { actor, orderId, session, receipt: diagnosticReceipt };
      const nextDiagnostics = driverLocationDiagnostics(diagnosticReceipt, value !== 'off', null, 'web');
      setTrackingResult(previous =>
        previous?.actor === actor && previous.orderId === orderId && previous.value === value
          && previous.revision === lifecycle.revision && previous.session === session
          && sameDiagnostics(previous.diagnostics, nextDiagnostics)
          ? previous : { actor, orderId, value, diagnostics: nextDiagnostics, revision: lifecycle.revision, session });
    };
    const blame = (problem: LocationProblem) => {
      if (diagnosticReceipt?.problem === problem) return;
      diagnosticReceipt = { ...(diagnosticReceipt ?? { id: '', lastSentAt: 0, fixAt: 0 }), problem };
      setState(current);
    };
    // Keep only the latest fresh callback while a request or cadence window is active.
    const later = () => { if (!wait && queued && !stopped && !denied) wait = setTimeout(flush, Math.max(0, Math.max(MIN_GAP, locationCadence(queued.coords.speed,queued.coords.accuracy)) - clock.sinceAttempt(monotonic()))); };
    const flush = () => { wait = undefined; const next = queued; queued = null; if (next) void publish(next); };
    // `fresh`: straight from the browser. Only such a fix, once it passes the checks below, lifts a denial; a queued one never sends after it.
    const publish = async (position: GeolocationPosition, fresh = false) => {
      const { timestamp, coords: { latitude, longitude, accuracy } } = position, heading = movingHeading(position.coords.heading, position.coords.speed, position.coords.accuracy);
      if (clock.observe(Date.now())) queued = null;
      const age = fixAge(timestamp);
      if (age === null && !stopped && clockProblem()) blame('clock');
      // A late or replayed fix must not move the driver backward.
      if (stopped || (denied && !fresh) || !clock.isNew(timestamp) || age === null) return;
      if (fresh) denied = false;
      if (publishing || clock.sinceAttempt(monotonic()) < Math.max(MIN_GAP, locationCadence(position.coords.speed,accuracy))) {
        if (!queued || timestamp > queued.timestamp) queued = position;
        if (!publishing) later();
        return;
      }
      publishing = true; clock.attempted(monotonic());
      const session = apiSessionRevision(), at = denials;
      try {
        // Heading/accuracy only draw the marker; drop values the API would refuse rather than lose the fix.
        const receipt = await api<{ accepted?: boolean; reason?: string }>('/location', { latitude, longitude, age,
          ...(heading != null && { heading }),
          ...(accuracy != null && accuracy >= 0 && accuracy <= 5000 && { accuracy }) });
        if (!live(session)) return;
        const receivedAt = Date.now();
        diagnosticReceipt = { id: '', lastSentAt: 0, fixAt: diagnosticReceipt?.fixAt ?? 0, acknowledgedAt: receivedAt, problem: receipt.reason ? 'gps' : diagnosticReceipt?.problem };
        if (clock.observe(receivedAt)) queued = null;
        if (!denied && denials === at && receipt.accepted !== false && fixAge(timestamp, receivedAt) !== null) {
          clock.accepted(timestamp, monotonic());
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
    const options = { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 };
    setState('starting');
    const watch = geolocation.watchPosition(fix, fail, options);
    // Watches can stay silent at a stop. Obtain a new fix rather than re-stamping an old one.
    const heartbeat = setInterval(() => {
      if (clock.sincePublished(monotonic()) < 15_000) return;
      const at = denials; // a fix asked for before a denial and answered after it is dropped
      geolocation.getCurrentPosition(position => { if (denials === at) fix(position); }, fail, options);
    }, 15_000);
    return () => { stopped = true; clearInterval(heartbeat); clearTimeout(wait); geolocation.clearWatch(watch); };
  }, [actor, foreground, order?.id, permission?.granted, reload, servicesEnabled, lifecycle.revision]);

  // Reconcile only in the foreground. AppState changes must not tear down the native service.
  const nativeOrderId = result?.actor === actor ? result.orders[0]?.id : undefined;
  const nativeOrdersKnown = !activeGpsTestEnabled || (!!own && !own.error);
  const activeOrderKey = activeGpsTestEnabled ? orders.map(value => value.id).sort((a,b) => a-b).join(',') : '';
  useEffect(() => {
    if (Platform.OS === 'web' || !ready || !foreground) return;
    if (activeGpsTestEnabled && !nativeOrdersKnown) {
      void stopBackgroundLocation().catch(() => {});
      return;
    }
    if (actor === null || (result?.actor === actor && !nativeOrderId)) {
      void stopBackgroundLocation().catch(() => {});
      return;
    }
    if (nativeOrderId === undefined || permission === null) return;
    if (!permission.granted) {
      void stopBackgroundLocation().catch(() => {});
      return;
    }
    if (!servicesEnabled) { void stopBackgroundLocation().catch(() => {}); return; }
    let cancelled = false;
    const status = () => {
      const session = apiSessionRevision();
      return Promise.all([backgroundLocationState(),
        backgroundLocationDiagnostics(actor, nativeOrderId).catch(() => driverLocationDiagnostics(null, null, null, Platform.OS, backgroundLocationEnabled()))]).then(([value, diagnostics]) => {
        // The poll runs every three seconds: keep the same object while nothing changed, so consumers do not re-render for nothing.
        if (!cancelled && actorRef.current === actor && apiSessionRevision() === session) setTrackingResult(previous => previous?.actor === actor && previous.orderId === nativeOrderId && previous.value === value
          && previous.revision === lifecycle.revision && previous.session === session && sameDiagnostics(previous.diagnostics, diagnostics)
          ? previous : { actor, orderId: nativeOrderId, value, diagnostics, revision: lifecycle.revision, session });
      }).catch(() => {});
    };
    if (activeGpsTestEnabled) void stopBackgroundLocation().catch(() => {});
    if (!backgroundLocationEnabled()) {
      let stopped = false;
      watcherEnded.current = false;
      let subscription: Location.LocationSubscription | undefined;
      let timer: ReturnType<typeof setInterval> | undefined;
      const publishOff = () => setTrackingResult(previous => previous?.actor === actor && previous.orderId === nativeOrderId && previous.value === 'off'
        ? previous : { actor, orderId: nativeOrderId, value: 'off', revision: lifecycle.revision, session: apiSessionRevision() });
      const close = () => {
        if (timer) clearInterval(timer);
        subscription?.remove();
        subscription = undefined;
        void stopBackgroundLocation().catch(() => {});
      };
      const setOff = () => {
        if (stopped) return;
        stopped = true;
        cancelled = true;
        watcherEnded.current = true;
        close();
        publishOff();
      };
      void startBackgroundLocation(actor, nativeOrderId, activeGpsTestEnabled ? activeOrderKey.split(',').map(Number) : undefined,
        () => !stopped && !cancelled && lifecycleRef.current.active && lifecycleRef.current.revision === lifecycle.revision, language).then(async armed => {
        if (stopped || cancelled) return;
        if (!armed) { setOff(); return; }
        await status();
        if (stopped || cancelled) return;
        const opened = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 5_000, distanceInterval: 0, mayShowUserSettingsDialog: false }, fix => {
          if (stopped || cancelled) return;
          void deliverForegroundDriverFix(fix).then(async () => {
            await status();
            if (!stopped && (await backgroundLocationState()) === 'off') setOff();
          }).catch(() => {});
        }, setOff);
        if (stopped || cancelled) opened.remove(); else subscription = opened;
      }).catch(setOff);
      timer = setInterval(() => { void status(); }, 3_000);
      return () => { if (stopped) return; stopped = true; cancelled = true; close(); };
    }
    void Location.getBackgroundPermissionsAsync().then(p => {
      if (!cancelled) setBgResult(previous => previous?.actor === actor && previous.granted === p.granted ? previous : { actor, granted: p.granted });
    }).catch(() => {});
    void startBackgroundLocation(actor, nativeOrderId, activeGpsTestEnabled ? activeOrderKey.split(',').map(Number) : undefined,
      () => !cancelled && lifecycleRef.current.active && lifecycleRef.current.revision === lifecycle.revision, language).then(status).catch(() => {
      if (!cancelled) setTrackingResult(previous =>
        previous?.actor === actor && previous.orderId === nativeOrderId && previous.value === 'off' && previous.diagnostics === undefined
          ? previous : { actor, orderId: nativeOrderId, value: 'off' });
    });
    const timer = setInterval(status, 3_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [actor, ready, foreground, nativeOrderId, result?.actor, permission, servicesEnabled, activeOrderKey, nativeOrdersKnown, lifecycle.revision, language, trackingRetry]);

  const savedTracking = trackingResult?.actor === actor && trackingResult.orderId === order?.id ? trackingResult.value : undefined;
  const tracking: Tracking = !order ? 'idle' : !foreground || !permission?.granted || !servicesEnabled ? 'off'
    : savedTracking === 'sharing' && trackingResult?.diagnostics?.problem ? 'starting' : savedTracking ?? 'starting'; // the last good place may be under a minute old, but nothing is being shared now
  const hasOrder = !!order;
  // Without background location a locked phone stops the customer's map, so Wind holds the screen on while it shares.
  const holdScreen = (tracking === 'starting' || tracking === 'sharing') && (Platform.OS === 'web' || !backgroundLocationEnabled());
  useEffect(() => holdScreen ? keepScreenOn('wind-active-delivery') : undefined, [holdScreen]);
  const fallbackDiagnostics = useMemo(() => driverLocationDiagnostics(null, hasOrder ? null : false, null, Platform.OS, backgroundLocationEnabled()), [hasOrder]);
  const diagnostics = trackingResult?.actor === actor && trackingResult.orderId === order?.id && trackingResult.revision === lifecycle.revision
    && trackingResult.session === apiSessionRevision() && foreground && permission?.granted && servicesEnabled && trackingResult.diagnostics
    ? trackingResult.diagnostics : fallbackDiagnostics;
  const known = !!own && !own.error;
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
