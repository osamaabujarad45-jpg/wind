// Phase 23 (L1): Wind Place Codes API — <=4m deterministic codes + revocable expiring capability shares.
import { createHash, randomBytes } from 'node:crypto';
import type { Persistence, Row } from '../db/persistence.ts';
import { holdsPhoneNumber, servedCity } from '../../src/model.ts';
import { decodePlaceCode, encodePlaceCode, PLACE_CODE_PRECISION_METERS } from '../../src/place-code.ts';

type Fail = (status: number, code: string) => never;
type Actor = { id: number; role: string; status: string };
type Context = { user: Actor; params: string[]; body: Row };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown> | unknown, isPublic?: boolean) => unknown;

const ENTRANCE_ROLES = new Set(['main', 'building', 'gate', 'shop', 'loading']);
const MIN_TTL_HOURS = 1;
const MAX_TTL_HOURS = 720; // 30 days max
const DEFAULT_TTL_HOURS = 168; // 7 days
const HOUR_MS = 3_600_000;
const TOKEN_HEX = /^[a-f0-9]{48}$/;
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export type PlaceCodeRouteDeps = {
  db: Persistence;
  one: (sql: string, ...args: any[]) => Promise<Row | undefined>;
  run: (sql: string, ...args: any[]) => Promise<any>;
  fail: Fail;
  limit: (key: string, max: number, windowMs: number) => Promise<unknown>;
};

export async function placeCodeSharesReady(db: Persistence): Promise<boolean> {
  if (db.backend === 'postgres') {
    const row = await db.one("SELECT to_regclass('place_code_shares') AS tbl");
    return !!row?.tbl;
  }
  const row = await db.one("SELECT name FROM sqlite_master WHERE type='table' AND name='place_code_shares'");
  return !!row?.name;
}

export function registerPlaceCodeRoutes(route: Register, deps: PlaceCodeRouteDeps) {
  const { db, one, run, fail, limit } = deps;

  route('POST', '/api/place-codes', async ({ user, body }) => {
    await limit(`place-code-create:${user.id}`, 30, 10 * 60_000);
    const lat = Number(body?.latitude);
    const lng = Number(body?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) fail(400, 'invalid_point');
    const point = { latitude: lat, longitude: lng };
    const cityId = servedCity(point);
    if (!cityId) return fail(400, 'outside_service_area');

    const entranceRole = body?.entranceRole === undefined ? 'main' : String(body.entranceRole).trim();
    if (!ENTRANCE_ROLES.has(entranceRole)) fail(400, 'invalid_entrance_role');

    const rawLabel = body?.label === undefined ? '' : String(body.label).trim();
    if (rawLabel.length > 80 || /[\r\n\0]/.test(rawLabel)) fail(400, 'invalid_label');
    if (rawLabel && holdsPhoneNumber(rawLabel)) fail(400, 'pii_not_allowed');

    const ttlHours = body?.ttlHours === undefined ? DEFAULT_TTL_HOURS : Number(body.ttlHours);
    if (!Number.isInteger(ttlHours) || ttlHours < MIN_TTL_HOURS || ttlHours > MAX_TTL_HOURS) {
      fail(400, 'invalid_ttl');
    }

    const code = encodePlaceCode(point, cityId);
    const now = Date.now();
    const expiresAt = now + ttlHours * HOUR_MS;
    if (!(await placeCodeSharesReady(db))) fail(503, 'place_codes_unavailable');

    const shareToken = randomBytes(24).toString('hex');
    await run(
      `INSERT INTO place_code_shares (token_hash, owner_user_id, place_code, city_id, lat, lng, entrance_role, label, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      sha256(shareToken), user.id, code, cityId, lat, lng, entranceRole, rawLabel, expiresAt, now,
    );

    return {
      code,
      shareToken,
      cityId,
      point,
      entranceRole,
      label: rawLabel,
      expiresAt,
      precisionMeters: PLACE_CODE_PRECISION_METERS,
    };
  });

  route('POST', '/api/place-codes/revoke', async ({ user, body }) => {
    await limit(`place-code-revoke:${user.id}`, 30, 10 * 60_000);
    const token = typeof body?.shareToken === 'string' ? body.shareToken.trim().toLowerCase() : '';
    if (!TOKEN_HEX.test(token)) fail(400, 'invalid_share_token');
    if (!(await placeCodeSharesReady(db))) fail(503, 'place_codes_unavailable');
    const now = Date.now();
    const res = await run(
      'UPDATE place_code_shares SET revoked_at = ? WHERE token_hash = ? AND owner_user_id = ? AND revoked_at IS NULL',
      now, sha256(token), user.id,
    );
    if (!Number(res.changes ?? 0)) fail(404, 'not_found');
    return { revoked: true, revokedAt: now };
  });

  route('GET', '/api/place-codes/([^/]+)', async ({ user, params }) => {
    await limit(`place-code-resolve:${user.id}`, 120, 60_000);
    let raw = '';
    try { raw = decodeURIComponent(params[0] ?? '').trim(); } catch { fail(404, 'not_found'); }
    if (!raw || raw.length > 64) fail(404, 'not_found');

    // 1. Direct deterministic Wind Place Code (offline-compatible <=4m grid center).
    const decoded = decodePlaceCode(raw);
    if (decoded) {
      return {
        shared: false,
        code: decoded.code,
        cityId: decoded.cityId,
        point: decoded.point,
        precisionMeters: decoded.precisionMeters,
      };
    }

    // 2. Revocable expiring capability share token (exact entrance pin + entrance role).
    const normalizedToken = raw.toLowerCase();
    if (!TOKEN_HEX.test(normalizedToken)) fail(404, 'not_found');
    if (!(await placeCodeSharesReady(db))) fail(404, 'not_found');
    const now = Date.now();
    const row = await one(
      `SELECT place_code, city_id, lat, lng, entrance_role, label, expires_at
       FROM place_code_shares
       WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?`,
      sha256(normalizedToken), now,
    );
    if (!row) return fail(404, 'not_found');
    return {
      shared: true,
      code: String(row.place_code),
      cityId: String(row.city_id),
      point: { latitude: Number(row.lat), longitude: Number(row.lng) },
      entranceRole: String(row.entrance_role),
      label: String(row.label ?? ''),
      expiresAt: Number(row.expires_at),
      precisionMeters: PLACE_CODE_PRECISION_METERS,
    };
  });
}
