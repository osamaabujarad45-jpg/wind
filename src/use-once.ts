import { useRef } from 'react';

type Flag = { current: boolean };

/** One async action at a time on `flag`: a call while one is running returns undefined and does nothing. */
export function makeOnce(flag: Flag) {
  return async function once<T>(work: () => Promise<T>): Promise<T | undefined> {
    if (flag.current) return undefined;
    flag.current = true;
    try { return await work(); } finally { flag.current = false; }
  };
}

/**
 * A synchronous guard for async taps. A `busy` state only blocks the next tap after React re-renders,
 * so two quick taps both saw it empty and sent the request twice. The ref is set before the first await.
 */
export function useOnce() {
  return makeOnce(useRef(false));
}
