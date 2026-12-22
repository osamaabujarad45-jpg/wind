// Device-local preference for the aerial photo layer on the pin step map. Off by default; remembered on the device.
import { useEffect, useState } from 'react';
import { storage } from './storage';

const KEY = 'wind.map.aerial';
let loaded = false;
let current = false;
const listeners = new Set<(value: boolean) => void>();

function emit(next: boolean) {
  current = next;
  for (const listener of listeners) listener(next);
}

/** Remembered aerial photo preference for the pin step (off by default). */
export function useAerialMode() {
  const [aerial, setAerial] = useState(current);

  useEffect(() => {
    listeners.add(setAerial);
    if (!loaded) {
      loaded = true;
      void storage.get(KEY).then(raw => {
        if (raw === '1') emit(true);
      }).catch(() => undefined);
    } else {
      setAerial(current);
    }
    return () => { listeners.delete(setAerial); };
  }, []);

  const toggle = () => {
    const next = !current;
    emit(next);
    void storage.set(KEY, next ? '1' : null).catch(() => undefined);
  };

  // Quiet fallback when tiles fail: turns aerial off for this session without alarming the user.
  const fallback = () => {
    if (current) emit(false);
  };

  return { aerial, toggle, fallback };
}

/** Test seam: resets in-memory aerial state. */
export function resetAerialModeForTest() {
  loaded = false;
  current = false;
  listeners.clear();
}
