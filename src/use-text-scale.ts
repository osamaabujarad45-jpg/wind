import { useSyncExternalStore } from 'react';
import { Platform, useWindowDimensions } from 'react-native';

// Browser text enlargement never reaches React Native Web's fontScale. A hidden glyph drawn at a known size shows it: when a
// person enlarges text in the browser the glyph grows too, and the same layouts apply that large text has on a phone.
const PROBE = 100;
let probe: HTMLElement | undefined;
let scale = 1;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!probe && typeof ResizeObserver !== 'undefined') {
    probe = document.createElement('div');
    probe.textContent = '0';
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = `position:fixed;top:-9999px;left:0;visibility:hidden;pointer-events:none;font-size:${PROBE}px;line-height:1`;
    document.body.append(probe);
    new ResizeObserver(() => {
      const next = Math.round((probe!.offsetHeight / PROBE || 1) * 20) / 20;
      if (next === scale) return;
      scale = next;
      listeners.forEach(notify => notify());
    }).observe(probe);
  }
  return () => { listeners.delete(listener); };
}
function useBrowserScale() { return useSyncExternalStore(subscribe, () => scale, () => 1); }
function useSystemScale() { return useWindowDimensions().fontScale; }

/** How much larger than designed the person reads text: the phone's setting, or the browser's. */
export const useTextScale = Platform.OS === 'web' ? useBrowserScale : useSystemScale;
