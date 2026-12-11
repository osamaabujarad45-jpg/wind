import { randomUUID } from 'node:crypto';
import type { Persistence, Row } from '../db/persistence.ts';
import type { CityId, Order, Point, Role, User } from '../../src/model.ts';
import { crowKm, isServiceCity } from '../../src/model.ts';
import { destinationOriginal } from './destination-change.ts';

// G-U-03: the pickup pin may be corrected by up to 150 m from the pin the order was BOOKED with, at the same fare.
// The agreement snapshot is the destination change's whole-order binding, so any later agreement change stales consent.
type Register = (method: string, path: string, handler: (ctx: { user: User; params: string[]; body: Row }) => Promise<unknown>) => unknown;

export type PickupDeps = {
  need: (user: User, ...roles: Role[]) => void;
  needActive: (user: User) => void;
  fail: (status: number, message: string) => never;
  limit: (key: string, maximum: number, windowMs: number) => Promise<unknown>;
  identityKey: (kind: string, value: string | number) => string;
  bookedPoint: (value: unknown, city: CityId) => Point | null;
  uuid: RegExp;
  db: Persistence;
  queuePush: (userIds: number[], kind: 'pickup_request' | 'pickup_accepted' | 'pickup_declined', order: number) => Promise<unknown>;
  wakeOrderLive?: (orderId: number) => void;
  getOrder: (id: number, viewer: User) => Promise<Order>;
};

const CORRECTION_KM = 0.15;
const PENDING_MS = 10 * 60_000;
const correctable = ['requested', 'searching', 'assigned'];

/** A pickup can move only before the captain reaches it; a shop's pickup is the merchant's, and goods already taken stay put. */
export function pickupEligible(r: Row) {
  return r.service !== 'shop' && correctable.includes(String(r.status)) && r.picked_up_at == null;
}

/** The pin the order was booked with: the first correction records it, every later one copies it. */
async function bookedPin(db: Persistence, r: Row) {
  const first = await db.one('SELECT booked_lat, booked_lng FROM pickup_changes WHERE order_id = ? AND booked_lat IS NOT NULL ORDER BY created_at LIMIT 1', r.id);
  const lat = first ? first.booked_lat : r.pickup_lat, lng = first ? first.booked_lng : r.pickup_lng;
  return lat == null || lng == null ? null : { latitude: Number(lat), longitude: Number(lng) };
}

const pickupView = (p: Row) => ({ id: p.id as string, city: p.pickup_city as string,
  point: p.pickup_lat == null ? null : { latitude: Number(p.pickup_lat), longitude: Number(p.pickup_lng) },
  expiresAt: Number(p.expires_at) });

/** The live proposal that still matches the order as it stands, or null. */
export async function pendingPickup(db: Persistence, r: Row) {
  if (!pickupEligible(r) || r.status !== 'assigned') return null;
  const p = await db.one("SELECT * FROM pickup_changes WHERE order_id = ? AND driver_id = ? AND state = 'pending' AND expires_at > ? ORDER BY created_at DESC LIMIT 1", r.id, r.driver_id, Date.now());
  return p && p.original === destinationOriginal(r) ? pickupView(p) : null;
}

/** The capability follows the storage, as it does for destination changes. */
export async function pickupAvailable(db: Persistence) {
  if (db.backend === 'postgres') return !!(await db.one("SELECT to_regclass('pickup_changes') AS t"))?.t;
  if (db.backend !== 'sqlite') return false;
  return !!(await db.one("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pickup_changes'"));
}

export function registerPickupRoutes(route: Register, deps: PickupDeps) {
  const { need, needActive, fail, limit, identityKey, bookedPoint, uuid, db, queuePush, wakeOrderLive, getOrder } = deps;
  const available = async () => { if (!(await pickupAvailable(db))) fail(409, 'pickup_unavailable'); };
  // The HTTP envelope already owns a transaction on PostgreSQL; SQLite keeps its short write transaction.
  const inTx = async (work: () => Promise<unknown>) => {
    if (db.inTransaction) return work();
    await db.exec(db.backend === 'postgres' ? 'BEGIN' : 'BEGIN IMMEDIATE');
    try { const value = await work(); await db.exec('COMMIT'); return value; }
    catch (error) { try { if (db.inTransaction) await db.exec('ROLLBACK'); } catch { /* the owner rolls back */ } throw error; }
  };
  const insert = (id: number, userId: number, driverId: number | null, original: string, booked: Point,
    city: CityId, point: Point, state: string, now: number, expires: number, changeId = randomUUID()) => db.run(
    `INSERT INTO pickup_changes (id, order_id, customer_id, driver_id, original, booked_lat, booked_lng, pickup_city, pickup_lat, pickup_lng, state, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    changeId, id, userId, driverId, original, booked.latitude, booked.longitude, city, point.latitude, point.longitude, state, now, expires);

  route('POST', '/api/orders/:id/pickup', async ({ user, params, body }) => {
    need(user, 'customer'); needActive(user); await available();
    await limit(identityKey('pickup-change', user.id), 30, 10 * 60_000);
    const id = Number(params[0]);
    const before = await db.one('SELECT * FROM orders WHERE id = ? AND customer_id = ?', id, user.id) ?? fail(404, 'not_found');
    if (!pickupEligible(before)) fail(409, 'pickup_unavailable');
    const city = body.city ?? before.pickup_city;
    if (!isServiceCity(city) || city !== before.pickup_city) fail(400, 'invalid_city');
    const point = bookedPoint(body.point, city) ?? fail(400, 'invalid_input');
    const booked = (await bookedPin(db, before)) ?? fail(409, 'pickup_unavailable');
    if (crowKm(booked, point) > CORRECTION_KM) fail(409, 'pickup_too_far');
    return inTx(async () => {
      const r = await db.one(`SELECT * FROM orders WHERE id = ? AND customer_id = ?${db.backend === 'postgres' ? ' FOR UPDATE' : ''}`, id, user.id) ?? fail(404, 'not_found');
      if (!pickupEligible(r) || destinationOriginal(r) !== destinationOriginal(before)) fail(409, 'order_changed');
      const bookedNow = (await bookedPin(db, r)) ?? fail(409, 'pickup_unavailable');
      if (crowKm(bookedNow, point) > CORRECTION_KM) fail(409, 'pickup_too_far');
      const now = Date.now(), original = destinationOriginal(r);
      await db.run("UPDATE pickup_changes SET state = 'replaced', decided_at = ? WHERE order_id = ? AND state = 'pending'", now, id);
      if (r.status === 'assigned') {
        if (r.driver_id == null) fail(409, 'pickup_unavailable');
        await insert(id, user.id, Number(r.driver_id), original, bookedNow, city, point, 'pending', now, now + PENDING_MS);
        wakeOrderLive?.(id);
        await queuePush([Number(r.driver_id)], 'pickup_request', id);
        return getOrder(id, user);
      }
      if (r.status !== 'requested' && r.status !== 'searching') fail(409, 'pickup_unavailable');
      const moved = await db.run('UPDATE orders SET pickup_lat = ?, pickup_lng = ?, updated_at = ? WHERE id = ? AND status = ? AND customer_id = ?',
        point.latitude, point.longitude, now, id, r.status, user.id);
      if (!moved.changes) fail(409, 'order_changed');
      await insert(id, user.id, null, original, bookedNow, city, point, 'applied', now, now);
      wakeOrderLive?.(id);
      return getOrder(id, user);
    });
  });

  route('POST', '/api/orders/:id/pickup/decision', async ({ user, params, body }) => {
    need(user, 'driver'); needActive(user); await available();
    if (typeof body.id !== 'string' || !uuid.test(body.id) || !['accept', 'decline'].includes(body.decision)) fail(400, 'invalid_input');
    const id = Number(params[0]);
    return inTx(async () => {
      const p = await db.one('SELECT * FROM pickup_changes WHERE id = ? AND order_id = ? AND driver_id = ?', body.id, id, user.id) ?? fail(404, 'not_found');
      const desired = body.decision === 'accept' ? 'accepted' : 'declined';
      if (p.state === desired) return getOrder(id, user);
      if (p.state !== 'pending' || p.expires_at <= Date.now()) fail(409, 'pickup_expired');
      const r = await db.one(`SELECT * FROM orders WHERE id = ?${db.backend === 'postgres' ? ' FOR UPDATE' : ''}`, id) ?? fail(404, 'not_found');
      if (!pickupEligible(r) || r.driver_id !== user.id || p.original !== destinationOriginal(r)) fail(409, 'order_changed');
      const now = Date.now();
      if (desired === 'accepted') {
        if (p.pickup_lat == null || p.pickup_lng == null) fail(409, 'pickup_unavailable');
        // Only the pin moves: price, discount, commission and the stored tariff stay exactly as agreed.
        const moved = await db.run('UPDATE orders SET pickup_lat = ?, pickup_lng = ?, updated_at = ? WHERE id = ? AND status = ? AND driver_id = ?',
          p.pickup_lat, p.pickup_lng, now, id, r.status, user.id);
        if (!moved.changes) fail(409, 'order_changed');
      }
      await db.run('UPDATE pickup_changes SET state = ?, decided_at = ? WHERE id = ? AND state = ?', desired, now, p.id, 'pending');
      await db.run('INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)',
        user.id, id, desired === 'accepted' ? 'PICKUP_ACCEPTED' : 'PICKUP_DECLINED',
        JSON.stringify({ proposalId: p.id, driverId: user.id, assignedAt: r.assigned_at }), now);
      await queuePush([r.customer_id], desired === 'accepted' ? 'pickup_accepted' : 'pickup_declined', id);
      wakeOrderLive?.(id);
      return getOrder(id, user);
    });
  });

  route('POST', '/api/orders/:id/pickup/withdraw', async ({ user, params, body }) => {
    need(user, 'customer'); needActive(user); await available();
    if (typeof body.id !== 'string' || !uuid.test(body.id)) fail(400, 'invalid_input');
    const id = Number(params[0]);
    return inTx(async () => {
      const p = await db.one('SELECT * FROM pickup_changes WHERE id = ? AND order_id = ? AND customer_id = ?', body.id, id, user.id) ?? fail(404, 'not_found');
      if (p.state === 'withdrawn') return getOrder(id, user);
      if (p.state !== 'pending' || p.expires_at <= Date.now()) fail(409, 'pickup_expired');
      const r = await db.one('SELECT * FROM orders WHERE id = ? AND customer_id = ?', id, user.id) ?? fail(404, 'not_found');
      if (!pickupEligible(r) || p.original !== destinationOriginal(r)) fail(409, 'order_changed');
      await db.run("UPDATE pickup_changes SET state = 'withdrawn', decided_at = ? WHERE id = ? AND state = 'pending'", Date.now(), p.id);
      wakeOrderLive?.(id);
      return getOrder(id, user);
    });
  });
}
