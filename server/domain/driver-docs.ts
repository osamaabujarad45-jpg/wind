// P63.3 (PR-P0-B): operator-recorded captain & vehicle document verification and revocation on SQLite.
// Keeps append-only check history (driver_doc_checks) and preserves carried orders on revocation.
import type { Persistence, Row } from '../db/persistence.ts';
import { driverDocumentRefusal } from './eligibility.ts';
import { needStaff, staffActor } from './ops.ts';

type Fail = (status: number, message: string) => never;
type Actor = { id: number; role: string; status: string };
type Context = { user: Actor; params: string[]; body: Row };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown>) => unknown;

type Deps = {
  db: Persistence;
  one: (sql: string, ...args: any[]) => Promise<Row | undefined>;
  all: (sql: string, ...args: any[]) => Promise<Row[]>;
  run: (sql: string, ...args: any[]) => Promise<any>;
  fail: Fail;
  need: (user: any, ...roles: any[]) => void;
};

const VEHICLE_CLASSES = ['bicycle', 'motorcycle', 'car', 'van', 'truck'] as const;
const DOC_STATES = ['approved', 'suspended', 'expired'] as const;
const CHECK_KINDS = ['driver_license', 'vehicle_registration', 'vehicle_inspection', 'insurance_or_waiver'] as const;
const CHECK_OUTCOMES = ['approved', 'rejected', 'invalid', 'suspended'] as const;

const parseId = (raw: unknown, fail: Fail) => {
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1) fail(400, 'invalid_input');
  return n;
};
const parseText = (raw: unknown, min: number, max: number, fail: Fail, code = 'invalid_input') => {
  if (typeof raw !== 'string') fail(400, code);
  const s = raw.trim();
  if (s.length < min || s.length > max || /[\x00-\x1f]/.test(s)) fail(400, code);
  return s;
};
const parseRef = (raw: unknown, fail: Fail) => {
  const s = parseText(raw, 3, 160, fail, 'invalid_evidence_ref');
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:/-]{2,159}$/.test(s)) fail(400, 'invalid_evidence_ref');
  return s;
};
const parseTs = (raw: unknown, fail: Fail) => {
  if (!Number.isSafeInteger(raw) || (raw as number) < 1) fail(400, 'invalid_validity');
  return raw as number;
};

/** Working captains whose papers end by `until`, soonest first, ended ones included: an ended paper stops their offers, so an admin
 * renews it before that. A paper that was stopped, refused or never recorded has no date to warn about; Users shows it. */
export async function papersEndingBy(db: Persistence, until: number): Promise<{ driverId: number; name: string; endsAt: number }[]> {
  if (db.backend !== 'sqlite') return [];
  const now = Date.now(); // a paper that starts later does not count yet, as in driverDocumentRefusal
  const vehiclePaper = (kind: string) => `(SELECT CASE WHEN outcome = 'approved' AND valid_from <= ? AND vehicle_revision = v.revision THEN expires_at END
    FROM driver_doc_checks WHERE vehicle_id = v.id AND kind = '${kind}' ORDER BY id DESC LIMIT 1)`;
  const rows = await db.all(`SELECT * FROM (SELECT u.id, u.name, MIN(e.valid_until, v.valid_until,
      (SELECT CASE WHEN outcome = 'approved' AND valid_from <= ? THEN expires_at END FROM driver_doc_checks WHERE driver_id = u.id AND kind = 'driver_license' ORDER BY id DESC LIMIT 1),
      ${vehiclePaper('vehicle_registration')}, ${vehiclePaper('vehicle_inspection')}) AS ends_at
    FROM driver_doc_eligibility e JOIN users u ON u.id = e.driver_id JOIN driver_doc_vehicles v ON v.id = e.vehicle_id
    WHERE e.enrolled = 1 AND e.state <> 'suspended' AND v.state <> 'suspended' AND v.class = u.vehicle AND u.role = 'driver' AND u.status = 'active')
    WHERE ends_at <= ? ORDER BY ends_at, id`, now, now, now, until);
  return rows.map(r => ({ driverId: Number(r.id), name: String(r.name), endsAt: Number(r.ends_at) }));
}

export function registerDriverDocsRoutes(route: Register, deps: Deps): void {
  const { db, one, all, run, fail } = deps;

  const ensureSqlite = () => {
    if (db.backend !== 'sqlite') fail(409, 'sqlite_driver_docs_only');
  };

  route('GET', '/api/admin/driver-docs/:driverId', async ({ user, params }) => {
    deps.need(user, 'admin');
    needStaff(await staffActor(db, user), fail, 'driver_reviewer');
    ensureSqlite();
    const driverId = parseId(params[0], fail);
    const driver = await one('SELECT id, role, status, vehicle, plate FROM users WHERE id = ?', driverId);
    if (!driver || driver.role !== 'driver') fail(404, 'not_found');
    const eligibility = await one('SELECT * FROM driver_doc_eligibility WHERE driver_id = ?', driverId) ?? null;
    const vehicle = eligibility ? (await one('SELECT * FROM driver_doc_vehicles WHERE id = ?', eligibility.vehicle_id) ?? null) : null;
    const checks = await all(
      'SELECT * FROM driver_doc_checks WHERE driver_id = ? OR (? IS NOT NULL AND vehicle_id = ?) ORDER BY id DESC LIMIT 50',
      driverId, vehicle?.id ?? null, vehicle?.id ?? null,
    );
    // The record that decides for each paper, read as driverDocumentRefusal reads it: the capped history above can miss it.
    const latest = (await Promise.all([
      one("SELECT * FROM driver_doc_checks WHERE driver_id = ? AND kind = 'driver_license' ORDER BY id DESC LIMIT 1", driverId),
      ...(vehicle ? ['vehicle_registration', 'vehicle_inspection'].map(kind =>
        one('SELECT * FROM driver_doc_checks WHERE vehicle_id = ? AND kind = ? ORDER BY id DESC LIMIT 1', vehicle.id, kind)) : []),
    ])).filter(Boolean);
    const refusal = await driverDocumentRefusal(db, driverId);
    return { driverId, vehicle, eligibility, checks, latest, refusal };
  });

  route('POST', '/api/admin/driver-docs/:driverId', async ({ user, params, body }) => {
    deps.need(user, 'admin');
    needStaff(await staffActor(db, user), fail, 'driver_reviewer');
    ensureSqlite();
    const driverId = parseId(params[0], fail);
    const plate = parseText(body.plate, 2, 40, fail);
    const vehicleClass = typeof body.vehicleClass === 'string' && (VEHICLE_CLASSES as readonly string[]).includes(body.vehicleClass)
      ? body.vehicleClass : fail(400, 'invalid_input');
    const state = body.state === undefined ? 'approved'
      : typeof body.state === 'string' && (DOC_STATES as readonly string[]).includes(body.state) ? body.state : fail(400, 'invalid_input');
    const enrolled = body.enrolled === undefined ? 1 : body.enrolled === true || body.enrolled === 1 ? 1 : body.enrolled === false || body.enrolled === 0 ? 0 : fail(400, 'invalid_input');
    const validUntil = parseTs(body.validUntil, fail);
    const evidenceRef = parseRef(body.evidenceRef, fail);
    const reason = parseText(body.reason, 5, 500, fail, 'reason_required');
    const bumpRevision = body.bumpRevision === true;

    const rawChecks = body.checks === undefined ? [] : Array.isArray(body.checks) ? body.checks : fail(400, 'invalid_input');
    if (rawChecks.length > 10) fail(400, 'invalid_input');
    const checks = rawChecks.map((item: Row) => {
      if (!item || typeof item !== 'object') fail(400, 'invalid_input');
      const kind = typeof item.kind === 'string' && (CHECK_KINDS as readonly string[]).includes(item.kind) ? item.kind : fail(400, 'invalid_input');
      const outcome = item.outcome === undefined ? 'approved'
        : typeof item.outcome === 'string' && (CHECK_OUTCOMES as readonly string[]).includes(item.outcome) ? item.outcome : fail(400, 'invalid_input');
      const validFrom = parseTs(item.validFrom, fail);
      const expiresAt = parseTs(item.expiresAt, fail);
      if (expiresAt <= validFrom) fail(400, 'invalid_validity');
      const checkRef = item.evidenceRef === undefined ? evidenceRef : parseRef(item.evidenceRef, fail);
      const checkReason = item.reason === undefined ? reason : parseText(item.reason, 5, 500, fail, 'reason_required');
      const subject = item.subject === 'driver' || item.subject === 'vehicle' ? item.subject : undefined;
      return { kind, outcome, validFrom, expiresAt, evidenceRef: checkRef, reason: checkReason, subject };
    });

    const now = Date.now();
    await db.exec('BEGIN IMMEDIATE');
    try {
      needStaff(await staffActor(db, user, true), fail, 'driver_reviewer');
      const driver = await one("SELECT id, role, status, vehicle FROM users WHERE id = ? AND phone NOT LIKE 'deleted-%'", driverId);
      if (!driver || driver.role !== 'driver') fail(404, 'not_found');

      const existingElig = await one('SELECT * FROM driver_doc_eligibility WHERE driver_id = ?', driverId);
      const byPlate = await one('SELECT * FROM driver_doc_vehicles WHERE plate = ?', plate);
      if (byPlate) {
        if (existingElig && Number(byPlate.id) !== Number(existingElig.vehicle_id)) fail(409, 'plate_in_use');
        const otherOwner = await one('SELECT driver_id FROM driver_doc_eligibility WHERE vehicle_id = ? AND driver_id <> ?', byPlate.id, driverId);
        if (otherOwner) fail(409, 'plate_in_use');
      }
      let vehicleId: number;
      let vehicleRevision: number;
      if (byPlate) {
        const nextRev = Number(byPlate.revision) + (bumpRevision || byPlate.class !== vehicleClass ? 1 : 0);
        await run(
          'UPDATE driver_doc_vehicles SET class = ?, revision = ?, state = ?, valid_until = ?, reviewer_id = ?, evidence_ref = ?, reason = ?, updated_at = ? WHERE id = ?',
          vehicleClass, nextRev, state, validUntil, user.id, evidenceRef, reason, now, byPlate.id,
        );
        vehicleId = Number(byPlate.id);
        vehicleRevision = nextRev;
      } else if (existingElig) {
        const prevVehicle = await one('SELECT * FROM driver_doc_vehicles WHERE id = ?', existingElig.vehicle_id);
        const nextRev = Number(prevVehicle?.revision ?? 1) + (bumpRevision || prevVehicle?.class !== vehicleClass || prevVehicle?.plate !== plate ? 1 : 0);
        await run(
          'UPDATE driver_doc_vehicles SET plate = ?, class = ?, revision = ?, state = ?, valid_until = ?, reviewer_id = ?, evidence_ref = ?, reason = ?, updated_at = ? WHERE id = ?',
          plate, vehicleClass, nextRev, state, validUntil, user.id, evidenceRef, reason, now, existingElig.vehicle_id,
        );
        vehicleId = Number(existingElig.vehicle_id);
        vehicleRevision = nextRev;
      } else {
        vehicleId = Number((await run(
          'INSERT INTO driver_doc_vehicles (plate, class, revision, state, valid_until, reviewer_id, evidence_ref, reason, updated_at) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)',
          plate, vehicleClass, state, validUntil, user.id, evidenceRef, reason, now,
        )).lastInsertRowid);
        vehicleRevision = 1;
      }

      if (existingElig) {
        await run(
          'UPDATE driver_doc_eligibility SET vehicle_id = ?, revision = revision + 1, enrolled = ?, state = ?, valid_until = ?, reviewer_id = ?, evidence_ref = ?, reason = ?, updated_at = ? WHERE driver_id = ?',
          vehicleId, enrolled, state, validUntil, user.id, evidenceRef, reason, now, driverId,
        );
      } else {
        await run(
          'INSERT INTO driver_doc_eligibility (driver_id, vehicle_id, revision, enrolled, state, valid_until, reviewer_id, evidence_ref, reason, updated_at) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)',
          driverId, vehicleId, enrolled, state, validUntil, user.id, evidenceRef, reason, now,
        );
      }

      for (const c of checks) {
        const driverScoped = c.kind === 'driver_license' || (c.kind === 'insurance_or_waiver' && c.subject === 'driver');
        await run(
          `INSERT INTO driver_doc_checks (driver_id, vehicle_id, vehicle_revision, kind, outcome, valid_from, expires_at, evidence_ref, reviewer_id, reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          driverScoped ? driverId : null,
          driverScoped ? null : vehicleId,
          driverScoped ? null : vehicleRevision,
          c.kind, c.outcome, c.validFrom, c.expiresAt, c.evidenceRef, user.id, c.reason, now,
        );
      }

      const refusal = await driverDocumentRefusal(db, driverId, now);
      if (refusal) await run('DELETE FROM order_offers WHERE driver_id = ?', driverId);
      await run(
        `INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, NULL, 'DRIVER_DOCS_UPDATED', ?, ?)`,
        user.id, JSON.stringify({ driverId, vehicleId, vehicleRevision, state, enrolled, checksCount: checks.length, refusal }), now,
      );
      await db.exec('COMMIT');
      const vehicle = await one('SELECT * FROM driver_doc_vehicles WHERE id = ?', vehicleId);
      const eligibility = await one('SELECT * FROM driver_doc_eligibility WHERE driver_id = ?', driverId);
      return { driverId, vehicle, eligibility, refusal };
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }
  });

  route('POST', '/api/admin/driver-docs/:driverId/revoke', async ({ user, params, body }) => {
    deps.need(user, 'admin');
    needStaff(await staffActor(db, user), fail, 'driver_reviewer');
    ensureSqlite();
    const driverId = parseId(params[0], fail);
    const kind = body.kind === undefined ? 'driver_license'
      : typeof body.kind === 'string' && (CHECK_KINDS as readonly string[]).includes(body.kind) ? body.kind : fail(400, 'invalid_input');
    const subject = body.subject === undefined ? undefined
      : body.subject === 'driver' || body.subject === 'vehicle' ? body.subject : fail(400, 'invalid_input');
    const evidenceRef = parseRef(body.evidenceRef, fail);
    const reason = parseText(body.reason, 5, 500, fail, 'reason_required');
    const now = Date.now();

    await db.exec('BEGIN IMMEDIATE');
    try {
      needStaff(await staffActor(db, user, true), fail, 'driver_reviewer');
      const driver = await one('SELECT id, role FROM users WHERE id = ?', driverId);
      if (!driver || driver.role !== 'driver') fail(404, 'not_found');
      const elig = await one('SELECT * FROM driver_doc_eligibility WHERE driver_id = ?', driverId);
      const vehicle = elig ? await one('SELECT * FROM driver_doc_vehicles WHERE id = ?', elig.vehicle_id) : undefined;
      const insuranceOnly = kind === 'insurance_or_waiver';
      const driverScoped = kind === 'driver_license' || (insuranceOnly && (subject === 'driver' || (!subject && !vehicle)));
      if (!driverScoped && !vehicle) fail(409, 'vehicle_evidence_missing');

      await run(
        `INSERT INTO driver_doc_checks (driver_id, vehicle_id, vehicle_revision, kind, outcome, valid_from, expires_at, evidence_ref, reviewer_id, reason, created_at)
         VALUES (?, ?, ?, ?, 'suspended', ?, ?, ?, ?, ?, ?)`,
        driverScoped ? driverId : null,
        driverScoped ? null : Number(vehicle!.id),
        driverScoped ? null : Number(vehicle!.revision),
        kind, now, now + 1, evidenceRef, user.id, reason, now,
      );
      if (!insuranceOnly) {
        if (driverScoped && elig) {
          await run("UPDATE driver_doc_eligibility SET state = 'suspended', revision = revision + 1, reviewer_id = ?, evidence_ref = ?, reason = ?, updated_at = ? WHERE driver_id = ?",
            user.id, evidenceRef, reason, now, driverId);
        } else if (!driverScoped && vehicle) {
          await run("UPDATE driver_doc_vehicles SET state = 'suspended', reviewer_id = ?, evidence_ref = ?, reason = ?, updated_at = ? WHERE id = ?",
            user.id, evidenceRef, reason, now, vehicle.id);
        }
        // Drop open quotes from this captain; in-flight carried custody orders stay untouched.
        await run('DELETE FROM order_offers WHERE driver_id = ?', driverId);
      }
      await run(
        `INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, NULL, 'DRIVER_DOCS_REVOKED', ?, ?)`,
        user.id, JSON.stringify({ driverId, kind, evidenceRef, reason }), now,
      );
      await db.exec('COMMIT');
      return { ok: true, driverId, refusal: await driverDocumentRefusal(db, driverId, now) };
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }
  });
}
