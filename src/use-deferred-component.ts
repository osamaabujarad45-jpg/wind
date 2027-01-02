import { useEffect, useState } from 'react';

/** A failed import must be attempted again on Retry. Never cache a rejected
 * promise or let a late completion update a dismissed sheet or a new actor. */
export function useDeferredComponent<T>(load: () => Promise<T>, afterFrame = false) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ component?: T; failed?: number }>({});
  useEffect(() => {
    let live = true;
    const start = () => {
      void load().then(component => {
        if (live) setResult({ component });
      }, () => {
        if (live) setResult({ failed: attempt });
      });
    };
    const frame = afterFrame ? requestAnimationFrame(start) : undefined;
    if (!afterFrame) start();
    return () => {
      live = false;
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [afterFrame, attempt, load]);
  const failed = result.failed === attempt;
  return { Component: result.component, status: { failed, error: failed ? 'network' : undefined, onRetry: () => setAttempt(n => n + 1) } };
}
