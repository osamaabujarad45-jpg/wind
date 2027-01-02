import { newRequestId } from './command-id.ts';
import { serverOffset } from './api-clock.ts';
export const diagnosticCategories = ['api_result','map_ready','map_failed','session_ready','intro_released','command_pending','command_recovered'] as const;
export type ClientDiagnostic = { id: string; category: typeof diagnosticCategories[number]; at: number; durationMs?: number; httpStatus?: number; outcome?: 'ok' | 'error'; provider?: 'maplibre' | 'apple' | 'google' };
const LIMIT = 6, TTL = 30 * 60_000;
const allowed = ['id','category','at','durationMs','httpStatus','provider','outcome'];
const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const isBoundedInt = (value: unknown, min: number, max: number) =>
  value === undefined || (Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max);
const isAllowedValue = (value: unknown, choices: readonly string[]) =>
  value === undefined || choices.includes(value as string);
function isValidDiagnosticMeta(item: Record<string, unknown>, now: number): boolean {
  if (Object.keys(item).some(key => !allowed.includes(key))) return false;
  if (typeof item.id !== 'string' || !UUID_RE.test(item.id)) return false;
  if (!diagnosticCategories.includes(item.category as ClientDiagnostic['category'])) return false;
  return isBoundedInt(item.at, now - TTL, now + 5_000) && item.at !== undefined;
}
function isValidDiagnosticDetail(item: Record<string, unknown>): boolean {
  return isBoundedInt(item.durationMs, 0, 120_000)
    && isBoundedInt(item.httpStatus, 100, 599)
    && isAllowedValue(item.outcome, ['ok', 'error'])
    && isAllowedValue(item.provider, ['maplibre', 'apple', 'google']);
}
function isValidDiagnosticItem(raw: unknown, now: number): raw is ClientDiagnostic {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const item = raw as Record<string, unknown>;
  return isValidDiagnosticMeta(item, now) && isValidDiagnosticDetail(item);
}
function pickDiagnostic(item: ClientDiagnostic): ClientDiagnostic {
  const out: ClientDiagnostic = { id: item.id, category: item.category, at: item.at };
  if (item.durationMs !== undefined) out.durationMs = item.durationMs;
  if (item.httpStatus !== undefined) out.httpStatus = item.httpStatus;
  if (item.outcome !== undefined) out.outcome = item.outcome;
  if (item.provider !== undefined) out.provider = item.provider;
  return out;
}
export function readDiagnostics(input: unknown, now = Date.now()): ClientDiagnostic[] {
  if (!Array.isArray(input) || input.length > LIMIT) throw new Error('invalid_diagnostics');
  return input.map(item => {
    if (!isValidDiagnosticItem(item, now)) throw new Error('invalid_diagnostics');
    return pickDiagnostic(item);
  });
}
export function createDiagnosticBuffer(now: () => number = Date.now) {
  let entries: ClientDiagnostic[] = [], dropped = 0;
  const listeners = new Set<() => void>();
  const trim = () => { entries = entries.filter(item => now() - item.at < TTL && item.at <= now() + 5_000); };
  return {
    record(category: ClientDiagnostic['category'], detail: Omit<ClientDiagnostic,'id' | 'at' | 'category'> = {}) {
      const item = { ...detail, id: newRequestId(), category, at: now() };
      readDiagnostics([item], now()); trim(); entries.push(item);
      if (entries.length > LIMIT) { entries.shift(); dropped++; }
      for (const listener of listeners) listener();
    },
    snapshot() { trim(); return entries.map(item => ({ ...item })); },
    hydrate(input: unknown) {
      const saved = readDiagnostics(input, now()), ids = new Set(entries.map(item => item.id));
      const fresh: ClientDiagnostic[] = [];
      for (const item of saved) {
        if (ids.has(item.id)) continue;
        ids.add(item.id);
        fresh.push(item);
      }
      entries = [...fresh, ...entries].slice(-LIMIT); trim();
    },
    acknowledge(ids: readonly string[]) { const saved = new Set(ids); entries = entries.filter(item => !saved.has(item.id)); },
    clear() { entries = []; dropped = 0; },
    dropped() { return dropped; },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
export const clientDiagnostics = createDiagnosticBuffer(() => Date.now() + serverOffset());
