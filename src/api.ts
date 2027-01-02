import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import Constants from 'expo-constants';
import { useFocusEffect } from 'expo-router';
import { ApiError, apiSessionRevision, configureOwnerDeviceToken, errorCode, request, subscribeApiSessionRevision } from './api-client';
import { subscribeReached } from './api-signals.ts';
import { cacheOrderSummaries } from './offline-recovery';
import {
  isOwnerControlAndroidTarget,
  loadOrProvisionOwnerDeviceToken,
  provisionOwnerDeviceTokenFromUrl,
} from './owner-device';
import { storage } from './storage';
import { isOpen, type OrderStatus } from './model.ts';
import { readOrder } from './wire-contracts';
export { storage } from './storage';
export { ApiError, apiSessionCredential, apiSessionRevision, configureApi, errorCode, invalidateApiSessionActions } from './api-client';

// Dev: the API runs next to Metro on port 4000 (npm run server). Production: EXPO_PUBLIC_API_URL.
const devHost = Constants.expoConfig?.hostUri?.split(':')[0];
const controlOrigin = 'http://127.0.0.1:4142';

/** Only the private locally-built Android Wind Control package may load or provision an owner-device token. */
export function isOwnerControlAndroidApp(): boolean {
  return isOwnerControlAndroidTarget(Platform.OS, Constants.expoConfig?.android?.package);
}

let ownerDeviceReady: Promise<void> | null = isOwnerControlAndroidApp()
  ? loadOrProvisionOwnerDeviceToken({
      enabled: true,
      storage,
      getInitialUrl: () => Linking.getInitialURL(),
      configure: configureOwnerDeviceToken,
    }).finally(() => { ownerDeviceReady = null; })
  : null;

if (isOwnerControlAndroidApp()) {
  Linking.addEventListener('url', ({ url }) => {
    void provisionOwnerDeviceTokenFromUrl({
      enabled: true,
      url,
      storage,
      configure: configureOwnerDeviceToken,
    });
  });
}
export const API_URL = typeof window !== 'undefined' && window.location?.origin === controlOrigin
  ? controlOrigin : (process.env.EXPO_PUBLIC_API_URL ?? `http://${devHost ?? 'localhost'}:4000`).replace(/\/+$/, '');
// One bilingual page, English first: Arabic readers land on their own section instead of scrolling past the English (A53, 12 Nov).
export const privacyUrl = (language: string) => `${API_URL}/privacy${language === 'ar' ? '#ar' : ''}`;
export const TERMS_URL = `${API_URL}/terms`;
// Support WhatsApp in international digits, e.g. 970599123456. Unset: support buttons are hidden.
const supportNumber = process.env.EXPO_PUBLIC_SUPPORT_WHATSAPP?.replace(/\D/g, '');
const supportContact = process.env.EXPO_PUBLIC_SUPPORT_CONTACT?.trim();
export const SUPPORT_URL = supportNumber ? `https://wa.me/${supportNumber}`
  : supportContact && /^(mailto:|https:\/\/)/.test(supportContact) ? supportContact : null;
// Where a refused build gets the new one. Unset: the forced-upgrade screen can only offer support.
const updateLink = process.env.EXPO_PUBLIC_UPDATE_URL?.trim();
export const UPDATE_URL = updateLink && updateLink.startsWith('https://') ? updateLink : null;

export const api = async <T>(path: string, body?: object, method?: 'GET' | 'POST' | 'PATCH' | 'DELETE', signal?: AbortSignal): Promise<T> => {
  if (ownerDeviceReady) await ownerDeviceReady;
  const revision = apiSessionRevision();
  const startedSeq = orderCacheSeq;
  const optIn = /^\/(?:orders|jobs|offers|route|price|admin\/orders)(?:[/?]|$)/.test(path);
  const requestPath = optIn && !/[?&]journeyProtocol=/.test(path) ? `${path}${path.includes('?') ? '&' : '?'}journeyProtocol=1` : path;
  const data = await request<T>(`${API_URL}/api${requestPath}`, body, method, signal);
  if (revision === apiSessionRevision()) rememberOrders(path, data, revision, startedSeq);
  return data;
};

const RAW_TEXT = Symbol.for('wind.api.rawText');
const MAX_POLL_BACKOFF_MS = 60_000;
// A request that reached nobody costs the server nothing, so a dead spot is probed more often than a struggling server.
const MAX_OFFLINE_BACKOFF_MS = 20_000;

// What this session last read about its orders, in memory only. A screen opened while the network is down shows it, marked as not
// updating, instead of a blank page: the captain's address and phone and the customer's code are what the two people at the door need.
const lastDetails = new Map<string, unknown>();
const orderWithdrawals = new Set<(id: string) => void>();
const orderInvalidatedAt = new Map<string, number>();
const MAX_INVALIDATED_ENTRIES = 256;
let orderCacheSeq = 0;
let invalidatedFloorSeq = 0;
let lastList: unknown[] = [], lastRevision = 0, lastReadAt = 0;
function clearOrderCache() {
  lastDetails.clear();
  orderInvalidatedAt.clear();
  invalidatedFloorSeq = 0;
  lastList = [];
  lastReadAt = 0;
}
function bumpOrderSeq(id: string) {
  orderCacheSeq++;
  orderInvalidatedAt.delete(id);
  orderInvalidatedAt.set(id, orderCacheSeq);
  if (orderInvalidatedAt.size > MAX_INVALIDATED_ENTRIES) {
    const oldest = orderInvalidatedAt.entries().next().value;
    if (oldest) {
      invalidatedFloorSeq = Math.max(invalidatedFloorSeq, oldest[1]);
      orderInvalidatedAt.delete(oldest[0]);
    }
  }
}
function isStaleForOrder(id: string, startedSeq: number) {
  return startedSeq < invalidatedFloorSeq || (orderInvalidatedAt.get(id) ?? 0) > startedSeq;
}
function syncSessionRevision(revision: number) {
  if (revision === lastRevision) return;
  clearOrderCache();
  lastRevision = revision;
}
function bindSessionReset(onReset: () => void): () => void {
  let seen = apiSessionRevision();
  return subscribeApiSessionRevision(() => {
    const next = apiSessionRevision();
    if (next === seen) return;
    seen = next;
    onReset();
  });
}
subscribeApiSessionRevision(() => {
  const revision = apiSessionRevision();
  if (revision === lastRevision) return;
  lastRevision = revision;
  clearOrderCache();
});
const LAST_KNOWN_MS = 6 * 60 * 60_000;
const orderPath = /^\/orders\/(\d+)(?:\?|$)/;
const activeOnlyPath = /[?&]active=1(?:&|$)/;
const filteredPath = /[?&](?:before|status)=/;
function watchOrderWithdrawal(path: string | null, refresh: () => void) {
  const orderId = path && orderPath.exec(path)?.[1];
  if (!orderId) return () => {};
  const withdraw = (id: string) => { if (id === orderId) refresh(); };
  orderWithdrawals.add(withdraw);
  return () => { orderWithdrawals.delete(withdraw); };
}
const isOrderSummary = (data: unknown) => Boolean(data && typeof data === 'object' && 'service' in data && 'id' in data);
function rememberOrderDetail(path: string, data: unknown, revision: number, startedSeq: number) {
  if (keepOrders(path, data, revision, startedSeq) && isOrderSummary(data)) void cacheOrderSummaries([readOrder(data)]);
}
function rememberOrders(path: string, data: unknown, revision: number, startedSeq: number) {
  if (!/^\/orders(?:\/\d+)?(?:\?|$)/.test(path)) return;
  if (orderPath.test(path)) { rememberOrderDetail(path, data, revision, startedSeq); return; }
  if (!Array.isArray(data)) return;
  syncSessionRevision(revision);
  const fresh = data.filter(row => !isStaleForOrder(orderIdOf(row), startedSeq));
  keepOrderList(path, fresh, data);
  const unfiltered = !filteredPath.test(path);
  const persisted = unfiltered ? lastList : fresh;
  void cacheOrderSummaries(persisted.map(readOrder), unfiltered);
}
const updated = (order: unknown) => Number((order as { updatedAt?: unknown } | undefined)?.updatedAt) || 0;
const orderIdOf = (order: unknown) => String((order as { id?: unknown } | undefined)?.id);
const isOpenOrder = (order: unknown) => {
  const status = (order as { status?: unknown } | undefined)?.status;
  return typeof status === 'string' && isOpen({ status: status as OrderStatus });
};
function pruneCachedDetails(listed: Set<string>, activeOnly: boolean) {
  // The first page holds every open order: one it no longer lists has left this person, as a released job has.
  const activeListIds = lastList.filter(isOpenOrder).map(orderIdOf);
  const detailIds = [...lastDetails].filter(([, detail]) => !activeOnly || isOpenOrder(detail)).map(([id]) => id);
  const withdrawn = new Set([...activeListIds, ...detailIds].filter(id => !listed.has(id)));
  if (!withdrawn.size) return;
  for (const id of withdrawn) {
    bumpOrderSeq(id);
    lastDetails.delete(id);
    orderWithdrawals.forEach(listener => listener(id));
  }
}
// Closed orders retain their receipt offline. Even a valid lost-item number needs a fresh
// authorization because an intervening pair block need not change the order timestamp.
function offlineOrder(value: unknown) {
  const order = value as { status?: string; pairBlocked?: boolean };
  if (!order?.status) return value;
  if (isOpenOrder(order) && !order.pairBlocked) return value;
  return { ...order, contact: null, pickupContact: null, driverPhone: undefined, recipientPhone: null };
}

const matchFields = ['pickupPoint', 'dropoffPoint', 'pickupNote', 'dropoffNote', 'contact', 'pickupContact', 'driverPhone',
  'recipientName', 'recipientPhone', 'detail', 'exceptionDetail', 'pendingPickup', 'destinationChange'] as const;
function lostMatchFields(previous: unknown, value: unknown) {
  const before = previous as Record<string, unknown> | undefined;
  const after = value as Record<string, unknown>;
  return matchFields.some(key => Boolean(before?.[key]) && !after[key]);
}

function reconcileOrderDetails(rows: unknown[], filtered: boolean) {
  const changed = new Map<string, unknown>();
  for (const row of rows) {
    const id = orderIdOf(row);
    const previous = lastDetails.get(id) ?? lastList.find(entry => orderIdOf(entry) === id);
    if (!isOpenOrder(previous)) continue;
    if (isOpenOrder(row) && !lostMatchFields(previous, row)) continue;
    lastDetails.delete(id);
    changed.set(id, row);
  }
  if (!changed.size) return;
  if (filtered) lastList = lastList.map(row => changed.get(orderIdOf(row)) ?? row);
  for (const id of changed.keys()) {
    bumpOrderSeq(id);
    orderWithdrawals.forEach(listener => listener(id));
  }
}
function keepOrderList(path: string, freshRows: unknown[], rawRows: unknown[]) {
  const fresh = freshRows.map(offlineOrder);
  const filtered = filteredPath.test(path);
  reconcileOrderDetails(fresh, filtered);
  if (filtered) return;
  const activeOnly = activeOnlyPath.test(path);
  const listed = new Set(rawRows.map(orderIdOf));
  const freshIds = new Set(fresh.map(orderIdOf));
  const retained = lastList.filter(order => {
    const id = orderIdOf(order);
    if (freshIds.has(id)) return false;
    return listed.has(id) || (activeOnly && !isOpenOrder(order));
  });
  pruneCachedDetails(listed, activeOnly);
  lastList = retained.length ? [...fresh, ...retained] : fresh;
  lastReadAt = Date.now();
}
function keepOrders(path: string, data: unknown, revision: number, startedSeq = orderCacheSeq) {
  syncSessionRevision(revision);
  const id = orderPath.exec(path)?.[1];
  if (!id) return false;
  return keepOrderDetail(id, data, startedSeq);
}
function keepOrderDetail(id: string, data: unknown, startedSeq: number) {
  if (isStaleForOrder(id, startedSeq)) return false;
  lastReadAt = Date.now();
  const snapshot = offlineOrder(data);
  const previous = lastDetails.get(id) ?? lastList.find(entry => orderIdOf(entry) === id);
  if (snapshot !== data || lostMatchFields(previous, snapshot)) {
    bumpOrderSeq(id);
    lastList = lastList.map(row => orderIdOf(row) === id ? snapshot : row);
  }
  lastDetails.delete(id); lastDetails.set(id, snapshot);
  if (lastDetails.size > 12) lastDetails.delete(lastDetails.keys().next().value!);
  return true;
}
function forgetOrder(path: string) {
  const id = orderPath.exec(path)?.[1];
  if (!id) return;
  bumpOrderSeq(id);
  lastDetails.delete(id);
  lastList = lastList.filter(order => String((order as { id?: unknown })?.id) !== id);
}
function lastKnownOrder(path: string) {
  const id = orderPath.exec(path)?.[1];
  if (!id || lastRevision !== apiSessionRevision() || Date.now() - lastReadAt > LAST_KNOWN_MS) return undefined;
  const detail = lastDetails.get(id), row = lastList.find(order => String((order as { id?: unknown })?.id) === id);
  return detail && updated(detail) >= updated(row) ? detail : row;
}

function retainedOrder(path: string, displayed: boolean, code: string) {
  if (displayed || !['network', 'server_error', 'unavailable'].includes(code)) return undefined;
  return lastKnownOrder(path);
}

function serializedPayload(value: unknown): string {
  if (value && typeof value === 'object' && RAW_TEXT in value) {
    const raw = (value as Record<symbol, unknown>)[RAW_TEXT];
    if (typeof raw === 'string') return raw;
  }
  try { return JSON.stringify(value) ?? ''; } catch { return ''; }
}

/** Bounded exponential backoff honoring server Retry-After headers on transient polling failures. */
export function nextPollDelayMs(baseMs: number, failures: number, retryAfterMs?: number, maxMs = MAX_POLL_BACKOFF_MS): number {
  if (failures <= 0) return baseMs;
  const exponential = Math.min(baseMs * Math.pow(2, Math.min(failures, 6)), maxMs);
  if (typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs >= 0) {
    return Math.min(Math.max(exponential, retryAfterMs), maxMs);
  }
  return exponential;
}

function isSessionStale(requestRevision: number): boolean {
  return requestRevision !== apiSessionRevision();
}

type KeepApiResultArgs = {
  refetchOnFocus: boolean;
  inFlightVal: number | null;
  current: number;
  generationVal: number;
  latest: string | null;
  target: string;
};

function shouldKeepApiResult({ refetchOnFocus, inFlightVal, current, generationVal, latest, target }: KeepApiResultArgs): boolean {
  const paidFor = !refetchOnFocus && inFlightVal === current && (latest === target || latest === null);
  return paidFor || (current === generationVal && latest === target);
}

// Loads on focus and, with pollMs, refreshes while the screen stays focused.
// The poll pauses while the app is in the background (battery, server load), backs off after a failure and stops on a
// refusal that cannot fix itself (a revoked session, a deleted order): the screen shows the reason.
// ponytail: polling; switch to websockets/SSE if request volume becomes a cost.
export function useApi<T>(path: string | null, pollMs?: number, options?: { refetchOnFocus?: boolean; canLoad?: () => boolean }) {
  const refetchOnFocus = options?.refetchOnFocus ?? true;
  const canLoad = options?.canLoad;
  const loaded = useRef<string | null>(null);
  const lastRawRef = useRef<{ path: string; raw: string } | null>(null);
  const hasErrorRef = useRef(false);
  const lastRetryAfterRef = useRef<number | undefined>(undefined);
  const [data, setResult] = useState<{ path: string; value: T }>();
  const [error, setError] = useState<{ path: string; value: string }>();
  const generation = useRef(0);
  const latestPath = useRef(path);
  useEffect(() => { latestPath.current = path; }, [path]);
  const inFlight = useRef<number | null>(null);
  const dropResultFor = useCallback((target: string) => {
    if (lastRawRef.current?.path === target) lastRawRef.current = null;
    setResult(previous => previous?.path === target ? undefined : previous);
  }, []);
  const clearHookState = useCallback(() => {
    generation.current++; loaded.current = null;
    lastRawRef.current = null; hasErrorRef.current = false;
    setResult(undefined); setError(undefined);
  }, []);
  useEffect(() => bindSessionReset(clearHookState), [clearHookState]);
  const applySuccess = useCallback((target: string, next: T) => {
    lastRetryAfterRef.current = undefined;
    const rawText = serializedPayload(next);
    if (lastRawRef.current?.path !== target || lastRawRef.current.raw !== rawText) {
      lastRawRef.current = { path: target, raw: rawText };
      setResult({ path: target, value: next });
    }
    if (hasErrorRef.current) { hasErrorRef.current = false; setError(undefined); }
  }, []);
  const load = useCallback(async (force = false) => {
    const target = force ? latestPath.current : path;
    if (!target || (canLoad && !canLoad())) return undefined;
    if (inFlight.current === generation.current) {
      if (!force) return undefined;
      generation.current++;
    }
    const current = generation.current, requestRevision = apiSessionRevision();
    inFlight.current = current;
    try {
      const next = await api<T>(target);
      if (isSessionStale(requestRevision)) return 'session_changed';
      if (shouldKeepApiResult({ refetchOnFocus, inFlightVal: inFlight.current, current, generationVal: generation.current, latest: latestPath.current, target })) {
        applySuccess(target, next);
      }
      return undefined;
    } catch (e) {
      const code = errorCode(e);
      if (isSessionStale(requestRevision)) return 'session_changed';
      if (current !== generation.current || latestPath.current !== target) {
        if (inFlight.current === current && loaded.current === target) loaded.current = null;
        return undefined;
      }
      lastRetryAfterRef.current = e instanceof ApiError ? e.retryAfterMs : undefined;
      const displayed = lastRawRef.current?.path === target;
      const known = retainedOrder(target, displayed, code);
      if (known) { lastRawRef.current = { path: target, raw: serializedPayload(known) }; setResult({ path: target, value: known as T }); }
      if (terminal(code)) { dropResultFor(target); forgetOrder(target); }
      else if (displayed && orderPath.test(target)) {
        lastRawRef.current = null;
        setResult(previous => previous?.path === target ? { path: target, value: offlineOrder(previous.value) as T } : previous);
      }
      hasErrorRef.current = true;
      setError({ path: target, value: code });
      return code;
    } finally { if (inFlight.current === current) inFlight.current = null; }
  }, [path, refetchOnFocus, canLoad, applySuccess, dropResultFor]);
  useFocusEffect(useCallback(() => {
    generation.current++;
    const firstForPath = path !== null && loaded.current !== path;
    if (path !== null) loaded.current = path;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false, pending = false, foreground = true, failures = 0, woken = false, tickSeq = 0;
    lastRetryAfterRef.current = undefined;
    const clear = () => { if (timer) { clearTimeout(timer); timer = undefined; } };
    const tick = async () => {
      if (stopped || pending) return;
      const seq = tickSeq;
      pending = true;
      const code = await load();
      if (seq !== tickSeq) return;
      pending = false;
      if (stopped || !foreground || (canLoad && !canLoad())) return;
      if (code === 'session_changed') { failures = 0; woken = false; lastRetryAfterRef.current = undefined; void tick(); return; }
      if (code === undefined) { failures = 0; woken = false; lastRetryAfterRef.current = undefined; } else failures++;
      if (code && terminal(code)) { failures = 0; return; }
      const base = pollMs ?? 0;
      if (!base) return;
      timer = setTimeout(tick, nextPollDelayMs(base, failures, lastRetryAfterRef.current,
        code === 'network' ? Math.max(base, MAX_OFFLINE_BACKOFF_MS) : undefined));
    };
    if (firstForPath || refetchOnFocus) void tick();
    const subscription = AppState.addEventListener('change', state => {
      foreground = state === 'active';
      if (foreground) { failures = 0; lastRetryAfterRef.current = undefined; clear(); if (!pending && refetchOnFocus) void tick(); }
      else clear();
    });
    const reached = subscribeReached(() => {
      if (stopped || pending || !foreground || !failures || woken || !refetchOnFocus) return;
      woken = true; clear(); void tick();
    });
    const sessionChanged = bindSessionReset(() => {
      failures = 0; woken = false; lastRetryAfterRef.current = undefined; clear();
      pending = false; tickSeq++;
      if (!stopped && foreground) void tick();
    });
    const unwatch = watchOrderWithdrawal(path, () => {
      generation.current++;
      lastRawRef.current = null;
      setResult(undefined);
      if (foreground) void load(true);
    });
    return () => {
      stopped = true; clear(); reached(); sessionChanged(); subscription.remove(); generation.current++;
      unwatch();
    };
  }, [load, pollMs, refetchOnFocus, path, canLoad]));
  const setData = useCallback((next: T) => {
    if (path !== latestPath.current) return;
    generation.current++;
    if (path) {
      lastRawRef.current = { path, raw: serializedPayload(next) };
      setResult({ path, value: next });
      if (orderPath.test(path)) keepOrders(path, next, apiSessionRevision());
    }
  }, [path]);
  const invalidateOrder = useCallback(() => {
    if (!path || !orderPath.test(path)) return;
    generation.current++;
    forgetOrder(path);
    lastRawRef.current = null;
    setResult(undefined);
  }, [path]);
  const reload = useCallback(() => load(true), [load]);
  return { data: data?.path === path ? data.value : undefined, error: error?.path === path ? error.value : undefined, reload, setData, invalidateOrder };
}

// Live driver fix over the server's long-poll (`.../live?since=`): each answer arrives as soon as the driver's next fix
// is stored, so the map moves within network latency of the upload. undefined until the first answer. Put the driver
// in the path (`?driver=`) so a reassignment starts clean instead of keeping the previous driver's fix.
// ponytail: long-poll over fetch (auth header, no native module); SSE/WebSocket if one stream must carry more.
export function useLiveFix<T extends { updatedAt: number }>(path: string | null, stateTag?: string) {
  const [fix, setFix] = useState<{ path: string; value: T | null; driverChanged: boolean; matchEnded?: boolean; revoked?: boolean; orderChangeSeq: number }>();
  const stateTagRef = useRef(stateTag);
  const activePathRef = useRef<string | null>(null);
  const pendingRef = useRef<AbortController | null>(null);
  const repollRef = useRef<(() => void) | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => bindSessionReset(() => { setFix(undefined); }), []);
  useEffect(() => {
    if (stateTagRef.current === stateTag) return;
    stateTagRef.current = stateTag;
    if (!path || activePathRef.current !== path) return;
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    pendingRef.current?.abort();
    repollRef.current?.();
  }, [path, stateTag]);
  useFocusEffect(useCallback(() => {
    if (!path) { activePathRef.current = null; return; }
    activePathRef.current = path;
    let stopped = false, since = 0, failures = 0, woken = false;
    let lastFixRaw: string | null = null;
    let orderChangeSeq = 0;
    let foreground = AppState.currentState == null || AppState.currentState === 'active';
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending: AbortController | undefined;
    setFix(undefined); // a new watch never shows a fix from an earlier one
    const poll = async () => {
      if (stopped || !foreground || pending) return;
      const request = new AbortController();
      pending = request;
      let pause = 2_000; // nothing new (hold expired, or no driver): ask again shortly, never in a tight loop
      try {
        pendingRef.current = request;
        const state = stateTagRef.current;
        const suffix = `${path.includes('?') ? '&' : '?'}since=${since}${state == null ? '' : `&stateV=2&state=${encodeURIComponent(state)}`}`;
        const answer = await api<{ driverLocation: T | null; driverChanged?: boolean; matchEnded?: boolean; orderChanged?: boolean; driverKey?: string | null }>(
          `${path}${suffix}`, undefined, undefined, request.signal);
        if (!request.signal.aborted) {
          woken = false;
          if (answer.orderChanged) orderChangeSeq++;
          // Keep asking about the snapshot's driver until the snapshot changes.
          // The screen must hide its old driver and reload before displaying a new fix.
          if (answer.driverChanged) {
            since = 0;
            failures = 0;
            if (lastFixRaw !== 'changed' || answer.orderChanged) {
              lastFixRaw = 'changed';
              setFix({ path, value: null, driverChanged: true, matchEnded: answer.matchEnded, orderChangeSeq });
            }
          } else {
            const { driverLocation } = answer;
            if (driverLocation && driverLocation.updatedAt > since) { since = driverLocation.updatedAt; if (!answer.orderChanged) pause = 0; }
            failures = 0;
            const nextRaw = serializedPayload(driverLocation);
            if (lastFixRaw !== nextRaw || answer.orderChanged) {
              lastFixRaw = nextRaw;
              setFix({ path, value: driverLocation, driverChanged: false, matchEnded: answer.matchEnded, orderChangeSeq });
            }
          }
        }
      } catch (error) {
        if (!request.signal.aborted) {
          const code = errorCode(error);
          failures++;
          if (terminal(code)) { stopped = true; if (REVOCATION_CODES.has(code)) setFix(revokedLiveFix({ path, orderChangeSeq })); return; } // a revoked session or link ends the stream
          pause = liveFixRetryDelayMs({ error, code, failures });
        }
      } finally { pending = undefined; if (pendingRef.current === request) pendingRef.current = null; }
      if (!stopped && foreground) {
        timer = setTimeout(() => { void poll(); }, request.signal.aborted ? 0 : pause);
        timerRef.current = timer;
      }
    };
    const pausePolling = () => {
      clearTimeout(timer);
      timerRef.current = null;
      pending?.abort(); // release the server's held socket and watcher slot
    };
    const subscription = AppState.addEventListener('change', state => {
      const active = state === 'active';
      if (active === foreground) return;
      foreground = active;
      if (active) { failures = 0; void poll(); }
      else pausePolling();
    });
    const reached = subscribeReached(() => {
      if (stopped || pending || !foreground || !failures || woken) return;
      woken = true;
      clearTimeout(timer); timerRef.current = null;
      void poll();
    });
    const sessionChanged = bindSessionReset(() => {
      since = 0; failures = 0; woken = false; lastFixRaw = null; orderChangeSeq = 0;
      pausePolling(); setFix(undefined);
      if (!stopped && foreground) void poll();
    });
    repollRef.current = () => { clearTimeout(timer); timer = undefined; timerRef.current = null; void poll(); };
    void poll();
    return () => {
      stopped = true;
      if (activePathRef.current === path) activePathRef.current = null;
      pausePolling();
      repollRef.current = null;
      reached();
      sessionChanged();
      subscription.remove();
    };
  }, [path]));
  return fix?.path === path ? fix : idleLiveFix();
}

const REVOCATION_CODES = new Set(['not_found', 'forbidden']);
const idleLiveFix = () => ({ value: undefined, driverChanged: false, matchEnded: false, revoked: false, orderChangeSeq: 0 });
const revokedLiveFix = (input: { path: string; orderChangeSeq: number }) =>
  ({ path: input.path, value: null, driverChanged: false, matchEnded: true, revoked: true, orderChangeSeq: input.orderChangeSeq });
const liveFixRetryDelayMs = (input: { error: unknown; code: string; failures: number }) => {
  const retryAfterMs = input.error instanceof ApiError ? input.error.retryAfterMs : undefined;
  const maxDelay = input.code === 'network' ? MAX_OFFLINE_BACKOFF_MS : MAX_POLL_BACKOFF_MS;
  const expDelay = Math.min(5_000 * Math.pow(2, Math.min(input.failures - 1, 4)), maxDelay);
  return retryAfterMs !== undefined ? Math.min(Math.max(expDelay, retryAfterMs), MAX_POLL_BACKOFF_MS) : expDelay;
};

// A refusal that polling cannot fix: the session is gone, the link was revoked, the order was deleted.
const terminal = (code: string) => code === 'unauthorized' || code === 'forbidden' || code === 'not_found' || code === 'session_changed' || code === 'aborted';
