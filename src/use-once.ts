import { useRef } from 'react';

/**
 * A synchronous guard for async taps. A `busy` state only blocks the next tap after React re-renders,
 * so two quick taps both saw it empty and sent the request twice. The ref is set before the first await.
 */
export function useOnce() {
  const running = useRef(false);
  return async function once<T>(work: () => Promise<T>): Promise<T | undefined> {
    if (running.current) return undefined;
    running.current = true;
    try { return await work(); } finally { running.current = false; }
  };
}
