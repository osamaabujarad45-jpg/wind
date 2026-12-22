// The web app is split into files named after their content. A page that stayed open across a release can ask for one the server
// no longer has. One reload brings the new release, on the same address. Native builds carry everything they need.
import { webGet } from './web-storage.ts';

const RELOADED = 'wind.reloadedAt';

/** True when this failure is a missing app file, and the page was not just reloaded for one. */
export const shouldReload = (error: unknown, now: number, reloadedAt: number, online: boolean) =>
  online && (error as Error | null)?.name === 'AsyncRequireError' && !(now - reloadedAt < 60_000);

/** Reloads for a missing file. False when it would not help: offline, or it was just tried. */
export function reloadForRelease(error: unknown) {
  if (typeof document === 'undefined') return false;
  const store = () => window.sessionStorage;
  if (!shouldReload(error, Date.now(), Number(webGet(store, RELOADED) ?? 0), navigator.onLine !== false)) return false;
  try { store().setItem(RELOADED, String(Date.now())); } catch { return false; } // without the mark it could reload for ever
  window.location.reload();
  return true;
}
