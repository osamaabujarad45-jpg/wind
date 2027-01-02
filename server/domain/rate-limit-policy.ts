// Computes accurate Retry-After headers from rate-limit window expiry timestamps.

const DEFAULT_RETRY_AFTER_SECONDS = 60;
const DRAINING_RETRY_AFTER_SECONDS = 5;
const INTAKE_PAUSED_RETRY_AFTER_SECONDS = 300;

/** Returns whole seconds remaining until `untilMs` (at least 1s), or the default when invalid. */
export function retryAfterSeconds(untilMs: number, nowMs = Date.now()): number {
  if (!Number.isFinite(untilMs) || !Number.isFinite(nowMs)) return DEFAULT_RETRY_AFTER_SECONDS;
  return Math.max(1, Math.ceil((untilMs - nowMs) / 1000));
}

/** Formats the HTTP Retry-After header value for 429/503 responses. */
export function retryAfterHeader(
  status: number,
  errorCode: string | undefined,
  retryAfter?: number,
  draining = false,
): string | undefined {
  if (status !== 429 && status !== 503) return undefined;
  if (draining) return String(DRAINING_RETRY_AFTER_SECONDS);
  if (errorCode === 'intake_paused') return String(INTAKE_PAUSED_RETRY_AFTER_SECONDS);
  if (retryAfter === undefined) return String(DEFAULT_RETRY_AFTER_SECONDS);
  if (!Number.isInteger(retryAfter)) return String(DEFAULT_RETRY_AFTER_SECONDS);
  if (retryAfter < 1) return String(DEFAULT_RETRY_AFTER_SECONDS);
  return String(retryAfter);
}
