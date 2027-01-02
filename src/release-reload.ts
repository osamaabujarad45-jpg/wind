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
  if (typeof window === 'undefined') return false;
  if (typeof navigator === 'undefined') return false;
  const store = () => window.sessionStorage;
  if (!shouldReload(error, Date.now(), Number(webGet(store, RELOADED) ?? 0), navigator.onLine !== false)) return false;
  try { store().setItem(RELOADED, String(Date.now())); } catch { return false; } // without the mark it could reload for ever
  window.location.reload();
  return true;
}


const RELEASE_ENTRY = /^\/_expo\/static\/js\/web\/index-[a-f0-9]{32}\.js$/;
const RELEASE_CHECK_INTERVAL = 5 * 60_000;
const RELEASE_ROUTES = new Set(['/', '/welcome', '/orders', '/account']);

export const releaseEntryPath = (root: ParentNode): string | null => {
  const scripts = [...root.querySelectorAll('script[defer][src]')];
  let found: string | null = null;
  for (const script of scripts) {
    const raw = script.getAttribute('src');
    if (!raw) continue;
    try {
      const url = new URL(raw, window.location.origin);
      if (url.origin === window.location.origin && RELEASE_ENTRY.test(url.pathname)) found = url.pathname;
    } catch { /* malformed script URLs are ignored */ }
  }
  return found;
};

export const releaseReloadSafe = (target: string, interactionSinceResume: boolean, now = Date.now()): boolean => {
  if (typeof document === 'undefined' || typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (document.visibilityState !== 'visible' || navigator.onLine === false || interactionSinceResume) return false;
  if (!RELEASE_ROUTES.has(window.location.pathname)) return false;
  const active = document.activeElement as HTMLElement | null;
  const isContentEditable = (node: Element | null) => Boolean(node && ((node as HTMLElement).isContentEditable === true || (node.hasAttribute?.('contenteditable') && String(node.getAttribute('contenteditable') ?? '').toLowerCase() !== 'false')));
  const isBlockedInput = (node: Element) => {
    if (!node.matches('input')) return true;
    const type = ((node as HTMLInputElement).type || 'text').toLowerCase();
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'hidden'].includes(type);
  };
  if (active && ((active.matches('textarea, select') || isContentEditable(active)) || (active.matches('input') && isBlockedInput(active)))) return false;
  const filled = [...document.querySelectorAll('input, textarea, select, [contenteditable]')].some(element => {
    const node = element as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLElement;
    if (node.matches('input')) {
      const input = node as HTMLInputElement;
      const type = (input.type || 'text').toLowerCase();
      if (['checkbox', 'radio', 'button', 'submit', 'reset', 'hidden'].includes(type)) return false;
      if (type === 'file') return (input.files?.length ?? 0) > 0;
      return input.value.trim().length > 0;
    }
    if (node.matches('select')) return false;
    if (node.matches('textarea')) return (node as HTMLTextAreaElement).value.trim().length > 0;
    if (!isContentEditable(node)) return false;
    return (node.textContent || '').trim().length > 0;
  });
  if (filled || document.querySelector('[aria-modal="true"], [role="dialog"]')) return false;
  const store = () => window.sessionStorage;
  const previous = webGet(store, RELOADED);
  const previousAt = Number(previous ?? 0);
  if (Number.isFinite(previousAt) && now - previousAt < 60_000) return false;
  if (webGet(store, 'wind.reloadedFor') === target) return false;
  try {
    store().setItem(RELOADED, String(now));
    store().setItem('wind.reloadedFor', target);
  } catch { return false; }
  window.location.reload();
  return true;
};

const isReadableReleaseResponse = (response: Response) => {
  const contentType = response.headers.get('content-type') || '';
  if (response.status !== 200) return false;
  if (response.redirected) return false;
  if (response.type === 'opaque') return false;
  return /^text\/html(?:\s*;|$)/i.test(contentType);
};

export function watchForRelease(): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined' || typeof navigator === 'undefined') return () => {};
  let inFlight = false;
  let disposed = false;
  let pendingTarget: string | null = null;
  let lastCheck = Date.now();
  let interactionSinceResume = false;
  let abort: AbortController | null = null;
  const markInteraction = () => { interactionSinceResume = true; };
  const boundFrames = new Map<HTMLIFrameElement, { onLoad: () => void; doc: Document | null }>();
  const unbindDoc = (doc: Document | null) => {
    if (!doc || [...boundFrames.values()].some(entry => entry.doc === doc)) return;
    doc.removeEventListener('pointerdown', markInteraction, true);
    doc.removeEventListener('keydown', markInteraction, true);
  };
  const syncFrameDoc = (frame: HTMLIFrameElement, entry: { onLoad: () => void; doc: Document | null }) => {
    let nextDoc: Document | null = null;
    try { nextDoc = frame.contentDocument; } catch { nextDoc = null; }
    if (entry.doc === nextDoc) return;
    const previousDoc = entry.doc;
    entry.doc = nextDoc;
    unbindDoc(previousDoc);
    if (nextDoc) {
      nextDoc.addEventListener('pointerdown', markInteraction, true);
      nextDoc.addEventListener('keydown', markInteraction, true);
    }
  };
  const bindFrame = (frame: HTMLIFrameElement) => {
    let entry = boundFrames.get(frame);
    if (!entry) {
      entry = { onLoad: () => syncFrameDoc(frame, entry!), doc: null };
      boundFrames.set(frame, entry);
      frame.addEventListener('load', entry.onLoad);
    }
    syncFrameDoc(frame, entry);
  };
  const pruneDetachedFrames = () => {
    for (const [frame, entry] of boundFrames) {
      if (frame.isConnected === false) {
        frame.removeEventListener('load', entry.onLoad);
        const doc = entry.doc;
        entry.doc = null;
        unbindDoc(doc);
        boundFrames.delete(frame);
      }
    }
  };
  const bindMapFrames = () => {
    pruneDetachedFrames();
    for (const frame of document.querySelectorAll('iframe[data-wind-map]')) bindFrame(frame as HTMLIFrameElement);
  };
  let frameObserver: MutationObserver | null = null;
  if (typeof MutationObserver === 'function' && document.documentElement) {
    frameObserver = new MutationObserver(bindMapFrames);
    frameObserver.observe(document.documentElement, { childList: true, subtree: true });
  }
  bindMapFrames();
  const alreadyReloaded = (target: string) => webGet(() => window.sessionStorage, 'wind.reloadedFor') === target;
  const safeResume = () => {
    if (disposed || inFlight) return;
    interactionSinceResume = false;
    if (pendingTarget && alreadyReloaded(pendingTarget)) pendingTarget = null;
    if (pendingTarget && releaseReloadSafe(pendingTarget, false)) { pendingTarget = null; return; }
    void check();
  };
  const check = async () => {
    if (disposed || inFlight || navigator.onLine === false || document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (pendingTarget) {
      if (alreadyReloaded(pendingTarget)) pendingTarget = null;
      else {
        if (releaseReloadSafe(pendingTarget, interactionSinceResume)) pendingTarget = null;
        return;
      }
    }
    if (now - lastCheck < RELEASE_CHECK_INTERVAL) return;
    inFlight = true;
    lastCheck = now;
    abort = new AbortController();
    const timeout = window.setTimeout(() => abort?.abort(), 5_000);
    try {
      void navigator.serviceWorker?.getRegistration?.('/').then(registration => registration?.update()).catch(() => {});
      const response = await fetch('/', { cache: 'no-cache', credentials: 'omit', signal: abort.signal });
      if (!isReadableReleaseResponse(response)) return;
      const html = await response.text();
      const parsed = new DOMParser().parseFromString(html, 'text/html');
      const target = releaseEntryPath(parsed);
      const current = releaseEntryPath(document);
      if (!target || !current || target === current) return;
      if (releaseReloadSafe(target, interactionSinceResume) || alreadyReloaded(target)) pendingTarget = null;
      else pendingTarget = target;
    } catch { /* network and parse failures never block the app */ }
    finally { window.clearTimeout(timeout); abort = null; inFlight = false; }
  };
  const onVisibility = () => { if (document.visibilityState === 'visible') safeResume(); };
  const onPageShow = (event: PageTransitionEvent) => { if (event.persisted === true) safeResume(); };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pageshow', onPageShow);
  document.addEventListener('pointerdown', markInteraction, true);
  document.addEventListener('keydown', markInteraction, true);
  document.addEventListener('input', markInteraction, true);
  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pageshow', onPageShow);
    document.removeEventListener('pointerdown', markInteraction, true);
    document.removeEventListener('keydown', markInteraction, true);
    document.removeEventListener('input', markInteraction, true);
    frameObserver?.disconnect();
    for (const [frame, entry] of boundFrames) {
      frame.removeEventListener('load', entry.onLoad);
      const doc = entry.doc;
      entry.doc = null;
      unbindDoc(doc);
    }
    boundFrames.clear();
    abort?.abort();
  };
}
