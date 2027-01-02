import { validateApiResponse } from './wire-contracts.ts';
import { clientDiagnostics } from './client-diagnostics.ts';
import { noteResponseClock, noteServerDate, serverOffset } from './api-clock.ts';
import { noteModeChanged, noteReached, noteUnreachable } from './api-signals.ts';
export { noteServerDate, restoreServerOffset, serverOffset } from './api-clock.ts';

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
  if (/^[-+]?\d+(?:\.\d+)?$/.test(trimmed)) return undefined;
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
export const CLIENT_BUILD = 10122;
const UPDATE_CHECK_PATH = '/api/health?clientCheck=1';
let updateRequired = false;
let updateRefusal: string | null = null; // the request the server refused, METHOD and address
let updateRefusals = 0;
let lastApiOrigin: string | null = null;
const updateListeners = new Set<() => void>();
export const clientUpdateRequired = () => updateRequired;
function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : null;
  } catch { return null; }
}
function clientUpdateProbeUrl(refused: string | null, fallbackProbeUrl?: string): string | null {
  if (!refused) return null;
  if (refused.startsWith('GET ')) return refused.slice(4);
  const space = refused.indexOf(' ');
  const origin = space >= 0 ? originOf(refused.slice(space + 1)) : null;
  if (origin) return `${origin}${UPDATE_CHECK_PATH}`;
  if (fallbackProbeUrl && originOf(fallbackProbeUrl)) return fallbackProbeUrl;
  return lastApiOrigin ? `${lastApiOrigin}${UPDATE_CHECK_PATH}` : null;
}
function passedVersionGate(error: unknown) {
  if (!(error instanceof ApiError) || error.message === 'session_changed') return false;
  const status = error.status;
  return status !== undefined && status !== 426 && status >= 400 && status < 500;
}
function updateErrorCode(error: unknown): unknown {
  if (typeof error === 'string') return error;
  if (error instanceof ApiError) return error.message;
  if (error && typeof error === 'object' && 'error' in error) return (error as { error?: unknown }).error;
  return undefined;
}
function shouldReplaceRefusal(current: string | null, next: string) {
  if (!current) return true;
  if (next.startsWith('GET ')) return false;
  return next.includes(' ') || !current.includes(' ');
}
/**
 * Re-checks whether the server accepts this build without replaying a refused write.
 * Repeats a refused read directly; for a refused write, probes GET /api/health?clientCheck=1.
 * Returns true once the server accepts this build again.
 */
export async function recheckClientUpdate(fallbackProbeUrl?: string) {
  const refused = updateRefusal, count = updateRefusals;
  if (!updateRequired) return true;
  const probeUrl = clientUpdateProbeUrl(refused, fallbackProbeUrl);
  if (!probeUrl) return false;
  try { await request(probeUrl); }
  catch (error) {
    // Any other refusal (a signed-out session, say) came from past the version gate.
    if (!passedVersionGate(error)) throw error;
  }
  if (updateRefusals !== count) return false; // refused again meanwhile
  updateRequired = false; updateRefusal = null;
  for (const listener of updateListeners) listener();
  return true;
}
export function subscribeClientUpdate(listener: () => void) { updateListeners.add(listener); return () => { updateListeners.delete(listener); }; }
/** `refused` is the request the server refused. A native upload names none: it is a write, so nothing repeats it. */
export function noteClientUpdateRequired(error: unknown = 'client_update_required', refused = 'POST') {
  if (updateErrorCode(error) !== 'client_update_required') return;
  updateRefusals++;
  // A refused write outranks a refused read, without discarding a known origin for a bare verb.
  if (shouldReplaceRefusal(updateRefusal, refused)) updateRefusal = refused;
  if (updateRequired) return;
  updateRequired = true;
  for (const listener of [...updateListeners]) listener();
}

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

// A payout or refund records successes, but a refusal may be lost. Retrying
// after the balance changes could turn that refusal into a new debit.
function repeatable(url: string, verb: string, body?: object) {
  if (verb === 'GET') return !body;
  if (/\/admin\/(?:merchants\/\d+\/payout|orders\/\d+\/shop\/refund)\/?(?:\?|$)/.test(url)) return false;
  return typeof (body as { requestId?: unknown } | undefined)?.requestId === 'string' || /\/orders\/\d+\/sos(?:\?|$)/.test(url);
}
// Every Wind refusal names its error. A page from whatever stands in between (a proxy, a host without the app) decides nothing,
// so its "403" or "404" must not read as the server's own refusal and clear a saved command.
const foreignStatus = (res: Response) => res.status >= 500 || res.status === 408 || res.status === 429 ? res.status : 502;
// A live answer may be held for 12 s by the server, and a photo is up to 700 KB on a slow uplink; everything else is a few KB.
const budgetMs = (url: string, body?: object) => body instanceof JpegUpload ? 60_000 : /\/live\?/.test(url) ? 30_000 : 20_000;

function sessionChangedError(res: Response, data: unknown) {
  const errCode = (data as { error?: unknown } | null)?.error;
  return Object.assign(new ApiError('session_changed', 401), {
    servedStatus: res.status,
    ...(typeof errCode === 'string' && { servedError: errCode }),
  });
}

const OFFER_VERBS = new Set(['accept', 'decline']);
const OFFER_CATEGORIES = new Set(['invalid', 'authentication', 'unavailable', 'conflict', 'transient']);
const OFFER_RECOVERIES = new Set(['review', 'sign_in', 'stop', 'refresh', 'reconcile']);

function validOfferFailure(data: { error?: unknown; offerFailure?: import('./journey-contracts.ts').OfferFailure }) {
  const failure = data?.offerFailure;
  if (!failure || failure.schemaVersion !== 1) return undefined;
  if (failure.code !== data.error) return undefined;
  if (!OFFER_VERBS.has(failure.verb) || !OFFER_CATEGORIES.has(failure.category)) return undefined;
  return OFFER_RECOVERIES.has(failure.recovery) ? failure : undefined;
}

function retryAfterReferenceMs(res: Response, receivedAt: number): number {
  const dateHeader = res.headers?.get?.('date');
  const parsed = dateHeader ? Date.parse(dateHeader) : NaN;
  return Number.isFinite(parsed) ? parsed : receivedAt;
}

function responseApiError(res: Response, data: { error?: unknown; offerFailure?: import('./journey-contracts.ts').OfferFailure; reference?: unknown }, retryAfterMs: number | undefined) {
  if (typeof data?.error !== 'string') return new ApiError('server_error', foreignStatus(res), undefined, undefined, retryAfterMs);
  return new ApiError(data.error, res.status, validOfferFailure(data), data?.reference, retryAfterMs);
}

export async function request<T>(url: string, body?: object, method?: 'GET' | 'POST' | 'PATCH' | 'DELETE', signal?: AbortSignal): Promise<T> {
  const requestToken = token, requestRevision = sessionRevision, unauthorized = onUnauthorized;
  const requestMode = modeRevision;
  const verb = method ?? (body ? 'POST' : 'GET');
  const origin = originOf(url);
  if (origin) lastApiOrigin = origin;
  const startedAt = Date.now(), startedMonotonic = performance.now();
  let responseStatus: number | undefined, succeeded = false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), budgetMs(url, body));
  // The caller can give up early (a long-poll that nobody watches any more): the socket is freed at once.
  const abandon = () => controller.abort();
  signal?.addEventListener('abort', abandon);
  if (signal?.aborted) abandon();
  try {
    let reply: { res: Response; receivedAt: number; rawText?: string };
    const headers = {
      'Content-Type': body instanceof JpegUpload ? 'image/jpeg' : 'application/json',
      'X-Wind-Client': String(CLIENT_BUILD),
      ...(requestToken && { Authorization: `Bearer ${requestToken}` }),
      ...(ownerDeviceToken && { 'X-Wind-Control-Device': ownerDeviceToken }),
      ...(requestToken && verb !== 'GET' && requestMode !== undefined && { 'X-Wind-Mode-Revision': String(requestMode) }),
    };
    // The answer counts only once its body is here: a connection cut half way through says nothing about what the server did.
    const send = async () => {
      const res = body instanceof JpegUpload
        ? await body.send(url, headers, controller.signal)
        : await fetch(url, { method: verb, signal: controller.signal, headers, body: body && JSON.stringify(body) });
      const receivedAt = Date.now(); // the Date header is as old as the headers, not as the body
      return { res, receivedAt, rawText: typeof res.text === 'function' ? await res.text() : undefined };
    };
    const lost = () => {
      if (signal?.aborted) return new ApiError('aborted');
      noteUnreachable();
      return new ApiError('network');
    };
    try { reply = await send(); }
    catch {
      // Mobile data drops single requests all the time. What is safe to repeat is repeated once, inside the same budget.
      if (signal?.aborted || controller.signal.aborted || !repeatable(url, verb, body)) throw lost();
      await new Promise<void>(resolve => {
        const finish = () => {
          clearTimeout(retry);
          controller.signal.removeEventListener('abort', finish);
          resolve();
        };
        const retry = setTimeout(finish, 800);
        controller.signal.addEventListener('abort', finish, { once: true });
      });
      // A write asked for before a sign-out or a profile change is never sent again after it.
      if (controller.signal.aborted || verb !== 'GET' && (requestToken !== token || requestRevision !== sessionRevision)) throw lost();
      try { reply = await send(); } catch { throw lost(); }
    }
    const { res, receivedAt, rawText } = reply;
    responseStatus = res.status;
    const retryAfterMs = !res.ok ? parseRetryAfterMs(res.headers?.get?.('retry-after'), retryAfterReferenceMs(res, receivedAt)) : undefined;
    let data;
    try { data = rawText === undefined ? await res.json() : JSON.parse(rawText); }
    catch { throw new ApiError('server_error', foreignStatus(res), undefined, undefined, retryAfterMs); }
    if (res.ok || typeof data?.error === 'string') noteReached();
    if (res.status === 409 && data?.error === 'mode_changed') noteModeChanged();
    if (res.status === 426) noteClientUpdateRequired(data?.error, `${verb} ${url}`);
    // The reply belongs to a session that is gone. Its status and Wind error code are kept for a caller that must settle
    // its own device state, such as a cash or shop-money command refused for good (Sol R16-M1); nothing else reads them.
    if (requestToken !== token || requestRevision !== sessionRevision) throw sessionChangedError(res, data);
    noteServerDate(res.headers.get('date'), receivedAt, Math.max(0, receivedAt - startedAt));
    if (res.status === 401 && requestToken && data?.error === 'unauthorized') unauthorized();
    if (!res.ok) throw responseApiError(res, data, retryAfterMs);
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
