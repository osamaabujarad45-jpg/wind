import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import Constants from 'expo-constants';
import { useFocusEffect } from 'expo-router';
import { ApiError, apiSessionRevision, configureOwnerDeviceToken, errorCode, request } from './api-client';
import { cacheOrderSummaries } from './offline-recovery';
import { storage } from './storage';
import { readOrder } from './wire-contracts';
export { storage } from './storage';
export { ApiError, apiSessionRevision, configureApi, errorCode, invalidateApiSessionActions } from './api-client';

// Dev: the API runs next to Metro on port 4000 (npm run server). Production: EXPO_PUBLIC_API_URL.
const devHost = Constants.expoConfig?.hostUri?.split(':')[0];
const controlOrigin = 'http://127.0.0.1:4142';
const OWNER_CONTROL_PACKAGE = 'ps.wind.app.control';
const OWNER_DEVICE_TOKEN_KEY = 'wind.ownerControlDeviceToken';
const OWNER_PROVISION_PREFIX = 'wind-control://provision#token=';
const OWNER_DEVICE_TOKEN_RE = /^[A-Za-z0-9_-]{32,256}$/;

/** Only the private locally-built Android Wind Control package may load or provision an owner-device token. */
export function isOwnerControlAndroidApp(): boolean {
  return Platform.OS === 'android' && Constants.expoConfig?.android?.package === OWNER_CONTROL_PACKAGE;
}

const ownerDeviceReady: Promise<void> = isOwnerControlAndroidApp()
  ? (async () => {
      try {
        const stored = await storage.get(OWNER_DEVICE_TOKEN_KEY);
        if (stored && OWNER_DEVICE_TOKEN_RE.test(stored)) {
          configureOwnerDeviceToken(stored);
          return;
        }
        const initialUrl = await Linking.getInitialURL();
        if (initialUrl?.startsWith(OWNER_PROVISION_PREFIX)) {
          const candidate = initialUrl.slice(OWNER_PROVISION_PREFIX.length).trim();
          if (OWNER_DEVICE_TOKEN_RE.test(candidate)) {
            await storage.set(OWNER_DEVICE_TOKEN_KEY, candidate);
            configureOwnerDeviceToken(candidate);
          }
        }
      } catch { /* fail closed: never grant owner-device access without a verified keystore read */ }
    })()
  : Promise.resolve();

if (isOwnerControlAndroidApp()) {
  Linking.addEventListener('url', ({ url }) => {
    if (!url?.startsWith(OWNER_PROVISION_PREFIX)) return;
    const candidate = url.slice(OWNER_PROVISION_PREFIX.length).trim();
    if (!OWNER_DEVICE_TOKEN_RE.test(candidate)) return;
    void storage.get(OWNER_DEVICE_TOKEN_KEY).then(existing => {
      if (existing && OWNER_DEVICE_TOKEN_RE.test(existing)) return; // one-time provisioning only; never overwrite an existing key
      return storage.set(OWNER_DEVICE_TOKEN_KEY, candidate).then(() => configureOwnerDeviceToken(candidate));
    }).catch(() => undefined);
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
  await ownerDeviceReady;
  const revision = apiSessionRevision();
  const optIn = /^\/(?:orders|jobs|offers|route|price|admin\/orders)(?:[/?]|$)/.test(path);
  const requestPath = optIn && !/[?&]journeyProtocol=/.test(path) ? `${path}${path.includes('?') ? '&' : '?'}journeyProtocol=1` : path;
  const data = await request<T>(`${API_URL}/api${requestPath}`, body, method, signal);
  if (revision === apiSessionRevision() && /^\/orders(?:\/\d+)?(?:\?|$)/.test(path)) {
    if (Array.isArray(data)) void cacheOrderSummaries(data.map(readOrder), !/[?&](?:before|status)=/.test(path));
    else if (data && typeof data === 'object' && 'service' in data && 'id' in data) void cacheOrderSummaries([readOrder(data)]);
  }
  return data;
};

const RAW_TEXT = Symbol.for('wind.api.rawText');
const MAX_POLL_BACKOFF_MS = 60_000;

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

// Loads on focus and, with pollMs, refreshes while the screen stays focused.
// The poll pauses while the app is in the background (battery, server load), backs off after a failure and stops on a
// refusal that cannot fix itself (a revoked session, a deleted order): the screen shows the reason.
// ponytail: polling; switch to websockets/SSE if request volume becomes a cost.
export function useApi<T>(path: string | null, pollMs?: number, options?: { refetchOnFocus?: boolean; canLoad?: () => boolean }) {
  // Billable endpoints (a Google display route) must load once per path and never again on an app-foreground
  // bounce: rerenders and refocuses are not reasons to bill (T08's trigger policy). Free endpoints keep the
  // default refresh-on-focus.
  // Per mount: a remount asks once more, and a renderer flip does only when the preview URL differs from the one already
  // held. The paid-trigger policy allows both as a shown preview. No cache of paid answers: Google's Routes policy restricts
  // caching route content.
  const refetchOnFocus = options?.refetchOnFocus ?? true;
  // A resume listener may run before React has committed a hint's expiry. Recheck at send time.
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
  const load = useCallback(async (force = false) => {
    // An action awaits the reload of the render it started in. If the screen has moved on (a new search), reloading the
    // old path would discard the new path's answer and leave a spinner with nothing to end it: refresh what is shown now.
    const target = force ? latestPath.current : path;
    if (!target || (canLoad && !canLoad())) return undefined;
    if (inFlight.current === generation.current) {
      if (!force) return undefined;
      generation.current++; // a manual refresh must not wait for an older snapshot
    }
    const current = generation.current;
    inFlight.current = current;
    try {
      const next = await api<T>(target);
      // A billable answer is already paid for. The newest request's answer landing during a background bounce (the path is
      // null, or back) is kept, because coming back does not ask again. Any other answer only counts if nothing newer started.
      const paidFor = !refetchOnFocus && inFlight.current === current && (latestPath.current === target || latestPath.current === null);
      if (paidFor || (current === generation.current && latestPath.current === target)) {
        lastRetryAfterRef.current = undefined;
        const rawText = serializedPayload(next);
        if (lastRawRef.current?.path !== target || lastRawRef.current.raw !== rawText) {
          lastRawRef.current = { path: target, raw: rawText };
          setResult({ path: target, value: next });
        }
        if (hasErrorRef.current) {
          hasErrorRef.current = false;
          setError(undefined);
        }
      }
      return undefined;
    } catch (e) {
      const code = errorCode(e);
      if (current !== generation.current || latestPath.current !== target) {
        if (inFlight.current === current && loaded.current === target) loaded.current = null; // nothing was kept, so the next focus may ask again
        return undefined;
      }
      lastRetryAfterRef.current = e instanceof ApiError ? e.retryAfterMs : undefined;
      // Keep the last snapshot for transient failures, but never display data after access is revoked.
      if (terminal(code)) {
        if (lastRawRef.current?.path === target) lastRawRef.current = null;
        setResult(previous => previous?.path === target ? undefined : previous);
      }
      hasErrorRef.current = true;
      setError({ path: target, value: code });
      return code;
    } finally { if (inFlight.current === current) inFlight.current = null; }
  }, [path, refetchOnFocus, canLoad]);
  useFocusEffect(useCallback(() => {
    generation.current++;
    // A null path (a backgrounded Google approach) is not a new path: coming back to the same URL must not bill again.
    const firstForPath = path !== null && loaded.current !== path;
    if (path !== null) loaded.current = path;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false, pending = false, foreground = true, failures = 0;
    lastRetryAfterRef.current = undefined;
    const clear = () => { if (timer) { clearTimeout(timer); timer = undefined; } };
    const tick = async () => {
      if (stopped || pending) return;
      pending = true;
      const code = await load();
      pending = false;
      if (stopped || !foreground || (canLoad && !canLoad())) return;
      if (code === undefined) { failures = 0; lastRetryAfterRef.current = undefined; } else failures++;
      if (code && terminal(code)) return; // a revoked session or a gone order: polling again cannot help
      const base = pollMs ?? 0;
      if (!base) return;
      timer = setTimeout(tick, nextPollDelayMs(base, failures, lastRetryAfterRef.current));
    };
    if (firstForPath || refetchOnFocus) void tick();
    // A backgrounded app must not keep the radio busy; the first poll on return brings the screen up to date —
    // unless refetching this path costs money, in which case the next real change (a new pin pair) reloads it.
    const subscription = AppState.addEventListener('change', state => {
      foreground = state === 'active';
      if (foreground) {
        failures = 0;
        lastRetryAfterRef.current = undefined;
        clear();
        if (!pending && refetchOnFocus) void tick();
      } else clear();
    });
    return () => { stopped = true; clear(); subscription.remove(); generation.current++; };
  }, [load, pollMs, refetchOnFocus, path, canLoad]));
  const setData = useCallback((next: T) => {
    if (path !== latestPath.current) return;
    generation.current++; // an acknowledged action wins over a poll that started before it
    if (path) {
      lastRawRef.current = { path, raw: serializedPayload(next) };
      setResult({ path, value: next });
    }
  }, [path]);
  const reload = useCallback(() => load(true), [load]);
  return { data: data?.path === path ? data.value : undefined, error: error?.path === path ? error.value : undefined, reload, setData };
}

// Live driver fix over the server's long-poll (`.../live?since=`): each answer arrives as soon as the driver's next fix
// is stored, so the map moves within network latency of the upload. undefined until the first answer. Put the driver
// in the path (`?driver=`) so a reassignment starts clean instead of keeping the previous driver's fix.
// ponytail: long-poll over fetch (auth header, no native module); SSE/WebSocket if one stream must carry more.
export function useLiveFix<T extends { updatedAt: number }>(path: string | null, stateTag?: string) {
  const [fix, setFix] = useState<{ path: string; value: T | null; driverChanged: boolean; orderChangeSeq: number }>();
  const stateTagRef = useRef(stateTag);
  const activePathRef = useRef<string | null>(null);
  const pendingRef = useRef<AbortController | null>(null);
  const repollRef = useRef<(() => void) | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
    let stopped = false, since = 0, failures = 0;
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
        const suffix = `${path.includes('?') ? '&' : '?'}since=${since}${state == null ? '' : `&state=${encodeURIComponent(state)}`}`;
        const answer = await api<{ driverLocation: T | null; driverChanged?: boolean; orderChanged?: boolean; driverKey?: string | null }>(
          `${path}${suffix}`, undefined, undefined, request.signal);
        if (!request.signal.aborted) {
          if (answer.orderChanged) orderChangeSeq++;
          // Keep asking about the snapshot's driver until the snapshot changes.
          // The screen must hide its old driver and reload before displaying a new fix.
          if (answer.driverChanged) {
            since = 0;
            failures = 0;
            if (lastFixRaw !== 'changed' || answer.orderChanged) {
              lastFixRaw = 'changed';
              setFix({ path, value: null, driverChanged: true, orderChangeSeq });
            }
          } else {
            const { driverLocation } = answer;
            if (driverLocation && driverLocation.updatedAt > since) { since = driverLocation.updatedAt; if (!answer.orderChanged) pause = 0; }
            failures = 0;
            const nextRaw = serializedPayload(driverLocation);
            if (lastFixRaw !== nextRaw || answer.orderChanged) {
              lastFixRaw = nextRaw;
              setFix({ path, value: driverLocation, driverChanged: false, orderChangeSeq });
            }
          }
        }
      } catch (error) {
        if (!request.signal.aborted) {
          const code = errorCode(error);
          failures++;
          if (terminal(code)) { stopped = true; return; } // a revoked session or link ends the stream
          const retryAfterMs = error instanceof ApiError ? error.retryAfterMs : undefined;
          const expDelay = Math.min(5_000 * Math.pow(2, Math.min(failures - 1, 4)), MAX_POLL_BACKOFF_MS);
          pause = retryAfterMs !== undefined ? Math.min(Math.max(expDelay, retryAfterMs), MAX_POLL_BACKOFF_MS) : expDelay;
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
    repollRef.current = () => { clearTimeout(timer); timer = undefined; timerRef.current = null; void poll(); };
    void poll();
    return () => {
      stopped = true;
      if (activePathRef.current === path) activePathRef.current = null;
      pausePolling();
      repollRef.current = null;
      subscription.remove();
    };
  }, [path]));
  return fix?.path === path ? { value: fix.value, driverChanged: fix.driverChanged, orderChangeSeq: fix.orderChangeSeq } : { value: undefined, driverChanged: false, orderChangeSeq: 0 };
}

// A refusal that polling cannot fix: the session is gone, the link was revoked, the order was deleted.
const terminal = (code: string) => code === 'unauthorized' || code === 'forbidden' || code === 'not_found' || code === 'session_changed' || code === 'aborted';
