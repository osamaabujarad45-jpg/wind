import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { subscribeReached } from './api-signals.ts';

/** A map that failed tries once more by itself when the network answers again or the person comes back to Wind (RG-04, MR-1).
 *  Nothing repeats while neither happens, so a phone that cannot draw maps keeps its text and Retry. */
export function useMapRecovery(failed: boolean, retry: () => void) {
  const latest = useRef(retry);
  useEffect(() => { latest.current = retry; });
  useEffect(() => {
    if (!failed) return;
    const again = () => latest.current();
    const network = subscribeReached(again);
    const app = AppState.addEventListener('change', state => { if (state === 'active') again(); });
    return () => { network(); app.remove(); };
  }, [failed]);
}
