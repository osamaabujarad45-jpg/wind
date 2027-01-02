import * as Notifications from 'expo-notifications';
import * as Crypto from 'expo-crypto';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { api, apiSessionRevision, storage } from './api';
import { apiSessionCredential, errorCode } from './api-client';
import { router } from 'expo-router';
import { DEFAULT_PUSH_CHANNEL, PUSH_CHANNEL_SET, PUSH_CHANNELS } from './push-channels.ts';
import { setNativePushRegistered } from './push-state.ts';
import {
  accountHasProfiles,
  canAccountOpenTap,
  extractOrderId,
  modesAligned,
  parsePushTap,
  profileFallbackRoute,
  resolvePushRoute,
  tapIdentifier,
  type NotificationResponseLike,
  type PushAccount,
  type PushTap,
} from './push-route.ts';

type NavigationAccount = PushAccount | null;
let syncNavigation: (ready: boolean, me: NavigationAccount) => void = () => {};
let clearPendingNavigation: () => void = () => {};
export function syncNativePushNavigation(sessionReady: boolean, me: NavigationAccount) { syncNavigation(sessionReady, me); }

// Foreground pushes must still surface, and a tap must land on the linked
// screen; without a handler Expo drops foreground notifications silently.
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
  // T37: a tap that LAUNCHED the app never reaches the listener — the response is waiting in
  // getLastNotificationResponseAsync. Hold every tap until the session and its route guards are ready.
  type PendingTarget = PushTap & { credential: string | null };
  let readyRevision: number | undefined, account: NavigationAccount = null, pending: PendingTarget | null = null;
  let received = 0;
  const recentTaps = new Set<string>();
  const remember = (tap: PushTap) => {
    if (recentTaps.has(tap.identifier)) return false;
    if (recentTaps.size >= 64) recentTaps.delete(recentTaps.values().next().value!);
    recentTaps.add(tap.identifier);
    return true;
  };
  const startupRevision = apiSessionRevision();
  // Start this read before either Expo response path can resume after a new sign-in.
  const startupCredential = storage.get('token').catch(() => null);
  const consume = (identifier: string) => {
    // Expo keeps the last response until it is cleared. Leave a later notification intact.
    try {
      if (Notifications.getLastNotificationResponse()?.notification.request.identifier === identifier)
        Notifications.clearLastNotificationResponse();
    } catch { /* A notification is only a hint. */ }
  };
  const clearAllLastResponse = () => {
    try { Notifications.clearLastNotificationResponse?.(); } catch { /* A notification is only a hint. */ }
  };
  const verifyOrderRoute = async (url: string, current: PushAccount): Promise<string | null> => {
    const orderId = extractOrderId(url);
    if (!orderId) return url;
    try {
      const order = await api<{ service?: string } | undefined>(`/orders/${orderId}`);
      if (url.startsWith('/merchant') && order?.service && order.service !== 'shop') {
        return accountHasProfiles(current) ? '/profiles' : null;
      }
      return url;
    } catch (error) {
      if (!['forbidden', 'not_found', 'mode_changed'].includes(errorCode(error))) return null;
      return accountHasProfiles(current) ? '/profiles' : null;
    }
  };
  const canCommitNavigation = (target: PendingTarget, current: PushAccount, revision: number, arrival: number): boolean =>
    arrival === received
    && readyRevision === revision
    && revision === apiSessionRevision()
    && target.credential === apiSessionCredential()
    && account !== null
    && account.user.id === current.user.id
    && canAccountOpenTap(target, account);
  const resolveProfileTap = async (target: PendingTarget, expectedUser: PushAccount['user'], revision: number, arrival: number) => {
    const current = await api<PushAccount>('/me');
    if (current.user.id !== expectedUser.id || !canAccountOpenTap(target, current)) return;
    const candidate = resolvePushRoute(target.url, current) ?? profileFallbackRoute(target.url, current);
    if (!candidate) return;
    const verified = await verifyOrderRoute(candidate, current);
    if (!verified || !canCommitNavigation(target, current, revision, arrival)) return;
    const finalUrl = !modesAligned(account!, current) && !verified.startsWith('/profiles')
      ? (accountHasProfiles(current) ? '/profiles' : null)
      : verified;
    if (finalUrl) router.replace(finalUrl as never);
  };
  const flush = () => {
    if (readyRevision !== apiSessionRevision() || !pending) return;
    const target = pending;
    pending = null; // a stale or refused tap is never retried under another account
    consume(target.identifier);
    if (!target.credential || target.credential !== apiSessionCredential() || !account) return;
    if (!canAccountOpenTap(target, account)) return;
    if (accountHasProfiles(account)) {
      void resolveProfileTap(target, account.user, apiSessionRevision(), received).catch(() => {});
      return;
    }
    const url = resolvePushRoute(target.url, account);
    if (url) router.replace(url as never);
  };
  const queue = (tap: PushTap, credential: string | null) => {
    pending = { ...tap, credential };
    flush();
  };
  const readTapOrConsume = (response: NotificationResponseLike): PushTap | null => {
    const tap = parsePushTap(response);
    if (tap) return tap;
    const id = tapIdentifier(response);
    if (id) consume(id);
    return null;
  };
  const initialArrival = received;
  Notifications.addNotificationResponseReceivedListener(response => {
    const tap = readTapOrConsume(response);
    if (!tap || !remember(tap)) return;
    const arrival = ++received;
    const credential = apiSessionCredential();
    if (credential || readyRevision !== undefined || apiSessionRevision() !== startupRevision) {
      queue(tap, credential);
      return;
    }
    pending = null;
    void startupCredential.then(saved => { if (arrival === received) queue(tap, saved); });
  });
  void Promise.all([startupCredential, Notifications.getLastNotificationResponseAsync()]).then(([credential, response]) => {
    const tap = readTapOrConsume(response);
    if (tap && initialArrival === received && remember(tap)) queue(tap, credential);
  }).catch(() => { /* No cold-start tap. */ });
  syncNavigation = (sessionReady, me) => {
    readyRevision = sessionReady ? apiSessionRevision() : undefined;
    account = me;
    flush();
  };
  clearPendingNavigation = () => {
    received++;
    if (pending) consume(pending.identifier);
    pending = null;
    readyRevision = undefined;
    account = null;
    clearAllLastResponse();
  };
} else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  let webReady = false;
  let webAccount: NavigationAccount = null;
  const toLocalPushPath = (rawUrl: unknown): string | null => {
    if (typeof rawUrl !== 'string') return null;
    if (!/^https?:\/\//.test(rawUrl)) return rawUrl;
    try {
      const parsed = new URL(rawUrl);
      if (typeof window !== 'undefined' && parsed.origin !== window.location.origin) return null;
      return `${parsed.pathname}${parsed.search}`;
    } catch { return null; }
  };
  const currentWebUserId = () => (webReady && webAccount?.user.status === 'active' ? webAccount.user.id : null);
  const postSession = () => {
    const userId = currentWebUserId();
    try {
      if (navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'wind:session', userId });
        return;
      }
      void navigator.serviceWorker.ready?.then(reg => {
        if (!navigator.serviceWorker.controller) reg.active?.postMessage({ type: 'wind:session', userId: currentWebUserId() });
      }).catch(() => {});
    } catch { /* sw optional */ }
  };
  const parseWebPushEvent = (event: MessageEvent): PushTap | null => {
    const data = event.data && typeof event.data === 'object' ? (event.data as Record<string, unknown>) : null;
    if (!data || data.type !== 'wind:push-click') return null;
    const localPath = toLocalPushPath(data.url);
    if (!localPath) return null;
    return parsePushTap({ notification: { request: { identifier: `web:${Date.now()}`, content: { data: { url: localPath, recipient: data.recipient, kind: data.kind } } } } });
  };
  const handleWebPushMessage = (event: MessageEvent) => {
    if (!webReady || !webAccount) return;
    const tap = parseWebPushEvent(event);
    if (!tap || !canAccountOpenTap(tap, webAccount)) return;
    const target = resolvePushRoute(tap.url, webAccount) ?? profileFallbackRoute(tap.url, webAccount);
    if (target) router.replace(target as never);
  };
  navigator.serviceWorker.addEventListener('message', handleWebPushMessage);
  navigator.serviceWorker.addEventListener('controllerchange', postSession);
  syncNavigation = (sessionReady, me) => {
    webReady = sessionReady;
    webAccount = me;
    postSession();
  };
}

// Native push registration (Expo Push). Best-effort by design: any failure —
// permission denied, Expo Go, missing EAS credentials, server gate closed —
// leaves the existing polling path untouched and never blocks sign-in.
// `ask` shows the system dialog while permission is undecided and the OS still allows asking:
// - 'once': a customer with an order on its way (the reason is "your driver accepted"), asked once per device, so the dialog is not
//   raised on every order. On Android 13+ a second denial is final, so a cold ask at sign-in spends one of two (product audit, 21 Nov).
// - 'always': captains and merchants, for whom alerts are the work, and the Account row the person taps; a customer's earlier
//   answer on a shared device does not stop them being asked (Haiku polish M1).
// Without `ask`, a device that already granted it just re-registers. One registration runs at a time: sign-in and the session
// effect can both start one, and two system dialogs must not race (Haiku polish M2).
// At most one system dialog per app session: after one denial Android still allows asking, and sign-in plus the session effect
// (or every visit to merchant mode) would ask again back to back (Haiku polish r2 N1, N3).
// Keyed by API session, so one account's ask does not use up the next account's (Sol ops review 21 Nov).
let askedInSession: number | null = null;
// Each request belongs to the session that made it: one queued before a sign-out neither asks nor registers for the next account
// (Sol full review 21 Nov, item 8). Resolves true once this device is registered for that session and the server delivers push,
// so the Account row only says alerts reach this device when they can (Haiku review of the push delivery gate).
let running: Promise<unknown> = Promise.resolve();
export function registerNativePush(lang: 'ar' | 'en', ask: false | 'once' | 'always' | 'tap' = false): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(false);
  const session = apiSessionRevision();
  const next = running.then(() => register(lang, ask, session));
  running = next.catch(() => undefined);
  return next;
}
async function register(lang: 'ar' | 'en', ask: false | 'once' | 'always' | 'tap', session: number): Promise<boolean> {
  const isCurrentSession = () => apiSessionRevision() === session;
  try {
    if (!isCurrentSession()) return false;
    // NTF-01: keep creating `default` (1.1.16 fallback) plus the six versioned per-event channels before Android 13 asks for permission.
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(DEFAULT_PUSH_CHANNEL, { name: lang === 'ar' ? 'ويند' : 'Wind', importance: Notifications.AndroidImportance.HIGH });
      for (const channel of PUSH_CHANNELS) {
        await Notifications.setNotificationChannelAsync(channel.id, {
          name: channel.name[lang],
          importance: channel.importance === 'high' ? Notifications.AndroidImportance.HIGH : Notifications.AndroidImportance.DEFAULT,
        });
      }
    }
    const current = await Notifications.getPermissionsAsync();
    let status = current.status;
    // The person's own tap on the notifications row ('tap') always asks while the OS allows it (Haiku polish r3 R3-1).
    if (status !== 'granted' && ask && current.canAskAgain && isCurrentSession() && (ask === 'tap' || askedInSession !== session)
      && (ask !== 'once' || await storage.get('pushAsked') !== '1') && isCurrentSession()) {
      askedInSession = session;
      status = (await Notifications.requestPermissionsAsync()).status;
      // A customer's once-per-device ask is spent once answered (Haiku polish r2 N5); captains' asks keep no device flag.
      if (ask === 'once') await storage.set('pushAsked', '1').catch(() => undefined);
    }
    if (!isCurrentSession()) return false;
    // Notifications switched off in the system settings: the server's push cannot show either, so local alerts come back.
    if (status !== 'granted') { setNativePushRegistered(null); return false; }
    const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
    const expoPushToken = (await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined)).data;
    let deviceId = await storage.get('pushDeviceId');
    if (!deviceId) {
      deviceId = Crypto.randomUUID();
      await storage.set('pushDeviceId', deviceId);
    }
    if (!isCurrentSession()) return false;
    const result = await api<{ delivering?: boolean } | undefined>('/push/native/register', {
      expoPushToken, deviceId, platform: Platform.OS, lang,
      ...(Platform.OS === 'android' ? { channels: PUSH_CHANNEL_SET } : {}),
    });
    // A reply that lands after sign-out or an account change must not mute the next session.
    if (!isCurrentSession()) return false;
    // Local alerts go quiet only while the server says push delivery is switched on; with it off a registered token would
    // otherwise leave the phone with no alert at all (local-alert.ts). The switch is configuration, not proof of arrival:
    // docs/operations/deploy.md turns it on for the host while only a test phone has the Firebase build (step 5) and
    // announces push only once a test push lands there (step 6).
    setNativePushRegistered(result?.delivering === true ? session : null);
    return result?.delivering === true;
  } catch (error) {
    // A failed registration (server without the route, push unavailable, token or permission error) cannot promise a push, so
    // local alerts come back; a plain network blip keeps the last confirmed answer.
    if (isCurrentSession() && !['network', 'aborted', 'session_changed'].includes(errorCode(error))) setNativePushRegistered(null);
    return false; /* polling fallback remains authoritative */
  }
}

/** This device's notification permission for the Account row: on, off (the OS can still ask), or blocked (only the system
 *  settings can change it). */
export async function nativePushState(): Promise<'on' | 'off' | 'denied' | 'unsupported'> {
  if (Platform.OS === 'web') return 'unsupported';
  try {
    const { status, canAskAgain } = await Notifications.getPermissionsAsync();
    return status === 'granted' ? 'on' : canAskAgain ? 'off' : 'denied';
  } catch { return 'unsupported'; }
}

export async function unregisterNativePush(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    clearPendingNavigation();
    setNativePushRegistered(null);
    const deviceId = await storage.get('pushDeviceId');
    if (deviceId) await api('/push/native/unregister', { deviceId });
  } catch { /* server token expires with the session regardless */ }
}
