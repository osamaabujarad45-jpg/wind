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

type SessionRefs = {
  accountLoaded: React.MutableRefObject<boolean>;
  accountReadAt: React.MutableRefObject<number>;
  firstAccountLoad: React.MutableRefObject<boolean>;
  locationStopPending: React.MutableRefObject<boolean>;
  locationStop: React.MutableRefObject<Promise<void> | null>;
  meRef: React.MutableRefObject<Me | null>;
  lastMe: React.MutableRefObject<{ credential: string; json: string } | null>;
  lastRuntimeJson: React.MutableRefObject<string | null>;
  revokedCredential: React.MutableRefObject<string | null>;
  endingCredential: React.MutableRefObject<{ credential: string; revision: number } | null>;
  signOutSeq: React.MutableRefObject<number>;
  appliedProfile: React.MutableRefObject<{ credential: string | null; profile: NonNullable<Me['accountProfile']> } | null>;
  cleanupFloor: React.MutableRefObject<number | null>;
  syncInFlight: React.MutableRefObject<{ revision: number; seq: number; run: Promise<void> } | null>;
  accountReadSeq: React.MutableRefObject<number>;
  appliedAccountSeq: React.MutableRefObject<number>;
  mutationSeq: React.MutableRefObject<number>;
  appliedMutationSeq: React.MutableRefObject<number>;
  signedInUser: React.MutableRefObject<number | null>;
  lastPaymentMethodsJson: React.MutableRefObject<string>;
  languageRef: React.MutableRefObject<Language>;
};

type SessionSetters = {
  setReady: React.Dispatch<React.SetStateAction<boolean>>;
  setOffline: React.Dispatch<React.SetStateAction<boolean>>;
  setRecoveryGate: React.Dispatch<React.SetStateAction<'checking' | 'blocked' | null>>;
  setOfflineSummary: React.Dispatch<React.SetStateAction<OfflineSummary | null>>;
  setMe: React.Dispatch<React.SetStateAction<Me | null>>;
  setEndingSession: React.Dispatch<React.SetStateAction<boolean>>;
  setSigningOutState: React.Dispatch<React.SetStateAction<boolean>>;
  setLocationCleanupRequired: React.Dispatch<React.SetStateAction<boolean>>;
  setOnboarded: React.Dispatch<React.SetStateAction<boolean>>;
  setPublicEnabledServices: React.Dispatch<React.SetStateAction<Service[] | null>>;
  setMarket: React.Dispatch<React.SetStateAction<MarketPack>>;
  setPaymentMethods: React.Dispatch<React.SetStateAction<MarketPaymentMethods>>;
  setLanguageState: React.Dispatch<React.SetStateAction<Language>>;
};

function isUsableCredential(credential: string | null, refs: SessionRefs): credential is string {
  if (!credential) return false;
  if (credential === refs.revokedCredential.current) return false;
  return refs.endingCredential.current?.credential !== credential;
}

function isProfileBlocked(refs: SessionRefs): boolean {
  return Boolean(refs.revokedCredential.current || refs.endingCredential.current);
}

function isAmbiguousMutationError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if ((error.status ?? 0) >= 500) return true;
  return ['network', 'mode_changed', 'session_changed'].includes(errorCode(error));
}

function isOfflineLaunchError(error: unknown): boolean {
  if (phoneTest || errorCode(error) === 'network') return true;
  return error instanceof ApiError && (error.status ?? 0) >= 500;
}

function shouldMaskOutgoingProfile(outgoing: Me | null, accountLoaded: boolean, data: Me): boolean {
  if (!outgoing) return !accountLoaded;
  if (outgoing.user.id !== data.user.id || outgoing.user.role !== data.user.role) return true;
  return outgoing.user.status !== data.user.status || outgoing.accountProfile?.mode !== data.accountProfile?.mode;
}

function isLeavingCaptainMode(opts: {
  previous: SessionRefs['appliedProfile']['current'];
  profile: Me['accountProfile'];
  credential: string;
  cleanupFloor: number | null;
}): boolean {
  if (opts.previous?.profile.mode !== 'captain') return false;
  if (opts.profile?.mode !== 'captain' || opts.previous.credential !== opts.credential) return true;
  return opts.cleanupFloor != null;
}

function isStaleAccountReply(opts: {
  refs: SessionRefs; credential: string; requestRevision: number;
  readSeq?: number; profile: Me['accountProfile'];
}): boolean {
  if (opts.requestRevision !== apiSessionRevision()) return true;
  if (opts.readSeq !== undefined && opts.readSeq < opts.refs.appliedAccountSeq.current) return true;
  const previous = opts.refs.appliedProfile.current;
  if (!previous || previous.credential !== opts.credential) return false;
  if (!opts.profile) return false;
  if (opts.profile.revision < previous.profile.revision) return true;
  const floor = opts.refs.cleanupFloor.current;
  return floor != null && opts.profile.revision < floor;
}

function publishAdvertisedServices(raw: unknown, setPublicEnabledServices: SessionSetters['setPublicEnabledServices']) {
  const advertised = parseEnabledServices(raw);
  if (!advertised) return;
  setPublicEnabledServices(advertised);
  void storage.set('wind.lastEnabledServices', JSON.stringify(advertised)).catch(() => {});
}

function clearVolatileSessionState(refs: SessionRefs, setters: SessionSetters) {
  configureRecoveryActor(null); resetRuntime(); retryMapProviders(); clientDiagnostics.clear();
  refs.appliedProfile.current = null;
  refs.cleanupFloor.current = null;
  refs.syncInFlight.current = null;
  refs.endingCredential.current = null;
  refs.lastMe.current = null;
  refs.lastRuntimeJson.current = null;
  refs.meRef.current = null;
  refs.signedInUser.current = null;
  setShopCartUser(null);
  clearHomeDestination();
  refs.appliedAccountSeq.current = ++refs.accountReadSeq.current;
  refs.appliedMutationSeq.current = ++refs.mutationSeq.current;
  refs.accountLoaded.current = false;
  setters.setMe(null);
  setters.setOffline(false);
  setters.setOfflineSummary(null);
  setters.setRecoveryGate(null);
}

function hydrateCachedServices(isMounted: () => boolean, setPublicEnabledServices: SessionSetters['setPublicEnabledServices']) {
  void storage.get('wind.lastEnabledServices').then(raw => {
    if (!isMounted() || !raw) return;
    try {
      const cached = parseEnabledServices(JSON.parse(raw));
      if (cached) setPublicEnabledServices(prev => prev ?? cached);
    } catch { /* ignore corrupt cache */ }
  }).catch(() => {});
}

function startMarketDiscoveryEffect(refs: SessionRefs, setters: SessionSetters): () => void {
  let mounted = true;
  hydrateCachedServices(() => mounted, setters.setPublicEnabledServices);
  const marketRequest = api<unknown>('/markets').then(payload => {
    if (mounted) publishAdvertisedServices((payload as { enabledServices?: unknown } | null)?.enabledServices, setters.setPublicEnabledServices);
    return resolveSessionMarket(payload);
  }, () => activeMarket());
  const methodsRequest = api<unknown>('/payments/methods').catch(() => null);
  const publishMethods = (next: MarketPaymentMethods) => {
    const serialized = JSON.stringify(next);
    if (refs.lastPaymentMethodsJson.current === serialized) return;
    refs.lastPaymentMethodsJson.current = serialized;
    setters.setPaymentMethods(next);
  };
  void marketRequest.then(nextMarket => {
    if (!mounted) return;
    setters.setMarket(prev => prev.id === nextMarket.id ? prev : nextMarket);
    publishMethods(resolveMarketPaymentRails(nextMarket));
    void methodsRequest.then(payload => { if (mounted) publishMethods(resolveSessionPaymentMethods(payload, nextMarket)); });
  });
  return () => { mounted = false; };
}

function startForegroundPoller(tick: (isActive: () => boolean) => void, intervalMs: number, runOnResume?: (isActive: () => boolean) => void): () => void {
  let active = AppState.currentState == null || AppState.currentState === 'active';
  let timer: ReturnType<typeof setInterval> | undefined;
  const isActive = () => active;
  const runTick = () => { if (!active) return; tick(isActive); };
  const start = () => { timer ??= setInterval(runTick, intervalMs); };
  const stop = () => { if (timer !== undefined) { clearInterval(timer); timer = undefined; } };
  if (active) start();
  const sub = AppState.addEventListener('change', state => {
    const next = state === 'active';
    if (next === active) return;
    active = next;
    if (!active) { stop(); return; }
    start();
    runOnResume?.(isActive);
  });
  return () => { stop(); sub.remove(); };
}

function createOfflinePoller(refresh: () => Promise<void>): () => void {
  let reading = false;
  const poll = (isActive: () => boolean) => {
    if (!isActive() || reading) return;
    reading = true;
    void refresh().finally(() => { reading = false; });
  };
  return startForegroundPoller(poll, 6_000, poll);
}

function isTokenUnchanged(stored: string | null, endedCredential: string | null): boolean {
  return stored === null || stored === endedCredential;
}

async function clearTokenUnderLock(endedCredential: string | null, current: () => boolean): Promise<boolean> {
  let stored = await storage.get('token', true);
  if (!current() || !isTokenUnchanged(stored, endedCredential)) return false;
  if (Platform.OS === 'web') {
    await dropLocalPush().catch(() => {});
    if (!current()) return false;
  }
  if (stored === null) return true;
  await storage.set('token', null, true);
  if (!current()) return false;
  stored = await storage.get('token', true);
  return current() && stored === null;
}

async function removeStoredToken(endedCredential: string | null, current: () => boolean): Promise<boolean> {
  try { return await storage.exclusive(() => clearTokenUnderLock(endedCredential, current)); }
  catch { throw new ApiError('session_remove_failed'); }
}

async function awaitRecoveryScope(opts: {
  recoveryReconciled: Promise<void> | void; current: () => boolean; leavingCaptain: boolean;
  scope: number; refs: SessionRefs; setters: SessionSetters;
}): Promise<boolean> {
  if (!opts.recoveryReconciled) return true;
  try { await opts.recoveryReconciled; }
  catch {
    if (!opts.current()) return false;
    opts.refs.accountLoaded.current = false; opts.refs.lastMe.current = null; opts.refs.meRef.current = null;
    opts.setters.setMe(null); opts.setters.setOfflineSummary(null); opts.setters.setRecoveryGate('blocked');
    if (opts.leavingCaptain) void stopBackgroundLocation().catch(() => { if (opts.current()) opts.setters.setLocationCleanupRequired(true); });
    throw new OfflineScopeError(opts.scope);
  }
  return opts.current();
}

async function stopCaptainLocationIfLeaving(opts: {
  leavingCaptain: boolean; current: () => boolean; setters: SessionSetters;
}): Promise<boolean> {
  if (!opts.leavingCaptain) return true;
  try { await stopBackgroundLocation(); }
  catch {
    if (!opts.current()) return false;
    opts.setters.setRecoveryGate(null); opts.setters.setLocationCleanupRequired(true);
    throw new ApiError('profile_location_cleanup');
  }
  return opts.current();
}

function shouldPublishMe(refs: SessionRefs, credential: string, serialized: string): boolean {
  if (refs.meRef.current === null) return true;
  const last = refs.lastMe.current;
  if (!last || last.credential !== credential) return true;
  return last.json !== serialized;
}

function commitMeSnapshot(opts: { data: Me; credential: string; refs: SessionRefs; setters: SessionSetters }) {
  opts.refs.cleanupFloor.current = null;
  opts.setters.setLocationCleanupRequired(opts.refs.locationStopPending.current);
  const profile = opts.data.accountProfile;
  opts.refs.appliedProfile.current = profile ? { credential: opts.credential, profile } : null;
  if (opts.refs.signedInUser.current !== null && opts.refs.signedInUser.current !== opts.data.user.id) clearHomeDestination();
  opts.refs.signedInUser.current = opts.data.user.id;
  setShopCartUser(opts.data.user.id);
  publishAdvertisedServices(opts.data.capabilities?.enabledServices, opts.setters.setPublicEnabledServices);
  const serialized = JSON.stringify(opts.data);
  if (shouldPublishMe(opts.refs, opts.credential, serialized)) {
    opts.refs.lastMe.current = { credential: opts.credential, json: serialized };
    opts.refs.meRef.current = opts.data;
    opts.setters.setMe(opts.data);
  }
  opts.setters.setRecoveryGate(null);
}

function advanceAccountSeqs(refs: SessionRefs, readSeq?: number, mutSeq?: number) {
  if (readSeq !== undefined && readSeq > refs.appliedAccountSeq.current) refs.appliedAccountSeq.current = readSeq;
  if (mutSeq !== undefined && mutSeq > refs.appliedMutationSeq.current) refs.appliedMutationSeq.current = mutSeq;
}

function isAccountScopeLive(opts: { scope: number; credential: string; refs: SessionRefs; readSeq?: number }): boolean {
  if (opts.scope !== apiSessionRevision()) return false;
  if (opts.credential !== apiSessionCredential()) return false;
  if (!isUsableCredential(opts.credential, opts.refs)) return false;
  return opts.readSeq === undefined || opts.readSeq >= opts.refs.appliedAccountSeq.current;
}

function checkCaptainExit(refs: SessionRefs, credential: string, profile: Me['accountProfile']): boolean {
  const leavingCaptain = isLeavingCaptainMode({ previous: refs.appliedProfile.current, profile, credential, cleanupFloor: refs.cleanupFloor.current });
  if (leavingCaptain) {
    refs.cleanupFloor.current = profile?.revision ?? refs.appliedProfile.current!.profile.revision;
    suspendPresence();
  }
  return leavingCaptain;
}

async function applyAccountSnapshot(opts: {
  data: Me; requestRevision: number; readSeq?: number; mutSeq?: number; refs: SessionRefs; setters: SessionSetters;
}): Promise<boolean> {
  const credential = apiSessionCredential();
  if (!isUsableCredential(credential, opts.refs)) return false;
  const profile = opts.data.accountProfile;
  if (isStaleAccountReply({ refs: opts.refs, credential, requestRevision: opts.requestRevision, readSeq: opts.readSeq, profile })) return false;
  if (shouldMaskOutgoingProfile(opts.refs.meRef.current, opts.refs.accountLoaded.current, opts.data)) opts.setters.setRecoveryGate('checking');
  const leavingCaptain = checkCaptainExit(opts.refs, credential, profile);
  advanceAccountSeqs(opts.refs, opts.readSeq, opts.mutSeq);
  configureApiModeRevision(profile?.revision);
  const recoveryReconciled = configureRecoveryActor(opts.data.user, profile?.mode);
  const scope = apiSessionRevision();
  const current = () => isAccountScopeLive({ scope, credential, refs: opts.refs, readSeq: opts.readSeq });
  if (!await awaitRecoveryScope({ recoveryReconciled, current, leavingCaptain, scope, refs: opts.refs, setters: opts.setters })) return false;
  if (!await stopCaptainLocationIfLeaving({ leavingCaptain, current, setters: opts.setters })) return false;
  commitMeSnapshot({ data: opts.data, credential, refs: opts.refs, setters: opts.setters });
  return true;
}

function isPhoneTestRevisionStale(revision: number, refs: SessionRefs): boolean {
  return revision !== apiSessionRevision() || isProfileBlocked(refs);
}

async function savePhoneTestToken(opts: { token: string; revision: number; expired: () => void; refs: SessionRefs }): Promise<number | null> {
  let configuredRevision = opts.revision;
  const saved = await storage.exclusive(async () => {
    if (isPhoneTestRevisionStale(opts.revision, opts.refs)) return false;
    const previousStored = await storage.get('token').catch(() => null);
    if (isPhoneTestRevisionStale(opts.revision, opts.refs)) return false;
    await storage.set('token', opts.token);
    if (isPhoneTestRevisionStale(opts.revision, opts.refs)) {
      await storage.set('token', previousStored).catch(() => {});
      return false;
    }
    configureApi(opts.token, opts.expired);
    configuredRevision = apiSessionRevision();
    return true;
  });
  if (!saved || isPhoneTestRevisionStale(configuredRevision, opts.refs)) return null;
  return opts.token === apiSessionCredential() ? configuredRevision : null;
}

async function fetchPhoneTestAccount(opts: { revision: number; expired: () => void; refs: SessionRefs; finishLocationCleanup: () => Promise<void> }) {
  if (isProfileBlocked(opts.refs)) return null;
  await opts.finishLocationCleanup();
  if (isPhoneTestRevisionStale(opts.revision, opts.refs)) return null;
  const { token, ...account } = await api<Me & { token: string }>('/auth/login', { identifier: phoneTest!.identifier, password: phoneTest!.password });
  if (account.user.role !== phoneTest!.role) throw new Error('Phone test role mismatch');
  const configuredRevision = await savePhoneTestToken({ token, revision: opts.revision, expired: opts.expired, refs: opts.refs });
  if (configuredRevision === null) return null;
  return { data: account, readSeq: ++opts.refs.accountReadSeq.current, configuredRevision };
}

async function fetchAccountForRefresh(opts: {
  revision: number; expired: () => void; refs: SessionRefs; finishLocationCleanup: () => Promise<void>;
}): Promise<{ data: Me; readSeq: number; configuredRevision: number } | null> {
  if (phoneTest) return fetchPhoneTestAccount(opts);
  const credential = apiSessionCredential();
  const readSeq = ++opts.refs.accountReadSeq.current;
  const path = opts.refs.firstAccountLoad.current ? '/me?launch=1' : '/me';
  const account = isUsableCredential(credential, opts.refs) ? api<Me>(path) : null;
  const [restored, cleanup] = await Promise.allSettled([account, opts.finishLocationCleanup()]);
  if (cleanup.status === 'rejected') throw cleanup.reason;
  if (restored.status === 'rejected') throw restored.reason;
  return restored.value ? { data: restored.value, readSeq, configuredRevision: opts.revision } : null;
}

function logOfflineSummaryReadError(error: unknown): null {
  const err = error as Error | undefined;
  const cause = (err?.cause as Error | undefined)?.name ?? 'no cause';
  console.warn(`wind.offline-summary.read: ${err?.message ?? 'unknown'} / ${cause}`);
  return null;
}

async function restoreSessionCredentials(token: string | null, expired: () => void, setters: SessionSetters) {
  if (token && Platform.OS !== 'web') await storage.set('token', token).catch(() => {});
  configureApi(token, expired);
  if (!phoneTest) setters.setOfflineSummary(await savedOfflineSummary().catch(logOfflineSummaryReadError));
}

function applySavedLanguage(saved: string | null, setLanguageState: SessionSetters['setLanguageState']) {
  if (webLanguage) return;
  if (saved === 'ar' || saved === 'en') setLanguageState(saved);
}

async function readLaunchStorage() {
  const [token, saved, seen] = await Promise.all([
    storage.get('token').catch(() => null), storage.get('language').catch(() => null), storage.get('onboarded').catch(() => null),
  ]);
  return { token, saved, seen };
}

async function runLaunchSequence(opts: { expired: () => void; refresh: () => Promise<void>; setters: SessionSetters }) {
  void validatePresenceContextOnLaunch().catch(() => {});
  const { token, saved, seen } = await readLaunchStorage();
  applySavedLanguage(saved, opts.setters.setLanguageState);
  if (!token && !phoneTest) await deadlineWake.clear().catch(() => {});
  opts.setters.setOnboarded(Boolean(phoneTest || seen === '1' || token));
  if (phoneTest || token) await restoreSessionCredentials(token, opts.expired, opts.setters);
  await opts.refresh();
  opts.setters.setReady(true);
}

function isAppForeground(): boolean {
  return AppState.currentState == null || AppState.currentState === 'active';
}

function runQuietAccountSync(opts: {
  refs: SessionRefs;
  receiveAccount: (data: Me, reqRev: number, readSeq?: number) => Promise<boolean>;
  applyRuntimeConfig: (config: unknown, rev: number) => void;
}) {
  const credential = apiSessionCredential();
  if (!isUsableCredential(credential, opts.refs)) return;
  const revision = apiSessionRevision();
  opts.refs.syncInFlight.current = null;
  const seq = ++opts.refs.accountReadSeq.current;
  void api<Me>('/me').then(data => opts.receiveAccount(data, revision, seq)).catch(() => {});
  void api<unknown>('/runtime/configuration').then(config => opts.applyRuntimeConfig(config, revision)).catch(() => {});
}

function startSignedInSyncEffect(opts: {
  language: Language; askAtSignIn: boolean; refs: SessionRefs;
  receiveAccount: (data: Me, reqRev: number, readSeq?: number) => Promise<boolean>;
  applyRuntimeConfig: (config: unknown, rev: number) => void;
}): () => void {
  const stopDiagnostics = startDiagnosticDelivery();
  void registerNativePush(opts.language, opts.askAtSignIn ? 'always' : false);
  let pushCheckedAt = Date.now();
  const quiet = () => runQuietAccountSync(opts);
  const tick = (isActive: () => boolean) => {
    if (!isActive()) return;
    quiet();
    if (Date.now() - pushCheckedAt >= 10 * 60_000) { pushCheckedAt = Date.now(); void registerNativePush(opts.language, false); }
  };
  if (isAppForeground() && Date.now() - opts.refs.accountReadAt.current > 5_000) quiet();
  const stopPoller = startForegroundPoller(tick, 60_000, () => { quiet(); pushCheckedAt = Date.now(); void registerNativePush(opts.language, false); });
  return () => { stopDiagnostics(); stopPoller(); };
}

function isMutationSessionCurrent(opts: { credential: string | null; revision: number; mutSeq: number; refs: SessionRefs }): boolean {
  if (opts.credential !== apiSessionCredential()) return false;
  if (opts.revision !== apiSessionRevision()) return false;
  return opts.mutSeq >= opts.refs.appliedMutationSeq.current;
}

async function recoverAmbiguousProfileMutation(opts: {
  error: unknown; credential: string | null; mutSeq: number; arrived: (profile: Me['accountProfile']) => boolean;
  refs: SessionRefs; receiveAccount: (data: Me, reqRev: number, readSeq?: number, mutSeq?: number) => Promise<boolean>;
}) {
  if (!isAmbiguousMutationError(opts.error) || opts.credential !== apiSessionCredential()) throw opts.error;
  const recoveryRevision = apiSessionRevision();
  const recoverySeq = ++opts.refs.accountReadSeq.current;
  const data = await api<Me>('/me');
  const applied = opts.credential === apiSessionCredential() && await opts.receiveAccount(data, recoveryRevision, recoverySeq, opts.mutSeq);
  if (!applied) throw new ApiError('session_changed');
  if (!opts.arrived(data.accountProfile)) throw opts.error;
}

async function runProfileMutation(opts: {
  path: string; input: object; arrived: (profile: Me['accountProfile']) => boolean;
  refs: SessionRefs; receiveAccount: (data: Me, reqRev: number, readSeq?: number, mutSeq?: number) => Promise<boolean>;
}) {
  const activeProfile = opts.refs.meRef.current?.accountProfile;
  if (!activeProfile) throw new ApiError('profile_not_active');
  const credential = apiSessionCredential();
  const revision = apiSessionRevision();
  const mutSeq = ++opts.refs.mutationSeq.current;
  opts.refs.syncInFlight.current = null;
  let data: Me;
  try { data = await api<Me>(opts.path, { ...opts.input, expectedRevision: activeProfile.revision }); }
  catch (error) {
    await recoverAmbiguousProfileMutation({ error, credential, mutSeq, arrived: opts.arrived, refs: opts.refs, receiveAccount: opts.receiveAccount });
    return;
  }
  if (!isMutationSessionCurrent({ credential, revision, mutSeq, refs: opts.refs })) throw new ApiError('session_changed');
  if (!await opts.receiveAccount(data, revision, ++opts.refs.accountReadSeq.current, mutSeq)) throw new ApiError('session_changed');
}

function shouldDropPreviousUserCaches(previousCredential: string | null, token: string, previousUser: number | null, nextUser: number): boolean {
  if (previousUser === null) return false;
  return previousCredential !== token || previousUser !== nextUser;
}

function isReplacingActor(liveCredential: string | null, token: string, currentUser: number | null, nextUser: number): boolean {
  if (!liveCredential) return false;
  if (liveCredential !== token) return true;
  return currentUser !== null && currentUser !== nextUser;
}

function clearReplacedActor(refs: SessionRefs, setters: SessionSetters) {
  configureRecoveryActor(null);
  refs.lastMe.current = null; refs.meRef.current = null; refs.signedInUser.current = null; setters.setMe(null);
  setShopCartUser(null); clearHomeDestination();
  refs.accountLoaded.current = false; refs.accountReadAt.current = 0;
}

function resetSignInCaches(token: string, expired: () => void, refs: SessionRefs, setters: SessionSetters) {
  resetRuntime(); retryMapProviders(); setters.setOfflineSummary(null);
  refs.lastRuntimeJson.current = null; clientDiagnostics.clear();
  ++refs.signOutSeq.current; setters.setSigningOutState(false);
  const revBeforeConfigure = apiSessionRevision();
  configureApi(token, expired); setApiSessionSigningOut(false);
  if (apiSessionRevision() === revBeforeConfigure) { configureApiModeRevision(undefined); invalidateApiSessionActions(); }
  refs.endingCredential.current = null; refs.syncInFlight.current = null;
  void storage.set('onboarded', '1').catch(() => {}); setters.setOnboarded(true); refs.firstAccountLoad.current = false;
}

async function runSignIn(opts: {
  payload: Me & { token: string }; expired: () => void; refs: SessionRefs; setters: SessionSetters;
  receiveAccount: (data: Me, reqRev: number, readSeq?: number) => Promise<boolean>;
}) {
  const { token, ...data } = opts.payload;
  const previousCredential = apiSessionCredential();
  const previousUser = opts.refs.signedInUser.current;
  try { await storage.exclusive(() => storage.set('token', token, true)); } catch { throw new ApiError('session_save_failed'); }
  if (previousUser !== null && shouldDropPreviousUserCaches(previousCredential, token, previousUser, data.user.id)) {
    await dropAccountOutboxStore(previousUser).catch(() => {});
    await clearHomePlacesCache(previousUser).catch(() => {});
  }
  takeAuthNotice();
  if (isReplacingActor(apiSessionCredential(), token, opts.refs.signedInUser.current, data.user.id)) clearReplacedActor(opts.refs, opts.setters);
  resetSignInCaches(token, opts.expired, opts.refs, opts.setters);
  if (!await opts.receiveAccount(data, apiSessionRevision(), ++opts.refs.accountReadSeq.current)) return;
  opts.refs.accountLoaded.current = true; opts.setters.setOffline(false);
  void registerNativePush(opts.refs.languageRef.current, data.user.role !== 'customer' ? 'always' : false);
}

function clearEndingCredentialIfMatch(refs: SessionRefs, credential: string | null, revision: number) {
  if (!credential) return;
  const cur = refs.endingCredential.current;
  if (cur?.credential === credential && cur.revision === revision) refs.endingCredential.current = null;
}

async function isSignOutTokenCurrent(endedCredential: string | null, revision: number): Promise<boolean> {
  if (revision !== apiSessionRevision() || endedCredential !== apiSessionCredential()) return false;
  let stored: string | null;
  try { stored = await storage.exclusive(() => storage.get('token', true)); } catch { throw new ApiError('session_remove_failed'); }
  return revision === apiSessionRevision() && endedCredential === apiSessionCredential() && stored === endedCredential;
}

async function runSignOut(opts: { refs: SessionRefs; setters: SessionSetters; forget: (revoke?: boolean) => Promise<void> }) {
  const seq = ++opts.refs.signOutSeq.current;
  opts.setters.setSigningOutState(true); takeAuthNotice();
  const endedCredential = apiSessionCredential();
  opts.refs.syncInFlight.current = null; setApiSessionSigningOut(true); invalidateApiSessionActions();
  const revision = apiSessionRevision();
  if (endedCredential) opts.refs.endingCredential.current = { credential: endedCredential, revision };
  try {
    if (!await isSignOutTokenCurrent(endedCredential, revision)) return;
    await Promise.race([stopPresence().catch(() => false), new Promise(resolve => setTimeout(resolve, 5000))]);
    if (!await isSignOutTokenCurrent(endedCredential, revision)) return;
    await unregisterNativePush().catch(() => {});
    if (!await isSignOutTokenCurrent(endedCredential, revision)) return;
    await opts.forget(true);
  } finally {
    clearEndingCredentialIfMatch(opts.refs, endedCredential, revision);
    if (opts.refs.signOutSeq.current === seq) { setApiSessionSigningOut(false); opts.setters.setSigningOutState(false); }
  }
}

async function clearEndedUserOutboxAndKey(revoke: boolean, endedUser: number, current: () => boolean): Promise<boolean> {
  if (revoke) await clearAccountOutboxStore(endedUser, false).catch(() => {});
  else await dropAccountOutboxStore(endedUser).catch(() => {});
  if (!current()) return false;
  if (revoke && endedUser) await storage.exclusive(async () => {
    if (await storage.get('token', true) === null) await storage.set(outboxKey(endedUser), null, true);
  }, outboxKey(endedUser)).catch(() => {});
  return current();
}

async function clearEndedUserSecondaryStores(revoke: boolean, endedUser: number, current: () => boolean): Promise<boolean> {
  if (revoke) await clearShopCartForSignOut(endedUser).catch(() => {});
  if (!current()) return false;
  await clearHomePlacesCache(endedUser).catch(() => {});
  return current();
}

async function purgeEndedAccountStorage(opts: {
  revoke: boolean; endedUser: number | null; endedCredential: string | null; current: () => boolean;
}): Promise<boolean> {
  const { revoke, endedUser, endedCredential, current } = opts;
  if (endedCredential) await recoveryStorage.clear(endedCredential).catch(() => {});
  if (!current()) return false;
  if (!endedUser) return true;
  if (!await clearEndedUserOutboxAndKey(revoke, endedUser, current)) return false;
  return clearEndedUserSecondaryStores(revoke, endedUser, current);
}

function beginForgetLocationStop(refs: SessionRefs, setters: SessionSetters, finishLocationCleanup: () => Promise<void>) {
  void stopPresence().catch(() => {});
  refs.locationStopPending.current = true;
  if (Platform.OS !== 'web') setters.setLocationCleanupRequired(true);
  void finishLocationCleanup().catch(() => {});
}

async function runForgetSession(opts: {
  revoke: boolean; refs: SessionRefs; setters: SessionSetters;
  finishLocationCleanup: () => Promise<void>; endLocally: () => void;
}) {
  const endedCredential = apiSessionCredential();
  const endedUser = opts.refs.signedInUser.current;
  invalidateApiSessionActions();
  const revision = apiSessionRevision();
  const current = () => revision === apiSessionRevision() && endedCredential === apiSessionCredential();
  beginForgetLocationStop(opts.refs, opts.setters, opts.finishLocationCleanup);
  if (!current() || !await removeStoredToken(endedCredential, current)) return;
  if (!await purgeEndedAccountStorage({ revoke: opts.revoke, endedUser, endedCredential, current })) return;
  if (opts.revoke && endedCredential) void api('/auth/logout', {}).catch(() => {});
  opts.endLocally();
}

async function runEndedSession(opts: {
  refs: SessionRefs; setters: SessionSetters; forget: (revoke?: boolean) => Promise<void>; endLocally: () => void;
}) {
  const { endLocally } = opts;
  const dead = apiSessionCredential();
  const deadUser = opts.refs.signedInUser.current;
  if (!dead || opts.refs.revokedCredential.current === dead) return;
  opts.refs.revokedCredential.current = dead;
  opts.refs.lastMe.current = null; opts.refs.meRef.current = null;
  opts.setters.setEndingSession(true); setApiSessionSigningOut(true);
  opts.setters.setMe(null); opts.setters.setOffline(false); opts.setters.setOfflineSummary(null);
  try { await opts.forget(); }
  catch { /* The server already rejects the token. The next launch can retry deletion. */ }
  finally {
    if (dead === apiSessionCredential()) {
      if (deadUser) await dropAccountOutboxStore(deadUser).catch(() => {});
      if (dead === apiSessionCredential()) endLocally();
    }
    if (opts.refs.revokedCredential.current === dead) {
      opts.refs.revokedCredential.current = null; setApiSessionSigningOut(false); opts.setters.setEndingSession(false);
    }
  }
}

function shouldIgnoreRefreshError(error: unknown, revision: number): boolean {
  if (phoneTest) return false;
  const currentRev = apiSessionRevision();
  if (revision === currentRev) return false;
  return !(error instanceof OfflineScopeError && error.atRevision === currentRev);
}

function finalizeRefreshSuccess(refs: SessionRefs, setters: SessionSetters, applyRuntimeConfig: (config: unknown, rev: number) => void) {
  refs.firstAccountLoad.current = false;
  refs.accountReadAt.current = Date.now();
  setters.setOffline(false);
  setters.setOfflineSummary(null);
  const configRevision = apiSessionRevision();
  void api<unknown>('/runtime/configuration').then(config => applyRuntimeConfig(config, configRevision)).catch(() => {});
  refs.accountLoaded.current = true;
}

function handleRefreshFailure(opts: { error: unknown; revision: number; reportFailure: boolean; refs: SessionRefs; setters: SessionSetters }) {
  if (shouldIgnoreRefreshError(opts.error, opts.revision)) return;
  if (!opts.refs.accountLoaded.current && isOfflineLaunchError(opts.error)) opts.setters.setOffline(true);
  if (opts.reportFailure === true) throw opts.error;
}

async function runRefreshSession(opts: {
  reportFailure: boolean; expired: () => void; refs: SessionRefs; setters: SessionSetters;
  receiveAccount: (data: Me, reqRev: number, readSeq?: number) => Promise<boolean>;
  finishLocationCleanup: () => Promise<void>; applyRuntimeConfig: (config: unknown, rev: number) => void;
}) {
  const revision = apiSessionRevision();
  opts.refs.syncInFlight.current = null;
  try {
    const fetched = await fetchAccountForRefresh({ revision, expired: opts.expired, refs: opts.refs, finishLocationCleanup: opts.finishLocationCleanup });
    if (!fetched || fetched.configuredRevision !== apiSessionRevision()) return;
    if (!await opts.receiveAccount(fetched.data, fetched.configuredRevision, fetched.readSeq)) return;
    finalizeRefreshSuccess(opts.refs, opts.setters, opts.applyRuntimeConfig);
  } catch (error) {
    handleRefreshFailure({ error, revision, reportFailure: opts.reportFailure, refs: opts.refs, setters: opts.setters });
  }
}

function setupDeadlineReconcileEffect(refresh: (reportFailure?: boolean) => Promise<void>): (() => void) | undefined {
  if (phoneTest) return undefined;
  const reconcile = createDeadlineReconciler({
    revision: apiSessionRevision, active: () => AppState.currentState === 'active' && !!apiSessionCredential(),
    read: pendingRecoveryWake, acknowledge: acknowledgeRecoveryWake, reconcile: () => refresh(true),
  });
  const check = () => { void reconcile().catch(() => {}); };
  check();
  const wake = deadlineWake.subscribe(check);
  const active = AppState.addEventListener('change', state => { if (state === 'active') check(); });
  return () => { wake?.remove(); active.remove(); };
}

function resetWebTabSession(opts: { refs: SessionRefs; setters: SessionSetters; expired: () => void; refresh: () => Promise<void> }, nextValue: string | null) {
  invalidateApiSessionActions();
  clearVolatileSessionState(opts.refs, opts.setters);
  opts.setters.setLocationCleanupRequired(false);
  void stopBackgroundLocation().catch(() => {}); void stopPresence().catch(() => {});
  configureApi(nextValue, opts.expired);
  if (nextValue) void opts.refresh();
}

function handleWebTokenChanged(opts: {
  refs: SessionRefs; setters: SessionSetters; expired: () => void; refresh: () => Promise<void>;
}, event: StorageEvent) {
  if (event.key !== 'token' || event.newValue === apiSessionCredential()) return;
  const endedUser = opts.refs.signedInUser.current;
  if (endedUser) void dropAccountOutboxStore(endedUser).catch(() => {});
  if (endedUser && event.newValue === null) void clearHomePlacesCache(endedUser).catch(() => {});
  resetWebTabSession(opts, event.newValue);
}

function setupWebTokenStorageEffect(opts: {
  refs: SessionRefs; setters: SessionSetters; expired: () => void; refresh: () => Promise<void>;
}): (() => void) | undefined {
  if (Platform.OS !== 'web') return undefined;
  const changed = (event: StorageEvent) => handleWebTokenChanged(opts, event);
  window.addEventListener('storage', changed);
  return () => window.removeEventListener('storage', changed);
}

function applyLanguageChange(next: Language, refs: SessionRefs, setLanguageState: SessionSetters['setLanguageState']) {
  const apply = () => { refs.languageRef.current = next; setLanguageState(next); void storage.set('language', next).catch(() => {}); };
  if (!loadLanguage) { apply(); return; }
  void loadLanguage(next).then(apply, async error => {
    await storage.set('language', next).catch(() => {});
    if (!reloadForRelease(error)) await storage.set('language', refs.languageRef.current).catch(() => {});
  });
}

function runAccountSync(refs: SessionRefs, receiveAccount: (data: Me, reqRev: number, readSeq?: number) => Promise<boolean>) {
  const credential = apiSessionCredential();
  if (!isUsableCredential(credential, refs)) return;
  const revision = apiSessionRevision();
  if (refs.syncInFlight.current?.revision === revision && refs.syncInFlight.current.seq === refs.accountReadSeq.current) return refs.syncInFlight.current.run;
  const seq = ++refs.accountReadSeq.current;
  const run = api<Me>('/me').then(data => receiveAccount(data, revision, seq)).then(() => undefined, () => undefined)
    .finally(() => { if (refs.syncInFlight.current?.run === run) refs.syncInFlight.current = null; });
  refs.syncInFlight.current = { revision, seq, run };
  return run;
}

function initialSessionLanguage(): Language {
  if (webLanguage) return webLanguage;
  return getLocales()[0]?.languageCode === 'en' ? 'en' : 'ar';
}
function recordReadyDiagnostic(ready: boolean, announced: React.MutableRefObject<boolean>, startedAt: React.MutableRefObject<number | null>) {
  if (!ready || announced.current) return;
  if (startedAt.current === null) return;
  announced.current = true;
  clientDiagnostics.record('session_ready', { durationMs: Math.min(120_000, Math.max(0, Date.now() - startedAt.current)) });
}
function runLocationStop(refs: SessionRefs, setLocationCleanupRequired: SessionSetters['setLocationCleanupRequired']) {
  if (!refs.locationStopPending.current) return Promise.resolve();
  refs.locationStop.current ??= stopBackgroundLocation().then(() => {
    refs.locationStopPending.current = false; setLocationCleanupRequired(false);
  }, () => {
    setLocationCleanupRequired(true); throw new ApiError('profile_location_cleanup');
  }).finally(() => { refs.locationStop.current = null; });
  return refs.locationStop.current;
}
function applyRuntimeSnapshot(refs: SessionRefs, config: unknown, expectedRevision: number) {
  if (expectedRevision !== apiSessionRevision()) return;
  const serialized = JSON.stringify(config);
  if (refs.lastRuntimeJson.current === serialized) return;
  configureRuntime(config, Date.now() + serverOffset()); refs.lastRuntimeJson.current = serialized;
}
function scheduleOfflineSummaryExpiry(offlineSummary: OfflineSummary | null, setOfflineSummary: SessionSetters['setOfflineSummary']) {
  if (!offlineSummary) return undefined;
  const now = Date.now() + serverOffset();
  const delay = Math.max(0, offlineSummary.savedAt + effectiveRuntime(now).values.offlineMaxAgeMs - now);
  const timer = setTimeout(() => setOfflineSummary(null), delay);
  return () => clearTimeout(timer);
}
const activeWebCredential = (signedIn: boolean) => (Platform.OS === 'web' && signedIn) ? apiSessionCredential() : null;
const shouldAskPushAtSignIn = (me: Me | null) => Boolean(me && me.user.role !== 'customer');
const syncWebDocLanguage = (language: Language) => { if (Platform.OS === 'web') document.documentElement.lang = language; };
const refreshWebPushIfReady = (webCredential: string | null, language: Language) => { if (webCredential) void refreshPush(language).catch(() => {}); };
const syncMeRef = (meRef: React.MutableRefObject<Me | null>, signedInUser: React.MutableRefObject<number | null>, me: Me | null) => {
  meRef.current = me;
  if (me) signedInUser.current = me.user.id;
};

const isCaptainProfileOnline = (profile: Me['accountProfile'], online: boolean) =>
  profile?.mode === 'captain' && profile.captainOnline === online;

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [offline, setOffline] = useState(false);
  const [recoveryGate, setRecoveryGate] = useState<'checking' | 'blocked' | null>(null);
  const accountLoaded = useRef(false);
  const accountReadAt = useRef(0);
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
  useEffect(() => { syncMeRef(meRef, signedInUser, me); }, [me]);
  const [onboarded, setOnboarded] = useState(false);
  const [publicEnabledServices, setPublicEnabledServices] = useState<Service[] | null>(null);
  const [market, setMarket] = useState<MarketPack>(() => activeMarket());
  const [paymentMethods, setPaymentMethods] = useState<MarketPaymentMethods>(() => resolveMarketPaymentRails(activeMarket()));
  const lastPaymentMethodsJson = useRef<string>(JSON.stringify(resolveMarketPaymentRails(activeMarket())));
  const [language, setLanguageState] = useState<Language>(initialSessionLanguage);
  const languageRef = useRef(language);
  useEffect(() => { languageRef.current = language; }, [language]);
  const refs = useMemo<SessionRefs>(() => ({
    accountLoaded, accountReadAt, firstAccountLoad, locationStopPending, locationStop, meRef, lastMe, lastRuntimeJson,
    revokedCredential, endingCredential, signOutSeq, appliedProfile, cleanupFloor, syncInFlight, accountReadSeq,
    appliedAccountSeq, mutationSeq, appliedMutationSeq, signedInUser, lastPaymentMethodsJson, languageRef,
  }), []);
  const setters = useMemo<SessionSetters>(() => ({
    setReady, setOffline, setRecoveryGate, setOfflineSummary, setMe, setEndingSession, setSigningOutState,
    setLocationCleanupRequired, setOnboarded, setPublicEnabledServices, setMarket, setPaymentMethods, setLanguageState,
  }), []);
  useEffect(() => startMarketDiscoveryEffect(refs, setters), [refs, setters]);
  useEffect(() => scheduleOfflineSummaryExpiry(offlineSummary, setOfflineSummary), [offlineSummary]);
  const startedAt = useRef<number | null>(null), announced = useRef(false);
  useEffect(() => { startedAt.current ??= Date.now(); }, []);
  useEffect(() => { recordReadyDiagnostic(ready, announced, startedAt); }, [ready]);

  const finishLocationCleanup = useCallback(() => runLocationStop(refs, setLocationCleanupRequired), [refs]);
  const endLocally = useCallback(() => {
    clearVolatileSessionState(refs, setters); configureApi(null, () => {});
    setLocationCleanupRequired(locationStopPending.current); accountReadAt.current = 0;
  }, [refs, setters]);
  const forget = useCallback((revoke = false) => runForgetSession({ revoke, refs, setters, finishLocationCleanup, endLocally }), [refs, setters, finishLocationCleanup, endLocally]);
  const ended = useCallback(() => runEndedSession({ refs, setters, forget, endLocally }), [refs, setters, forget, endLocally]);
  const expired = useCallback(() => { setAuthNotice(copy[languageRef.current].sessionEndedNotice); void ended(); }, [ended]);
  const receiveAccount = useCallback((data: Me, requestRevision = apiSessionRevision(), readSeq?: number, mutSeq?: number) =>
    applyAccountSnapshot({ data, requestRevision, readSeq, mutSeq, refs, setters }), [refs, setters]);
  const applyRuntimeConfig = useCallback((config: unknown, expectedRevision: number) => applyRuntimeSnapshot(refs, config, expectedRevision), [refs]);
  const refresh = useCallback((reportFailure = false) =>
    runRefreshSession({ reportFailure, expired, refs, setters, receiveAccount, finishLocationCleanup, applyRuntimeConfig }),
  [expired, refs, setters, receiveAccount, finishLocationCleanup, applyRuntimeConfig]);
  const refreshAccount = useCallback(() => Promise.resolve(runAccountSync(refs, receiveAccount)), [refs, receiveAccount]);

  useEffect(() => offline ? createOfflinePoller(refresh) : undefined, [offline, refresh]);
  useEffect(() => subscribeModeChanged(() => { void refreshAccount(); }), [refreshAccount]);
  useEffect(() => { void runLaunchSequence({ expired, refresh, setters }); }, [expired, refresh, setters]);
  useEffect(() => ready ? setupDeadlineReconcileEffect(refresh) : undefined, [ready, refresh]);
  useEffect(() => setupWebTokenStorageEffect({ refs, setters, expired, refresh }), [expired, refresh, refs, setters]);
  useEffect(() => { syncWebDocLanguage(language); }, [language]);
  const signedIn = !!me;
  const webCredential = activeWebCredential(signedIn);
  useEffect(() => { refreshWebPushIfReady(webCredential, language); }, [webCredential, language]);
  const askAtSignIn = shouldAskPushAtSignIn(me);
  useEffect(() => signedIn ? startSignedInSyncEffect({ language, askAtSignIn, refs, receiveAccount, applyRuntimeConfig }) : undefined,
    [signedIn, language, askAtSignIn, refs, receiveAccount, applyRuntimeConfig]);

  const updateProfile = useCallback((path: string, input: object, arrived: (profile: Me['accountProfile']) => boolean) =>
    runProfileMutation({ path, input, arrived, refs, receiveAccount }), [refs, receiveAccount]);
  const switchMode = useCallback((mode: AccountMode) => updateProfile('/session/mode', { mode }, profile => profile?.mode === mode), [updateProfile]);
  const setCaptainOnline = useCallback((online: boolean) => updateProfile('/session/captain/availability', { online }, profile => isCaptainProfileOnline(profile, online)), [updateProfile]);
  const finishOnboarding = useCallback(() => { setOnboarded(true); void storage.set('onboarded', '1').catch(() => {}); }, []);
  const setLanguage = useCallback((next: Language) => applyLanguageChange(next, refs, setLanguageState), [refs]);
  const signIn = useCallback((payload: Me & { token: string }) => runSignIn({ payload, expired, refs, setters, receiveAccount }), [expired, refs, setters, receiveAccount]);
  const signOut = useCallback(() => runSignOut({ refs, setters, forget }), [refs, setters, forget]);

  const isSigningOut = endingSession || signingOutState;
  const isReady = ready && !endingSession;
  const value = useMemo<Session>(() => ({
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
