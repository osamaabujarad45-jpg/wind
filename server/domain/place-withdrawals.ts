// Durable runtime place & contact withdrawals (tombstones) across /suggest, /nearby, and /reverse.
// Prevents stale/private OSM phones, hours, websites, or bad rows from resurfacing before a PBF rebuild.
import { crowKm, foldPlace, type Point, type Role, type User } from '../../src/model.ts';
import { hasMarkup, visibleText } from '../../src/place-rules.ts';
import { holdsPhoneNumber } from './phone-identity.ts';
import type { SQLInputValue } from 'node:sqlite';

type Row = Record<string, any>;
type Register = (method: string, path: string, handler: (ctx: { user: User; body: Row; params: string[]; query: URLSearchParams }) => Promise<unknown>) => unknown;
type WriteResult = { changes: number | bigint; lastInsertRowid: number | bigint };
type Transaction = <T>(work: () => Promise<T>) => Promise<T>;
type Guards = {
  all: (sql: string, ...params: SQLInputValue[]) => Promise<Row[]>;
  one: (sql: string, ...params: SQLInputValue[]) => Promise<Row | undefined>;
  run: (sql: string, ...params: SQLInputValue[]) => Promise<WriteResult>;
  fail: (status: number, code: string) => never;
  need: (user: User, ...roles: Role[]) => void;
  defer?: (effect: () => void) => void;
  transaction?: Transaction;
};

export type WithdrawalScope = 'record' | 'phone' | 'website' | 'hours' | 'contacts';
export type WithdrawalStatus = 'active' | 'restored';
export type PlaceWithdrawal = {
  id: number;
  targetKey: string;
  foldedName: string;
  latitude: number | null;
  longitude: number | null;
  scope: WithdrawalScope;
  status: WithdrawalStatus;
  reason: string;
  createdBy: number | null;
  restoredBy: number | null;
  createdAt: number;
  restoredAt: number | null;
  updatedAt: number;
};

export const WITHDRAWAL_SCOPES: readonly WithdrawalScope[] = ['record', 'phone', 'website', 'hours', 'contacts'];
const finite = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= max;

/** Deterministic key for targeting a place withdrawal across archives (prefers OSM ID when present). */
export function placeWithdrawalKey(input: { osmId?: string; kind: string; ar?: string; en?: string; name?: string; latitude: number; longitude: number }): string {
  if (input.osmId && /^[nw]\d+$/.test(input.osmId)) return `osm:${input.osmId}`;
  const label = foldPlace(input.ar || input.en || input.name || '').slice(0, 80);
  return `coord:${input.kind}:${label}:${input.latitude.toFixed(4)},${input.longitude.toFixed(4)}`;
}

const toPublic = (row: Row): PlaceWithdrawal => ({
  id: Number(row.id),
  targetKey: String(row.target_key),
  foldedName: String(row.folded_name ?? ''),
  latitude: row.lat == null ? null : Number(row.lat),
  longitude: row.lng == null ? null : Number(row.lng),
  scope: row.scope as WithdrawalScope,
  status: row.status as WithdrawalStatus,
  reason: String(row.reason ?? ''),
  createdBy: row.created_by == null ? null : Number(row.created_by),
  restoredBy: row.restored_by == null ? null : Number(row.restored_by),
  createdAt: Number(row.created_at),
  restoredAt: row.restored_at == null ? null : Number(row.restored_at),
  updatedAt: Number(row.updated_at),
});

export async function activePlaceWithdrawals(guards: Pick<Guards, 'all'>): Promise<PlaceWithdrawal[]> {
  // Read live from the indexed partial status set on every request so multi-worker / multi-schema reads never serve stale withdrawn contacts.
  return (await guards.all(`SELECT * FROM place_withdrawals WHERE status = 'active' ORDER BY id`)).map(toPublic);
}

/** Re-folds the label segment of a stored `coord:<kind>:<label>:<lat>,<lng>` targetKey so legacy records remain matched after foldPlace updates. */
function normalizeWithdrawalTargetKey(key: string): string {
  if (!key.startsWith('coord:')) return key;
  const firstColon = key.indexOf(':');
  const secondColon = key.indexOf(':', firstColon + 1);
  const lastColon = key.lastIndexOf(':');
  if (secondColon < 0 || lastColon <= secondColon) return key;
  const kind = key.slice(firstColon + 1, secondColon);
  const label = foldPlace(key.slice(secondColon + 1, lastColon)).slice(0, 80);
  const coords = key.slice(lastColon + 1);
  return `coord:${kind}:${label}:${coords}`;
}

const WITHDRAWAL_ARTICLES = new Set(['al', 'el', 'ال']);
const SUN_ARTICLE_PREFIX: Record<string, string> = {
  ar: 'r', as: 's', ash: 'sh', at: 't', ath: 'th', ad: 'd', adh: 'dh', an: 'n', az: 'z',
};

/** Article-insensitive folded label for cross-source same-site matching within 30 m. */
function withdrawalNameKey(value: string): string {
  const parts = foldPlace(value).split(' ').filter(Boolean).map(tok => tok.length > 3 && tok.startsWith('ال') ? tok.slice(2) : tok);
  const kept = parts.filter((tok, idx) => {
    if (WITHDRAWAL_ARTICLES.has(tok)) return false;
    const sun = SUN_ARTICLE_PREFIX[tok];
    const next = parts[idx + 1];
    return !(sun && next && next.length >= 2 && next.startsWith(sun));
  });
  return (kept.length ? kept : parts).join(' ');
}

function sameSiteNameMatch(targetName: string, hitNames: readonly string[]): boolean {
  const targetFolded = foldPlace(targetName);
  if (!targetFolded) return false;
  const foldedHitNames = hitNames.map(foldPlace).filter(Boolean);
  if (foldedHitNames.includes(targetFolded)) return true;
  const targetKey = withdrawalNameKey(targetName);
  return targetKey.length >= 2 && hitNames.some(name => withdrawalNameKey(name) === targetKey);
}

export function withdrawalMatches(w: Pick<PlaceWithdrawal, 'targetKey' | 'foldedName' | 'latitude' | 'longitude'>,
  hit: { placeKey?: string; name: string; altNames?: string[]; latitude: number; longitude: number }): boolean {
  if (hit.placeKey && (w.targetKey === hit.placeKey || normalizeWithdrawalTargetKey(w.targetKey) === normalizeWithdrawalTargetKey(hit.placeKey))) return true;
  // Two distinct OSM element IDs are provably different entities/branches and must never suppress each other by proximity.
  if (w.targetKey.startsWith('osm:') && hit.placeKey?.startsWith('osm:') && w.targetKey !== hit.placeKey) return false;
  // Cross-source / coordinate fallback (e.g. an osm:* withdrawal blocking a same-site approved suggestion) requires same folded/article-normalized name within 30 m.
  if (!w.foldedName || w.latitude == null || w.longitude == null) return false;
  if (crowKm(hit, { latitude: w.latitude, longitude: w.longitude }) > 0.03) return false;
  return sameSiteNameMatch(w.foldedName, [hit.name, ...(hit.altNames ?? [])]);
}

/** Applies active withdrawals to a place hit. Returns null when the entire record is withdrawn. */
export function applyPlaceWithdrawals<T extends { placeKey?: string; name: string; latitude: number; longitude: number; phone?: string; website?: string; hours?: string; contactStatus?: string }>(
  hit: T, withdrawals: readonly PlaceWithdrawal[], altNames?: string[],
): T | null {
  if (!withdrawals.length) return hit;
  let next: T | null = null;
  for (const w of withdrawals) {
    if (!withdrawalMatches(w, { ...hit, altNames })) continue;
    if (w.scope === 'record') return null;
    next ??= { ...hit };
    if (w.scope === 'phone' || w.scope === 'contacts') delete next.phone;
    if (w.scope === 'website' || w.scope === 'contacts') delete next.website;
    if (w.scope === 'hours' || w.scope === 'contacts') delete next.hours;
  }
  if (!next) return hit;
  if (!next.phone && !next.website && !next.hours) delete next.contactStatus;
  return next;
}

export function registerPlaceWithdrawalRoutes(route: Register, guards: Guards): void {
  const within = <T>(work: () => Promise<T>) => guards.transaction ? guards.transaction(work) : work();

  route('GET', '/api/admin/place-withdrawals', async ({ user, query }) => {
    guards.need(user, 'admin');
    const requested = query.get('status');
    const status: WithdrawalStatus = requested === 'restored' ? 'restored' : 'active';
    const rows = await guards.all('SELECT * FROM place_withdrawals WHERE status = ? ORDER BY id DESC LIMIT 200', status);
    return { withdrawals: rows.map(toPublic) };
  });

  route('POST', '/api/admin/place-withdrawals', async ({ user, body }) => {
    guards.need(user, 'admin');
    if (!body || Array.isArray(body) || typeof body !== 'object') guards.fail(400, 'invalid_input');
    const scope = typeof body.scope === 'string' && WITHDRAWAL_SCOPES.includes(body.scope as WithdrawalScope)
      ? body.scope as WithdrawalScope : guards.fail(400, 'invalid_input');
    const reason = visibleText(body.reason);
    if (reason.length < 5 || reason.length > 240 || hasMarkup(reason) || holdsPhoneNumber(reason)) guards.fail(400, 'invalid_input');
    const rawTarget = visibleText(body.targetKey);
    const rawName = visibleText(body.name);
    const foldedName = rawName ? foldPlace(rawName).slice(0, 120) : '';
    const latRaw = body.latitude ?? body.lat;
    const lngRaw = body.longitude ?? body.lng;
    const point: Point | null = latRaw !== undefined && lngRaw !== undefined && finite(Number(latRaw), 90) && finite(Number(lngRaw), 180)
      ? { latitude: Number(latRaw), longitude: Number(lngRaw) } : null;
    // Always require name + coordinates so an osm:* withdrawal also suppresses same-site approved suggestions (no cross-source bypass).
    if (!foldedName || !point) guards.fail(400, 'invalid_input');
    const kind = visibleText(body.kind) || 'poi';
    const targetKey = rawTarget
      ? (rawTarget.length >= 3 && rawTarget.length <= 240 && !hasMarkup(rawTarget) ? rawTarget : guards.fail(400, 'invalid_input'))
      : placeWithdrawalKey({ kind, name: rawName, latitude: point.latitude, longitude: point.longitude });

    return within(async () => {
      const existing = await guards.one(`SELECT * FROM place_withdrawals WHERE status = 'active' AND target_key = ? AND scope = ?`, targetKey, scope);
      if (existing) return { withdrawal: toPublic(existing), duplicate: true };
      const now = Date.now();
      const inserted = await guards.run(`INSERT INTO place_withdrawals
        (target_key, folded_name, lat, lng, scope, status, reason, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        targetKey, foldedName, point.latitude, point.longitude, scope, reason, user.id, now, now);
      if (!Number(inserted.changes)) {
        const raced = await guards.one(`SELECT * FROM place_withdrawals WHERE status = 'active' AND target_key = ? AND scope = ?`, targetKey, scope);
        if (raced) return { withdrawal: toPublic(raced), duplicate: true };
        guards.fail(409, 'withdrawal_changed');
      }
      const id = Number(inserted.lastInsertRowid);
      await guards.run(`INSERT INTO place_withdrawal_audit (withdrawal_id, actor_id, action, reason, created_at) VALUES (?, ?, 'withdraw', ?, ?)`, id, user.id, reason, now);
      const created = await guards.one('SELECT * FROM place_withdrawals WHERE id = ?', id) ?? guards.fail(500, 'server_error');
      return { withdrawal: toPublic(created), duplicate: false };
    });
  });

  route('POST', '/api/admin/place-withdrawals/:id/restore', async ({ user, params, body }) => {
    guards.need(user, 'admin');
    const id = Number(params[0]);
    if (!Number.isSafeInteger(id) || id < 1) guards.fail(400, 'invalid_input');
    const reason = visibleText(body?.reason);
    if (reason.length < 5 || reason.length > 240 || hasMarkup(reason) || holdsPhoneNumber(reason)) guards.fail(400, 'invalid_input');

    return within(async () => {
      const current = await guards.one('SELECT * FROM place_withdrawals WHERE id = ?', id);
      if (!current) guards.fail(404, 'not_found');
      if (current.status === 'restored') return { withdrawal: toPublic(current) };
      const now = Date.now();
      const updated = await guards.run(`UPDATE place_withdrawals SET status = 'restored', restored_by = ?, restored_at = ?, updated_at = ? WHERE id = ? AND status = 'active'`,
        user.id, now, now, id);
      if (!Number(updated.changes)) guards.fail(409, 'withdrawal_changed');
      await guards.run(`INSERT INTO place_withdrawal_audit (withdrawal_id, actor_id, action, reason, created_at) VALUES (?, ?, 'restore', ?, ?)`, id, user.id, reason, now);
      const row = await guards.one('SELECT * FROM place_withdrawals WHERE id = ?', id) ?? guards.fail(500, 'server_error');
      return { withdrawal: toPublic(row) };
    });
  });
}
