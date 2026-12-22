// A browser may drop an open page: an installed iPhone app sent to the background, or a reload. What was typed into a long form comes
// back when that same page starts again, and only then: opening the form from Home starts it empty, as always.
// Kept encrypted for this sign-in only (src/recovery-storage.ts), for two hours, and removed when the form closes.
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { cutOff } from './form-draft-state';
import { recoveryStorage } from './recovery-storage';

const LIFETIME = 2 * 60 * 60_000;
const web = Platform.OS === 'web' && typeof document !== 'undefined';
const here = () => window.location.pathname + window.location.search;
let taken = false;

/** The draft of the form this page started on, once. */
export async function takeFormDraft(): Promise<unknown> {
  if (!web || taken) return null;
  const started = performance.getEntriesByType('navigation')[0]?.name;
  const saved = await recoveryStorage.read('form-draft').catch(() => null) as { at?: unknown; data?: unknown } | null;
  taken = true;
  return saved && cutOff(started, here(), saved.at) ? saved.data : null;
}

/** Keeps `data` while the form is open; null (nothing typed yet, or the request is already sent) keeps nothing. */
export function useFormDraft(data: object | null) {
  const text = data && JSON.stringify(data), kept = useRef<string | null>(null);
  useEffect(() => {
    if (!web) return;
    const save = () => {
      if (kept.current === text) return;
      kept.current = text;
      void recoveryStorage.write('form-draft', text && { at: here(), data: JSON.parse(text) }, LIFETIME).catch(() => {}); // a draft is a kindness: losing it is not an error
    };
    const timer = setTimeout(save, 600);
    const hidden = () => { if (document.visibilityState === 'hidden') save(); }; // the page may never run again
    document.addEventListener('visibilitychange', hidden);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', hidden); };
  }, [text]);
  useEffect(() => () => { if (kept.current) void recoveryStorage.write('form-draft', null, 1).catch(() => {}); }, []);
}
