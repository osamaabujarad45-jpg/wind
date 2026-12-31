// One usable GPS fix for a pickup, on every platform. Opening a screen may reuse consent (canRequest false); only an
// explicit location action may raise the system prompt.
import { Platform } from 'react-native';
import * as Location from 'expo-location';
import { storage } from './storage';
import { browserPickupWatch, findPickup, pickupMemory, pickupPermission, withPickupPermission } from './customer-location';
import { rememberShopFix } from './model';

export function pickupLocation(signal: AbortSignal, canRequest = true) {
  return findPickup(Platform.OS === 'web' ? async (receive, fail, lifetime) => {
    if (!canRequest) {
      const permission = await navigator.permissions?.query({ name: 'geolocation' }).catch(() => null);
      if (lifetime.aborted) throw new Error('cancelled');
      if (permission?.state !== 'granted') throw new Error(permission?.state === 'denied' ? 'permission' : 'prompt');
    }
    return browserPickupWatch(navigator.geolocation)(receive, fail, lifetime);
  } : withPickupPermission(lifetime => pickupPermission(Location.getForegroundPermissionsAsync,
    Location.requestForegroundPermissionsAsync, canRequest, lifetime), async (receive, fail, lifetime) => {
    if (!await Location.hasServicesEnabledAsync()) throw new Error('disabled');
    if (lifetime.aborted) throw new Error('cancelled');
    return Location.watchPositionAsync({ accuracy: Location.Accuracy.High, distanceInterval: 0, timeInterval: 1000 }, receive, fail);
  }), signal, canRequest ? 60_000 : 20_000); // Leave time to read the system prompt; every attempt still expires.
}

const personal = pickupMemory();
export function rememberHere(owner: number | null, fix: { city: import('./model').CityId; point: import('./model').Point; accuracy: number; capturedAt: number }) {
  personal.remember(owner, fix);
  if (owner) rememberShopFix(owner, fix);
}
let retired = false;
export function rememberedHere(accountId: number | null) {
  // Never read the old unowned GPS cache. Retire only that transient key, not any saved place.
  if (!retired) {
    retired = true;
    void storage.set('lastHere', null).catch(() => { retired = false; });
  }
  return personal.read(accountId);
}
