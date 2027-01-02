import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { getLocales } from 'expo-localization';
import Constants from 'expo-constants';
import { api, API_URL, ApiError, configureApi, errorCode, invalidateApiSessionActions, storage } from './api';
import { apiSessionCredential, apiSessionRevision, configureApiModeRevision, serverOffset, setApiSessionSigningOut } from './api-client';
import { configureRecoveryActor, savedOfflineSummary } from './offline-recovery';
import { acknowledgeRecoveryWake, pendingRecoveryWake, recoveryStorage } from './recovery-storage';
import { clearAccountOutboxStore, dropAccountOutboxStore, outboxKey } from './chat-outbox';
import { clearShopCartForSignOut, setShopCartUser } from './shop-cart';
import { clearHomePlacesCache } from './home-places-cache';
import { clearHomeDestination } from './personal-services';
import { deadlineWake } from './deadline-wake';
import { createDeadlineReconciler } from './deadline-recovery';
import { copy, webLanguage, loadLanguage } from './copy';
import { subscribeModeChanged } from './api-signals';
import { reloadForRelease } from './release-reload';
import { setAuthNotice, takeAuthNotice } from './phone/notice';
import type { OfflineSummary } from './offline-summary';
import { retryMapProviders } from './map-failures';
import { configureRuntime, effectiveRuntime, resetRuntime } from './runtime-config';
import { clientDiagnostics } from './client-diagnostics';
import { startDiagnosticDelivery } from './diagnostic-client';
import { phoneTestConfig } from './phone-test';
import { dropLocalPush, refreshPush } from './push';
import { registerNativePush, unregisterNativePush } from './native-push';
import { stopBackgroundLocation } from './background-location';
import { stopPresence, suspendPresence, validatePresenceContextOnLaunch } from './driver-presence-runtime';
import { activeMarket, resolveSessionMarket, type MarketPack } from './market-pack';
import { resolveMarketPaymentRails, resolveSessionPaymentMethods, type MarketPaymentMethods } from './payment-rails';
import type { AccountMode, Plan, Service, Settings, Subscription, User } from './model';

const validServices: readonly Service[] = ['ride', 'parcel', 'freight', 'shop'];
const parseEnabledServices = (raw: unknown): Service[] | null => {
  if (!Array.isArray(raw)) return null;
  const list = validServices.filter(s => raw.includes(s));
  return list.length ? list : null;
};

export type Language = 'ar' | 'en';
export type Me = { user: User; plan: Plan | null; subscription: Subscription | null; settings: Settings;
  profilePreview?: import('./model').ProfilePreview;
  accountProfile?: import('./model').ProfilePreview & { captainOnline: boolean; workInHand: boolean; shopOrdersOpen?: number;
    captainOfflineReason?: 'ride_due' | 'idle' | 'launch' | null; papersRefusal?: 'driver_document_invalid' | 'vehicle_document_invalid' | null; updates?: { count: number; ref: string | null } };
  rideOfferSeconds?: 20 | 30 | 40;
  capabilities?: { enabledServices: Service[]; pooling: boolean; subscriptions?: boolean; emailVerification?: boolean; emailVerificationLink?: boolean; emailResetLinkProof?: boolean;
    offerRecoveryEmail?: boolean; declaredScope?: boolean; driverPresence?: boolean; accountProfiles?: boolean } };

type Session = {
  ready: boolean;
  signingOut: boolean;
  offline: boolean;
  locationCleanupRequired: boolean;
  recoveryGate: 'checking' | 'blocked' | null;
  offlineSummary: OfflineSummary | null;
  me: Me | null;
  publicEnabledServices: Service[] | null;
  market: MarketPack;
  paymentMethods: MarketPaymentMethods;
  onboarded: boolean;
  finishOnboarding: () => void;
  language: Language;
  setLanguage: (language: Language) => void;
  signIn: (data: Me & { token: string }) => Promise<void>;
  signOut: () => Promise<void>;
  forget: () => Promise<void>;
  refresh: (reportFailure?: boolean) => Promise<void>;
  /** Read-only /me re-read on the active credential; never calls /auth/login or rewrites token storage. */
  refreshAccount: () => Promise<void>;
  switchMode: (mode: AccountMode) => Promise<void>;
  setCaptainOnline: (online: boolean) => Promise<void>;
};

class OfflineScopeError extends ApiError {
  constructor(readonly atRevision: number) { super('offline_scope_not_saved'); }
}
const Context = createContext<Session | null>(null);
const phoneTest = phoneTestConfig(Constants.expoConfig?.extra?.phoneTest, API_URL);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [offline, setOffline] = useState(false);
  const [recoveryGate, setRecoveryGate] = useState<'checking' | 'blocked' | null>(null);
  const accountLoaded = useRef(false);
  const accountReadAt = useRef(0); // when refresh() last brought the account and its configuration
  const firstAccountLoad = useRef(true);
  const locationStopPending = useRef(true);
  const locationStop = useRef<Promise<void> | null>(null);
  const [offlineSummary, setOfflineSummary] = useState<OfflineSummary | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const meRef = useRef<Me | null>(null);
  const lastMe = useRef<{ credential: string; json: string } | null>(null);
  const lastRuntimeJson = useRef<string | null>(null);
  const revokedCredential = useRef<string | null>(null);
  const endingCredential = useRef<{ credential: string; revision: number } | null>(null);
  const [endingSession, setEndingSession] = useState(false);
  const [signingOutState, setSigningOutState] = useState(false);
  const signOutSeq = useRef(0);
  const [locationCleanupRequired, setLocationCleanupRequired] = useState(false);
  const appliedProfile = useRef<{ credential: string | null; profile: NonNullable<Me['accountProfile']> } | null>(null);
  const cleanupFloor = useRef<number | null>(null);
  const syncInFlight = useRef<{ revision: number; seq: number; run: Promise<void> } | null>(null);
  const accountReadSeq = useRef(0);
  const appliedAccountSeq = useRef(0);
  const mutationSeq = useRef(0);
  const appliedMutationSeq = useRef(0);
  const signedInUser = useRef<number | null>(null);
  useEffect(() => { meRef.current = me; if (me) signedInUser.current = me.user.id; }, [me]);
  const [onboarded, setOnboarded] = useState(false);
  const [publicEnabledServices, setPublicEnabledServices] = useState<Service[] | null>(null);
  const [market, setMarket] = useState<MarketPack>(() => activeMarket());
  const [paymentMethods, setPaymentMethods] = useState<MarketPaymentMethods>(() => resolveMarketPaymentRails(activeMarket()));
  const lastPaymentMethodsJson = useRef<string>(JSON.stringify(resolveMarketPaymentRails(activeMarket())));
  const [language, setLanguageState] = useState<Language>(webLanguage ?? (getLocales()[0]?.languageCode === 'en' ? 'en' : 'ar'));
  useEffect(() => {
    let mounted = true;
    void storage.get('wind.lastEnabledServices').then(raw => {
      if (!mounted || !raw) return;
      try {
        const cached = parseEnabledServices(JSON.parse(raw));
        if (cached) setPublicEnabledServices(prev => prev ?? cached);
      } catch { /* ignore corrupt cache */ }
    }).catch(() => {});
    // Currency discovery must not wait for an optional payment-methods request.
    const marketRequest = api<unknown>('/markets').then(payload => {
      const advertised = parseEnabledServices((payload as { enabledServices?: unknown } | null)?.enabledServices);
      if (mounted && advertised) {
        setPublicEnabledServices(advertised);
        void storage.set('wind.lastEnabledServices', JSON.stringify(advertised)).catch(() => {});
      }
      return resolveSessionMarket(payload);
    }, () => activeMarket());
    const methodsRequest = api<unknown>('/payments/methods').catch(() => null);
    void marketRequest.then(nextMarket => {
      if (!mounted) return;
      setMarket(prev => prev.id === nextMarket.id ? prev : nextMarket);
      const publish = (next: MarketPaymentMethods) => {
        const serialized = JSON.stringify(next);
        if (lastPaymentMethodsJson.current !== serialized) {
          lastPaymentMethodsJson.current = serialized;
          setPaymentMethods(next);
        }
      };
      publish(resolveMarketPaymentRails(nextMarket));
      void methodsRequest.then(payload => {
        if (mounted) publish(resolveSessionPaymentMethods(payload, nextMarket));
      });
    });
    return () => { mounted = false; };
  }, []);
  useEffect(() => {
    if (!offlineSummary) return;
    const now = Date.now() + serverOffset();
    const timer = setTimeout(() => setOfflineSummary(null), Math.max(0, offlineSummary.savedAt + effectiveRuntime(now).values.offlineMaxAgeMs - now));
    return () => clearTimeout(timer);
  }, [offlineSummary]);
  const startedAt = useRef<number | null>(null), announced = useRef(false);
  useEffect(() => { startedAt.current ??= Date.now(); }, []);
  useEffect(() => {
    if (ready && !announced.current && startedAt.current !== null) { announced.current = true; clientDiagnostics.record('session_ready', { durationMs: Math.min(120_000, Math.max(0, Date.now() - startedAt.current)) }); }
  }, [ready]);

  const finishLocationCleanup = useCallback(async () => {
    if (!locationStopPending.current) return;
    locationStop.current ??= stopBackgroundLocation().then(() => {
      locationStopPending.current = false;
      setLocationCleanupRequired(false);
    }, () => {
      setLocationCleanupRequired(true);
      throw new ApiError('profile_location_cleanup');
    }).finally(() => { locationStop.current = null; });
    await locationStop.current;
  }, []);

  const endLocally = useCallback(() => {
    configureRecoveryActor(null); resetRuntime(); retryMapProviders(); setOfflineSummary(null); setRecoveryGate(null);
    clientDiagnostics.clear();
    configureApi(null, () => {});
    appliedProfile.current = null;
    cleanupFloor.current = null;
    syncInFlight.current = null;
    endingCredential.current = null;
    lastMe.current = null;
    lastRuntimeJson.current = null;
    meRef.current = null;
    signedInUser.current = null;
    setShopCartUser(null);
    clearHomeDestination();
    appliedAccountSeq.current = ++accountReadSeq.current;
    appliedMutationSeq.current = ++mutationSeq.current;
    setLocationCleanupRequired(locationStopPending.current);
    accountLoaded.current = false;
    accountReadAt.current = 0;
    setMe(null);
    setOffline(false);
  }, []);

  const forget = useCallback(async (revoke = false) => {
    const endedCredential = apiSessionCredential();
    const endedUser = signedInUser.current;
    invalidateApiSessionActions();
    const revision = apiSessionRevision();
    const current = () => revision === apiSessionRevision() && endedCredential === apiSessionCredential();
    void stopPresence().catch(() => {}); // invalidate local presence before clearing the account
    locationStopPending.current = true;
    if (Platform.OS !== 'web') setLocationCleanupRequired(true);
    void finishLocationCleanup().catch(() => {});
    if (!current()) return;
    let removed: boolean;
    try {
      removed = await storage.exclusive(async () => {
        let stored = await storage.get('token', true);
        if (!current() || (stored !== null && stored !== endedCredential)) return false;
        // A sign-in and browser push cleanup share the token lock.
        if (Platform.OS === 'web') {
          await dropLocalPush().catch(() => {});
          if (!current()) return false;
        }
        if (stored === null) return true;
        await storage.set('token', null, true);
        if (!current()) return false;
        stored = await storage.get('token', true);
        return current() && stored === null;
      });
    } catch { throw new ApiError('session_remove_failed'); }
    if (!removed) return;
    // Only now: until the token is gone this session is still open, and a failed sign-out must leave its records readable.
    if (endedCredential) await recoveryStorage.clear(endedCredential).catch(() => {});
    if (!current()) return;
    // Retire the in-memory outbox before durable cleanup. Forced expiry keeps the durable key for recovery,
    // while a chosen sign-out fences and purges both the mounted store and any unmounted key.
    if (endedUser) {
      if (revoke) await clearAccountOutboxStore(endedUser, false).catch(() => {});
      else await dropAccountOutboxStore(endedUser).catch(() => {});
    }
    if (!current()) return;
    if (revoke && endedUser) await storage.exclusive(async () => {
      // A same-account replacement tab may have signed in after this tab removed its token. Never purge the
      // replacement's newly written outbox record.
      if (await storage.get('token', true) === null) await storage.set(outboxKey(endedUser), null, true);
    }, outboxKey(endedUser)).catch(() => {});
    if (!current()) return;
    if (revoke && endedUser) await clearShopCartForSignOut(endedUser).catch(() => {});
    if (!current()) return;
    if (endedUser) await clearHomePlacesCache(endedUser).catch(() => {});
    if (!current()) return;
    if (revoke && endedCredential) void api('/auth/logout', {}).catch(() => {});
    endLocally();
  }, [endLocally, finishLocationCleanup]);

  // The server already ended this session (a 401, a deleted account, a changed phone). Storage refusing to delete the token
  // must not leave a dead session on screen; it stays harmless on disk, and the next launch gets a 401 and tries again.
  const ended = useCallback(async () => {
    const dead = apiSessionCredential();
    const deadUser = signedInUser.current;
    if (!dead || revokedCredential.current === dead) return;
    revokedCredential.current = dead;
    // Native cleanup can finish before SecureStore deletes the token. Remove the account before either operation starts.
    lastMe.current = null;
    meRef.current = null;
    setEndingSession(true);
    setApiSessionSigningOut(true);
    setMe(null);
    setOffline(false);
    setOfflineSummary(null);
    try { await forget(); }
    catch { /* The server already rejects the token. The next launch can retry deletion. */ }
    finally {
      if (dead === apiSessionCredential()) {
        if (deadUser) await dropAccountOutboxStore(deadUser).catch(() => {});
        if (dead === apiSessionCredential()) endLocally();
      }
      if (revokedCredential.current === dead) {
        revokedCredential.current = null;
        setApiSessionSigningOut(false);
        setEndingSession(false);
      }
    }
  }, [forget, endLocally]);
  const languageRef = useRef(language);
  useEffect(() => { languageRef.current = language; }, [language]);
  // The 401 carries no reason (it must not tell a stolen token whose account it was); sign-in does, once the password is right.
  const expired = useCallback(() => { setAuthNotice(copy[languageRef.current].sessionEndedNotice); void ended(); }, [ended]);

  const receiveAccount = useCallback(async (data: Me, requestRevision = apiSessionRevision(), readSeq?: number, mutSeq?: number) => {
    const credential = apiSessionCredential();
    const previous = appliedProfile.current;
    const profile = data.accountProfile;
    if (!credential || credential === revokedCredential.current || endingCredential.current?.credential === credential || requestRevision !== apiSessionRevision()) return false;
    if (readSeq !== undefined && readSeq < appliedAccountSeq.current) return false;
    if (previous && previous.credential === credential && profile && profile.revision < previous.profile.revision) return false;
    if (profile && cleanupFloor.current != null && previous?.credential === credential && profile.revision < cleanupFloor.current) return false;
    const outgoing = meRef.current;
    if ((!outgoing && !accountLoaded.current) || (outgoing && (outgoing.user.id !== data.user.id || outgoing.user.role !== data.user.role
      || outgoing.user.status !== data.user.status || outgoing.accountProfile?.mode !== profile?.mode))) {
      // Once /me answers, mask any previously visible cold-offline summary as well as a live outgoing profile.
      // An unreachable /me never gets here, so a legitimate offline row stays readable while Retry is offline.
      setRecoveryGate('checking');
    }
    const leavingCaptain = previous?.profile.mode === 'captain' && (profile?.mode !== 'captain' || previous.credential !== credential || cleanupFloor.current != null);
    if (leavingCaptain) {
      cleanupFloor.current = profile?.revision ?? previous.profile.revision;
      suspendPresence();
    }
    if (readSeq !== undefined && readSeq > appliedAccountSeq.current) appliedAccountSeq.current = readSeq;
    // Before any await: an older write's reply settling in the same tick must already see this one as applied.
    if (mutSeq !== undefined && mutSeq > appliedMutationSeq.current) appliedMutationSeq.current = mutSeq;
    // Fence old callbacks and secure the persisted scope first. A native stop can hang or fail; neither
    // may leave the former captain's saved order available on a later cold launch. DriverWork concurrently
    // drops its actor on the checking gate, so old tracking and foreground work cannot keep running here.
    configureApiModeRevision(profile?.revision);
    const recoveryReconciled = configureRecoveryActor(data.user, profile?.mode);
    const scope = apiSessionRevision();
    const current = () => scope === apiSessionRevision() && credential === apiSessionCredential() && credential !== revokedCredential.current
      && endingCredential.current?.credential !== credential && (readSeq === undefined || readSeq >= appliedAccountSeq.current);
    if (recoveryReconciled) {
      try { await recoveryReconciled; }
      catch {
        if (!current()) return false;
        accountLoaded.current = false; lastMe.current = null; meRef.current = null; setMe(null);
        setOfflineSummary(null); setRecoveryGate('blocked');
        if (leavingCaptain) void stopBackgroundLocation().catch(() => { if (current()) setLocationCleanupRequired(true); });
        throw new OfflineScopeError(scope);
      }
      if (!current()) return false;
    }
    if (leavingCaptain) {
      try { await stopBackgroundLocation(); }
      catch {
        if (!current()) return false;
        setRecoveryGate(null); setLocationCleanupRequired(true);
        throw new ApiError('profile_location_cleanup');
      }
      if (!current()) return false;
    }
    cleanupFloor.current = null;
    setLocationCleanupRequired(locationStopPending.current);
    appliedProfile.current = profile ? { credential, profile } : null;
    if (signedInUser.current !== null && signedInUser.current !== data.user.id) clearHomeDestination();
    signedInUser.current = data.user.id;
    setShopCartUser(data.user.id);
    const advertised = parseEnabledServices(data.capabilities?.enabledServices);
    if (advertised) {
      setPublicEnabledServices(advertised);
      void storage.set('wind.lastEnabledServices', JSON.stringify(advertised)).catch(() => {});
    }
    const serialized = JSON.stringify(data);
    if (meRef.current === null || lastMe.current?.credential !== credential || lastMe.current.json !== serialized) {
      lastMe.current = { credential, json: serialized };
      meRef.current = data;
      setMe(data);
    }
    setRecoveryGate(null);
    return true;
  }, []);

  const applyRuntimeConfig = useCallback((config: unknown, expectedRevision: number) => {
    if (expectedRevision !== apiSessionRevision()) return;
    const serialized = JSON.stringify(config);
    if (lastRuntimeJson.current === serialized) return;
    configureRuntime(config, Date.now() + serverOffset());
    lastRuntimeJson.current = serialized;
  }, []);

  const refresh = useCallback(async (reportFailure = false) => {
    const revision = apiSessionRevision();
    syncInFlight.current = null;
    try {
      // Test icons obtain real, role-scoped sessions through the regular login API.
      // A cold launch also recovers after testing logout or password/session revocation.
      let data: Me;
      let readSeq: number;
      let configuredRevision = revision;
      if (phoneTest) {
        if (revokedCredential.current || endingCredential.current) return;
        await finishLocationCleanup();
        if (revision !== apiSessionRevision() || revokedCredential.current || endingCredential.current) return;
        const { token, ...account } = await api<Me & { token: string }>('/auth/login', {
          identifier: phoneTest.identifier, password: phoneTest.password,
        });
        if (account.user.role !== phoneTest.role) throw new Error('Phone test role mismatch');
        const saved = await storage.exclusive(async () => {
          if (revision !== apiSessionRevision() || revokedCredential.current || endingCredential.current) return false;
          const previousStored = await storage.get('token').catch(() => null);
          if (revision !== apiSessionRevision() || revokedCredential.current || endingCredential.current) return false;
          await storage.set('token', token);
          if (revision !== apiSessionRevision() || revokedCredential.current || endingCredential.current) {
            await storage.set('token', previousStored).catch(() => {});
            return false;
          }
          configureApi(token, expired);
          configuredRevision = apiSessionRevision();
          return true;
        });
        if (!saved || configuredRevision !== apiSessionRevision() || revokedCredential.current || endingCredential.current || token !== apiSessionCredential()) return;
        readSeq = ++accountReadSeq.current;
        data = account;
      } else {
        // The launch request clears server availability even while the native task is stopping.
        const credential = apiSessionCredential();
        readSeq = ++accountReadSeq.current;
        const account = credential && credential !== revokedCredential.current && endingCredential.current?.credential !== credential
          ? api<Me>(firstAccountLoad.current ? '/me?launch=1' : '/me') : null;
        const [restored, cleanup] = await Promise.allSettled([account, finishLocationCleanup()]);
        if (cleanup.status === 'rejected') throw cleanup.reason;
        if (restored.status === 'rejected') throw restored.reason;
        if (!restored.value) return;
        data = restored.value;
      }
      if (configuredRevision !== apiSessionRevision()) return;
      if (!await receiveAccount(data, configuredRevision, readSeq)) return;
      firstAccountLoad.current = false;
      accountReadAt.current = Date.now();
      setOffline(false);
      setOfflineSummary(null);
      const configRevision = apiSessionRevision();
      void api<unknown>('/runtime/configuration').then(config => {
        applyRuntimeConfig(config, configRevision);
      }).catch(() => {});
      accountLoaded.current = true;
    } catch (error) {
      if (!phoneTest && revision !== apiSessionRevision() && !(error instanceof OfflineScopeError && error.atRevision === apiSessionRevision())) return;
      // A failed refresh under a working screen is a blip the screen's own polling rides out: only a launch that could
      // not reach the account has nothing to show. That screen keeps trying by itself, below.
      if (!accountLoaded.current && (phoneTest || errorCode(error) === 'network' || (error instanceof ApiError && (error.status ?? 0) >= 500))) setOffline(true);
      if (reportFailure === true) throw error;
    }
  }, [expired, receiveAccount, finishLocationCleanup, applyRuntimeConfig]);

  // Read-only account sync for an already-authenticated session (including dedicated phone QA builds):
  // reads GET /me through receiveAccount() without posting /auth/login, reconfiguring credentials, or
  // writing token storage, and deduplicates concurrent in-flight reads per session revision.
  const refreshAccount = useCallback(async () => {
    const credential = apiSessionCredential();
    if (!credential || credential === revokedCredential.current || endingCredential.current?.credential === credential) return;
    const revision = apiSessionRevision();
    if (syncInFlight.current?.revision === revision && syncInFlight.current.seq === accountReadSeq.current) return syncInFlight.current.run;
    const seq = ++accountReadSeq.current;
    const run = api<Me>('/me')
      .then(data => receiveAccount(data, revision, seq))
      .then(() => undefined, () => undefined)
      .finally(() => { if (syncInFlight.current?.run === run) syncInFlight.current = null; });
    syncInFlight.current = { revision, seq, run };
    return run;
  }, [receiveAccount]);
  useEffect(() => {
    if (!offline) return;
    // One read at a time: on a slow link the account itself takes longer than the interval, and stacked reads slow each other.
    let reading = false;
    let active = AppState.currentState == null || AppState.currentState === 'active';
    let timer: ReturnType<typeof setInterval> | undefined;
    const poll = () => {
      if (!active || reading) return;
      reading = true;
      void refresh().finally(() => { reading = false; });
    };
    const start = () => { timer ??= setInterval(poll, 6_000); };
    const stop = () => { if (timer !== undefined) { clearInterval(timer); timer = undefined; } };
    if (active) start();
    const sub = AppState.addEventListener('change', state => {
      const next = state === 'active';
      if (next === active) return;
      active = next;
      if (active) { start(); poll(); } else stop();
    });
    return () => { stop(); sub.remove(); };
  }, [offline, refresh]);

  // The server refused a write because this session is in another profile now, as after a switch whose reply was lost: read which
  // one at once, rather than refuse every tap until the next minute's read.
  useEffect(() => subscribeModeChanged(() => { void refreshAccount(); }), [refreshAccount]);

  useEffect(() => {
    (async () => {
      void validatePresenceContextOnLaunch().catch(() => {});
      const [token, saved, seen] = await Promise.all([
        storage.get('token').catch(() => null), storage.get('language').catch(() => null), storage.get('onboarded').catch(() => null),
      ]);
      if (!webLanguage && (saved === 'ar' || saved === 'en')) setLanguageState(saved);
      // No session on this device: no recovery record can exist, so no native deadline may outlive it (A14).
      if (!token && !phoneTest) await deadlineWake.clear().catch(() => {});
      // Anyone who ever signed in on this device has seen the app; only a fresh install gets the welcome slides.
      setOnboarded(!!phoneTest || seen === '1' || !!token);
      if (phoneTest || token) {
        // Refresh older native token accessibility while the app is open, before starting any tracker.
        if (token && Platform.OS !== 'web') await storage.set('token', token).catch(() => {});
        configureApi(token, expired);
        // The saved read-only summary appears only if the account cannot be reached (refresh clears it on success),
        // so an online launch never flashes the offline screen.
        if (!phoneTest) setOfflineSummary(await savedOfflineSummary().catch(error => { console.warn(`wind.offline-summary.read: ${(error as Error)?.message ?? 'unknown'} / ${((error as Error)?.cause as Error)?.name ?? 'no cause'}`); return null; }));
      }
      await refresh();
      setReady(true);
    })();
  }, [expired, refresh]);

  // A14: an Android alarm, reboot, unlock, clock or timezone change only asks this foreground session to re-read the
  // account and drop the saved summary. It never replays a command, sends a write or revives an assignment.
  useEffect(() => {
    if (!ready || phoneTest) return; // phone-test refresh signs in again; those builds keep plain foreground recovery
    const reconcile = createDeadlineReconciler({
      revision: apiSessionRevision, active: () => AppState.currentState === 'active' && !!apiSessionCredential(),
      read: pendingRecoveryWake, acknowledge: acknowledgeRecoveryWake,
      // Success clears the saved summary and re-reads the account; a failure throws, so the wake stays pending.
      reconcile: () => refresh(true),
    });
    const check = () => { void reconcile().catch(() => {}); };
    check();
    const wake = deadlineWake.subscribe(check);
    const active = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    return () => { wake?.remove(); active.remove(); };
  }, [ready, refresh]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const changed = (event: StorageEvent) => {
      if (event.key !== 'token' || event.newValue === apiSessionCredential()) return;
      const endedUser = signedInUser.current;
      // A token event cannot distinguish chosen sign-out from forced expiry or a replacement same-account session.
      // Chosen sign-out already purges the durable key in forget(true); this event only retires this tab's memory.
      if (endedUser) void dropAccountOutboxStore(endedUser).catch(() => {});
      if (endedUser && event.newValue === null) void clearHomePlacesCache(endedUser).catch(() => {});
      invalidateApiSessionActions(); configureRecoveryActor(null); resetRuntime(); retryMapProviders(); clientDiagnostics.clear();
      accountLoaded.current = false;
      appliedProfile.current = null;
      cleanupFloor.current = null;
      syncInFlight.current = null;
      endingCredential.current = null;
      lastMe.current = null;
      lastRuntimeJson.current = null;
      meRef.current = null;
      signedInUser.current = null;
      setShopCartUser(null);
      clearHomeDestination();
      appliedAccountSeq.current = ++accountReadSeq.current;
      appliedMutationSeq.current = ++mutationSeq.current;
      setLocationCleanupRequired(false);
      setMe(null); setOffline(false); setOfflineSummary(null); setRecoveryGate(null);
      void stopBackgroundLocation().catch(() => {}); void stopPresence().catch(() => {});
      configureApi(event.newValue, expired);
      if (event.newValue) void refresh();
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [expired, refresh]);

  // Web: tell the browser the page language, or Chrome offers to "translate from English". Not dir: rows are flipped in code.
  useEffect(() => { if (Platform.OS === 'web') document.documentElement.lang = language; }, [language]);

  // Approvals, plan activations and tariff changes happen on the server: pick them up on foreground and every minute.
  // Quiet on purpose: a network blip mid-form must not swap the app for the offline screen.
  const signedIn = !!me;
  const webCredential = Platform.OS === 'web' && signedIn ? apiSessionCredential() : null;
  useEffect(() => {
    if (webCredential) void refreshPush(language).catch(() => {});
  }, [webCredential, language]);
  // Captains and staff are asked at once: job alerts are their work. Customers are asked after an order, merchants in merchant mode.
  const askAtSignIn = !!me && me.user.role !== 'customer';
  useEffect(() => {
    if (!signedIn) return;
    const stopDiagnostics = startDiagnosticDelivery();
    // T37: a relaunch into an existing session re-authorizes this device's push destination against the
    // current session (registering is idempotent; failures keep the polling fallback).
    void registerNativePush(language, askAtSignIn ? 'always' : false);
    // A server that turns push delivery on or off reaches a running phone within 10 minutes or at its next foreground.
    let pushCheckedAt = Date.now();
    // Updater form: a reply landing after sign-out must not bring the session back.
    const quiet = () => {
      const credential = apiSessionCredential();
      if (!credential || credential === revokedCredential.current || endingCredential.current?.credential === credential) return;
      const revision = apiSessionRevision();
      syncInFlight.current = null;
      const seq = ++accountReadSeq.current;
      void api<Me>('/me').then(data => receiveAccount(data, revision, seq)).catch(() => {});
      void api<unknown>('/runtime/configuration').then(config => {
        applyRuntimeConfig(config, revision);
      }).catch(() => {});
    };
    let active = AppState.currentState == null || AppState.currentState === 'active';
    let timer: ReturnType<typeof setInterval> | undefined;
    const tick = () => {
      if (!active) return;
      quiet();
      if (Date.now() - pushCheckedAt >= 10 * 60_000) { pushCheckedAt = Date.now(); void registerNativePush(language, false); }
    };
    const start = () => { timer ??= setInterval(tick, 60_000); };
    const stop = () => { if (timer !== undefined) { clearInterval(timer); timer = undefined; } };
    // A launch has just read both. A sign-in has not.
    if (active && Date.now() - accountReadAt.current > 5_000) quiet();
    if (active) start();
    const sub = AppState.addEventListener('change', state => {
      const next = state === 'active';
      if (next === active) return;
      active = next;
      if (!active) { stop(); return; }
      start();
      quiet();
      pushCheckedAt = Date.now();
      void registerNativePush(language, false);
    });
    return () => { stopDiagnostics(); stop(); sub.remove(); };
  }, [signedIn, language, askAtSignIn, receiveAccount, applyRuntimeConfig]);

  const updateProfile = useCallback(async (path: string, input: object, arrived: (profile: Me['accountProfile']) => boolean) => {
    const activeProfile = meRef.current?.accountProfile;
    if (!activeProfile) throw new ApiError('profile_not_active');
    const credential = apiSessionCredential();
    const revision = apiSessionRevision();
    const mutSeq = ++mutationSeq.current;
    syncInFlight.current = null;
    let data: Me;
    try { data = await api<Me>(path, { ...input, expectedRevision: activeProfile.revision }); }
    catch (error) {
      const code = errorCode(error);
      const ambiguous = error instanceof ApiError && ((error.status ?? 0) >= 500 || ['network', 'mode_changed', 'session_changed'].includes(code));
      if (!ambiguous || credential !== apiSessionCredential()) throw error;
      const recoveryRevision = apiSessionRevision();
      const recoverySeq = ++accountReadSeq.current;
      data = await api<Me>('/me');
      if (credential !== apiSessionCredential() || !await receiveAccount(data, recoveryRevision, recoverySeq, mutSeq)) throw new ApiError('session_changed');
      if (!arrived(data.accountProfile)) {
        throw error;
      }
      return;
    }
    if (credential !== apiSessionCredential() || revision !== apiSessionRevision() || mutSeq < appliedMutationSeq.current) throw new ApiError('session_changed');
    const applySeq = ++accountReadSeq.current;
    if (!await receiveAccount(data, revision, applySeq, mutSeq)) throw new ApiError('session_changed');
  }, [receiveAccount]);

  const switchMode = useCallback((mode: AccountMode) =>
    updateProfile('/session/mode', { mode }, profile => profile?.mode === mode), [updateProfile]);

  const setCaptainOnline = useCallback((online: boolean) =>
    updateProfile('/session/captain/availability', { online }, profile => profile?.mode === 'captain' && profile.captainOnline === online), [updateProfile]);

  const finishOnboarding = useCallback(() => {
    setOnboarded(true);
    void storage.set('onboarded', '1').catch(() => {});
  }, []);

  const setLanguage = useCallback((next: Language) => {
    const apply = () => {
      languageRef.current = next;
      setLanguageState(next);
      void storage.set('language', next).catch(() => {});
    };
    // The web fetches the other dictionary first. When that file belongs to an older release, the reload opens in the new language.
    if (loadLanguage) void loadLanguage(next).then(apply, async error => {
      await storage.set('language', next).catch(() => {});
      if (!reloadForRelease(error)) await storage.set('language', languageRef.current).catch(() => {});
    });
    else apply();
  }, []);

  const signIn = useCallback(async ({ token, ...data }: Me & { token: string }) => {
    const previousCredential = apiSessionCredential();
    const previousUser = signedInUser.current;
    try { await storage.exclusive(() => storage.set('token', token, true)); } catch { throw new ApiError('session_save_failed'); }
    if (previousUser !== null && (previousCredential !== token || previousUser !== data.user.id)) {
      await dropAccountOutboxStore(previousUser).catch(() => {});
      await clearHomePlacesCache(previousUser).catch(() => {});
    }
    takeAuthNotice(); // a completed sign-in never leaves an older session-ended notice pending
    // A confirmed replacement can wait on the old captain's native cleanup. Never expose that captain's
    // state or let new cache writes inherit the old actor while the API already uses the new credential.
    if (apiSessionCredential() && (apiSessionCredential() !== token || (signedInUser.current !== null && signedInUser.current !== data.user.id))) {
      configureRecoveryActor(null);
      lastMe.current = null; meRef.current = null; signedInUser.current = null; setMe(null);
      setShopCartUser(null); clearHomeDestination();
      accountLoaded.current = false; accountReadAt.current = 0;
    }
    // Old recovery records remain encrypted under the old credential if sign-in replaces it.
    resetRuntime(); retryMapProviders(); setOfflineSummary(null);
    lastRuntimeJson.current = null;
    clientDiagnostics.clear();
    ++signOutSeq.current;
    setSigningOutState(false);
    const revBeforeConfigure = apiSessionRevision();
    configureApi(token, expired);
    setApiSessionSigningOut(false);
    if (apiSessionRevision() === revBeforeConfigure) {
      configureApiModeRevision(undefined);
      invalidateApiSessionActions();
    }
    endingCredential.current = null;
    syncInFlight.current = null;
    void storage.set('onboarded', '1').catch(() => {});
    setOnboarded(true);
    firstAccountLoad.current = false;
    if (!await receiveAccount(data, apiSessionRevision(), ++accountReadSeq.current)) return;
    accountLoaded.current = true;
    setOffline(false);
    void registerNativePush(languageRef.current, data.user.role !== 'customer' ? 'always' : false);
  }, [expired, receiveAccount]);

  const signOut = useCallback(async () => {
    const seq = ++signOutSeq.current;
    setSigningOutState(true);
    takeAuthNotice(); // a normal sign-out never shows a leftover session-ended message
    const endedCredential = apiSessionCredential();
    syncInFlight.current = null;
    // Mark sign-out active before bumping sessionRevision so revision subscribers never refetch with the outgoing credential.
    setApiSessionSigningOut(true);
    invalidateApiSessionActions();
    const revision = apiSessionRevision();
    if (endedCredential) endingCredential.current = { credential: endedCredential, revision };
    const current = async () => {
      if (revision !== apiSessionRevision() || endedCredential !== apiSessionCredential()) return false;
      let stored: string | null;
      try { stored = await storage.exclusive(() => storage.get('token', true)); } catch { throw new ApiError('session_remove_failed'); }
      return revision === apiSessionRevision() && endedCredential === apiSessionCredential() && stored === endedCredential;
    };
    try {
      if (!await current()) return;
      // Give the server a short opportunity to revoke, but never hold sign-out on a failed network.
      await Promise.race([stopPresence().catch(() => false), new Promise(resolve => setTimeout(resolve, 5000))]);
      if (!await current()) return;
      await unregisterNativePush().catch(() => {});
      if (!await current()) return;
      await forget(true);
    } finally {
      if (endedCredential && endingCredential.current?.credential === endedCredential && endingCredential.current.revision === revision) {
        endingCredential.current = null;
      }
      if (signOutSeq.current === seq) {
        setApiSessionSigningOut(false);
        setSigningOutState(false);
      }
    }
  }, [forget]);

  const isSigningOut = endingSession || signingOutState;
  const isReady = ready && !endingSession;
  const value = useMemo<Session>(() => ({
    // Sign-in requests use the API session revision. Wait until the old credential is detached before exposing Auth.
    ready: isReady, signingOut: isSigningOut, offline, locationCleanupRequired, recoveryGate, offlineSummary, me, publicEnabledServices, market, paymentMethods, language, refresh, refreshAccount, forget: ended, onboarded,
    switchMode, setCaptainOnline, finishOnboarding, setLanguage, signIn, signOut,
  }), [isReady, isSigningOut, offline, locationCleanupRequired, recoveryGate, offlineSummary, me, publicEnabledServices, market, paymentMethods, language, refresh, refreshAccount, ended, onboarded,
    switchMode, setCaptainOnline, finishOnboarding, setLanguage, signIn, signOut]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useSession() {
  const session = useContext(Context);
  if (!session) throw new Error('SessionProvider is missing');
  return session;
}
