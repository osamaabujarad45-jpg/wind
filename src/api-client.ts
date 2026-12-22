import { validateApiResponse } from './wire-contracts.ts';
import { clientDiagnostics } from './client-diagnostics.ts';
import { noteResponseClock, noteServerDate, serverOffset } from './api-clock.ts';
export { noteServerDate, serverOffset } from './api-clock.ts';

const RAW_TEXT = Symbol.for('wind.api.rawText');

/** Parses HTTP Retry-After (delta-seconds or HTTP-date) into milliseconds, or undefined when absent/invalid. */
export function parseRetryAfterMs(header: string | null | undefined, now = Date.now()): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) ? seconds * 1000 : undefined;
  }
  const at = Date.parse(trimmed);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

export class ApiError extends Error {
  readonly status?: number;
  readonly offerFailure?: import('./journey-contracts.ts').OfferFailure;
  /** The server's log id for a failure it recorded; shown to the person so support can find the request. */
  readonly reference?: string;
  /** Server-requested retry delay from HTTP Retry-After header, in milliseconds. */
  readonly retryAfterMs?: number;
  constructor(message: string, status?: number, failure?: import('./journey-contracts.ts').OfferFailure, reference?: unknown, retryAfterMs?: number) {
    super(message); this.status = status; this.offerFailure = failure;
    if (typeof reference === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(reference)) this.reference = reference;
    if (typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs >= 0) this.retryAfterMs = retryAfterMs;
  }
}

/** app.json version as major·10000 + minor·100 + patch; tests keep the two equal. The server gates on it (426). */
export const CLIENT_BUILD = 10120;
let updateRequired = false;
const updateListeners = new Set<() => void>();
export const clientUpdateRequired = () => updateRequired;
export function subscribeClientUpdate(listener: () => void) { updateListeners.add(listener); return () => { updateListeners.delete(listener); }; }

let token: string | null = null;
let ownerDeviceToken: string | null = null;
let modeRevision: number | undefined;
const OWNER_DEVICE_TOKEN_FORMAT = /^[A-Za-z0-9_-]{32,256}$/;
/** Private owner-device credential for the local-only ps.wind.app.control build; never logged or serialized. */
export function configureOwnerDeviceToken(next: string | null) {
  ownerDeviceToken = typeof next === 'string' && OWNER_DEVICE_TOKEN_FORMAT.test(next) ? next : null;
}
/** Internal protected-storage scope; never serialize or log this credential. */
export const apiSessionCredential = () => token;
let sessionRevision = 0;
let sessionSigningOut = false;
const sessionListeners = new Set<() => void>();
// A pending UI action must not resume under a different account, or after sign-out starts.
export const apiSessionRevision = () => sessionRevision;
export const apiSessionSigningOut = () => sessionSigningOut;
export function subscribeApiSessionRevision(listener: () => void) {
  sessionListeners.add(listener);
  return () => { sessionListeners.delete(listener); };
}
export function setApiSessionSigningOut(next: boolean) {
  if (sessionSigningOut === next) return;
  sessionSigningOut = next;
  for (const listener of sessionListeners) listener();
}
export function invalidateApiSessionActions() {
  sessionRevision++;
  for (const listener of sessionListeners) listener();
}
export const apiModeRevision = () => modeRevision;
export function configureApiModeRevision(revision: number | undefined) {
  if (revision !== modeRevision) invalidateApiSessionActions();
  modeRevision = revision;
}
let onUnauthorized = () => {};
export function configureApi(nextToken: string | null, unauthorized: () => void) {
  if (nextToken !== token || sessionSigningOut) { modeRevision = undefined; sessionSigningOut = false; invalidateApiSessionActions(); }
  token = nextToken;
  onUnauthorized = unauthorized;
}

// XHR exposes upload progress on both platforms. Keep response handling in request()
// so expiry, mode changes, diagnostics and retry hints behave like every other write.
export class JpegUpload {
  readonly blob: Blob;
  readonly progress?: (fraction: number) => void;
  constructor(blob: Blob, progress?: (fraction: number) => void) {
    this.blob = blob;
    this.progress = progress;
  }
  send(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<Response> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new ApiError('aborted'));
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
      xhr.upload.onprogress = event => {
        if (event.lengthComputable && event.total) this.progress?.(event.loaded / event.total);
      };
      xhr.onerror = xhr.onabort = xhr.ontimeout = () => reject(new ApiError('network'));
      xhr.onload = () => {
        if (!xhr.status) return reject(new ApiError('network'));
        const headers = new Headers();
        for (const name of ['date', 'retry-after']) {
          const value = xhr.getResponseHeader(name);
          if (value) headers.set(name, value);
        }
        resolve(new Response(xhr.responseText, { status: xhr.status, headers }));
      };
      const abort = () => xhr.abort();
      signal.addEventListener('abort', abort);
      xhr.onloadend = () => signal.removeEventListener('abort', abort);
      xhr.send(this.blob);
    });
  }
}

export async function request<T>(url: string, body?: object, method?: 'GET' | 'POST' | 'PATCH' | 'DELETE', signal?: AbortSignal): Promise<T> {
  const requestToken = token, requestRevision = sessionRevision, unauthorized = onUnauthorized;
  const requestMode = modeRevision;
  const verb = method ?? (body ? 'POST' : 'GET');
  const startedAt = Date.now(), startedMonotonic = performance.now();
  let responseStatus: number | undefined, succeeded = false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  // The caller can give up early (a long-poll that nobody watches any more): the socket is freed at once.
  const abandon = () => controller.abort();
  signal?.addEventListener('abort', abandon);
  if (signal?.aborted) abandon();
  try {
    let res: Response;
    const headers = {
      'Content-Type': body instanceof JpegUpload ? 'image/jpeg' : 'application/json',
      'X-Wind-Client': String(CLIENT_BUILD),
      ...(requestToken && { Authorization: `Bearer ${requestToken}` }),
      ...(ownerDeviceToken && { 'X-Wind-Control-Device': ownerDeviceToken }),
      ...(requestToken && verb !== 'GET' && requestMode !== undefined && { 'X-Wind-Mode-Revision': String(requestMode) }),
    };
    const send = () => body instanceof JpegUpload
      ? body.send(url, headers, controller.signal)
      : fetch(url, { method: verb, signal: controller.signal, headers, body: body && JSON.stringify(body) });
    try { res = await send(); }
    catch {
      // Mobile data drops single requests all the time. A read is safe to repeat once, inside the same 20 s budget.
      if (signal?.aborted || controller.signal.aborted || body || (method && method !== 'GET')) throw new ApiError(signal?.aborted ? 'aborted' : 'network');
      await new Promise<void>(resolve => {
        const finish = () => {
          clearTimeout(retry);
          controller.signal.removeEventListener('abort', finish);
          resolve();
        };
        const retry = setTimeout(finish, 800);
        controller.signal.addEventListener('abort', finish, { once: true });
      });
      if (controller.signal.aborted) throw new ApiError(signal?.aborted ? 'aborted' : 'network');
      try { res = await send(); } catch { throw new ApiError(signal?.aborted ? 'aborted' : 'network'); }
    }
    const receivedAt = Date.now();
    responseStatus = res.status;
    const retryAfterMs = !res.ok ? parseRetryAfterMs(res.headers?.get?.('retry-after'), receivedAt) : undefined;
    let data, rawText: string | undefined;
    try {
      if (typeof res.text === 'function') {
        rawText = await res.text();
        data = JSON.parse(rawText);
      } else {
        data = await res.json();
      }
    }
    catch { throw new ApiError(controller.signal.aborted ? 'network' : 'server_error', res.ok ? 502 : res.status, undefined, undefined, retryAfterMs); }
    if (res.status === 426 && data?.error === 'client_update_required' && !updateRequired) {
      updateRequired = true;
      for (const listener of updateListeners) listener();
    }
    // The reply belongs to a session that is gone. Its status is kept (servedStatus) for a caller that must settle its own
    // device state, as a cash command refused for good (Sol R16-M1); nothing else reads it.
    if (requestToken !== token || requestRevision !== sessionRevision)
      throw Object.assign(new ApiError('session_changed', 401), { servedStatus: res.status });
    noteServerDate(res.headers.get('date'), receivedAt, Math.max(0, receivedAt - startedAt));
    if (res.status === 401 && requestToken && data?.error === 'unauthorized') unauthorized();
    if (!res.ok) {
      const failure = data?.offerFailure;
      const valid = failure?.schemaVersion === 1 && ['accept','decline'].includes(failure.verb)
        && failure.code === data?.error && ['invalid','authentication','unavailable','conflict','transient'].includes(failure.category)
        && ['review','sign_in','stop','refresh','reconcile'].includes(failure.recovery);
      throw new ApiError(typeof data?.error === 'string' ? data.error : 'server_error', res.status, valid ? failure : undefined, data?.reference, retryAfterMs);
    }
    try { validateApiResponse(url, data, verb, receivedAt + serverOffset()); }
    catch { throw new ApiError('invalid_response', 502); }
    noteResponseClock(data, Math.max(0, performance.now() - startedMonotonic));
    succeeded = true;
    if (rawText !== undefined && data && typeof data === 'object') {
      Object.defineProperty(data, RAW_TEXT, { value: rawText, configurable: true });
    }
    return data as T;
  } finally {
    clearTimeout(timeout); signal?.removeEventListener('abort', abandon);
    if (requestToken && requestRevision === sessionRevision && !url.includes('/runtime/diagnostics')) clientDiagnostics.record('api_result', {
      durationMs: Math.max(0, Math.min(120_000, Math.round(Date.now() - startedAt))), outcome: succeeded ? 'ok' : 'error',
      ...(responseStatus ? { httpStatus: responseStatus } : {}) });
  }
}

export const errorCode = (error: unknown) => error instanceof ApiError ? error.message : 'server_error';
