import { useRef } from 'react';

type Flag = { current: boolean };

/** Runs `work` unless `flag` says an action is already running; the flag is set before the first await. */
export async function guarded<T>(flag: Flag, work: () => Promise<T>): Promise<T | undefined> {
  if (flag.current) return undefined;
  flag.current = true;
  try { return await work(); } finally { flag.current = false; }
}

/** One async action at a time on `flag` (the tested core of useOnce). */
export const makeOnce = (flag: Flag) => <T,>(work: () => Promise<T>) => guarded(flag, work);

/**
 * A synchronous guard for async taps. A `busy` state only blocks the next tap after React re-renders,
 * so two quick taps both saw it empty and sent the request twice. The ref is read only when a tap runs.
 */
export function useOnce() {
  const running = useRef(false);
  return <T,>(work: () => Promise<T>) => guarded(running, work);
}
