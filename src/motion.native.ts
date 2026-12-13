// Native: the real Reanimated. Web uses motion.tsx (CSS) so the library stays out of the web bundle.
import { useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';
import Animated, * as Reanimated from 'react-native-reanimated';

export default Animated;
export const css = Reanimated.css;
export const cubicBezier = Reanimated.cubicBezier;
export const FadeIn = Reanimated.FadeIn;
export const FadeInDown = Reanimated.FadeInDown;
export const FadeInUp = Reanimated.FadeInUp;
export const FadeOut = Reanimated.FadeOut;
export const LinearTransition = Reanimated.LinearTransition;
export const ZoomIn = Reanimated.ZoomIn;

// Reanimated supplies the synchronous launch value. Share one live subscription across all controls.
const listeners = new Set<() => void>();
let current: boolean | undefined;
let subscription: ReturnType<typeof AccessibilityInfo.addEventListener> | undefined;
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!subscription) {
    const update = (value: boolean) => {
      current = value;
      listeners.forEach(notify => notify());
    };
    const active = AccessibilityInfo.addEventListener('reduceMotionChanged', update);
    subscription = active;
    // Catch changes made while no screen was mounted, without overwriting a newer event.
    current = undefined;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => {
      if (subscription === active && current === undefined) update(value);
    }).catch(() => {}); // The launch value and live events still work.
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      subscription?.remove();
      subscription = undefined;
    }
  };
}
const snapshot = () => current;
export function useReducedMotion() {
  const initial = Reanimated.useReducedMotion();
  return useSyncExternalStore(subscribe, snapshot) ?? initial;
}
