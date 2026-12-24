import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

type KeepAwake = { activate: (tag: string) => Promise<unknown>; deactivate: (tag: string) => Promise<unknown> };
type WakeLock = { release: () => Promise<void> };

/** Stops the phone locking itself while a job depends on this screen: the standard app cannot share the captain's location once it
 *  locks. The captain can still lock it. Returns the way out. Nothing here may fail a delivery, so every refusal is ignored. */
export function keepScreenOn(tag: string): () => void {
  if (Platform.OS === 'web') {
    // A browser drops its lock whenever the page is hidden, so it is asked for again on return.
    const locks = (globalThis.navigator as { wakeLock?: { request: (type: 'screen') => Promise<WakeLock> } } | undefined)?.wakeLock;
    if (!locks || typeof document === 'undefined') return () => {};
    let held: WakeLock | undefined, done = false;
    const ask = () => {
      if (done || document.visibilityState !== 'visible') return;
      locks.request('screen').then(lock => { if (done) void lock.release().catch(() => {}); else held = lock; }, () => {});
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => { done = true; document.removeEventListener('visibilitychange', ask); void held?.release().catch(() => {}); };
  }
  const screen = requireOptionalNativeModule<KeepAwake>('ExpoKeepAwake'); // part of Expo itself; absent only in a stripped build
  if (!screen) return () => {};
  // In order: a quick stop must not overtake the start it ends.
  const started = Promise.resolve().then(() => screen.activate(tag)).catch(() => {});
  return () => { void started.then(() => screen.deactivate(tag)).catch(() => {}); };
}
