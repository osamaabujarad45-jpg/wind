import { randomUUID } from 'node:crypto';
import type { Persistence, Row } from '../db/persistence.ts';
import { isServiceCity, withinPickupCorrection, type Point, type User } from '../../src/model.ts';
import { destinationOriginal, type DestinationDeps, type registerDestinationRoutes } from './destination-change.ts';

type PickupDeps = Pick<DestinationDeps, 'need' | 'needActive' | 'fail' | 'limit' | 'identityKey' | 'text' |
  'bookedPoint' | 'db' | 'safetyFree' | 'wakeOrderLive' | 'getOrder' | 'uuid'> & {
  arrived: (r: Row, user: User) => Promise<boolean>;
  queuePush: (ids: number[], kind: 'pickup_request' | 'pickup_accepted' | 'pickup_declined', order: number) => Promise<unknown>;
};

export function bookedPickup(r: Row): Point | null {
  const latitude = r.booked_pickup_lat ?? r.pickup_lat;
  const longitude = r.booked_pickup_lng ?? r.pickup_lng;
  return latitude == null || longitude == null ? null : { latitude, longitude };
}

// Bind the same agreement as a destination change, plus the original pin and assignment generation.
function pickupOriginal(r: Row) {
  return JSON.stringify([destinationOriginal(r), r.assignment_epoch, r.version, bookedPickup(r), r.quote_id, r.recommended_price]);
}

function eligible(r: Row) {
  return r.service !== 'shop' && r.picked_up_at == null && isServiceCity(r.pickup_city) && !!bookedPickup(r)
    && (r.status === 'assigned' ? r.driver_id != null : r.driver_id == null && ['requested', 'searching'].includes(r.status));
}

const proposalPoint = (p: Row): Point => ({ latitude: p.pickup_lat, longitude: p.pickup_lng });

export async function pendingPickup(db: Persistence, r: Row) {
  if (r.status !== 'assigned' || !eligible(r)) return null;
  const p = await db.one(`SELECT * FROM pickup_changes WHERE order_id = ? AND driver_id = ? AND state = 'pending'
    AND expires_at > ?`, r.id, r.driver_id, Date.now());
  return p && p.original === pickupOriginal(r)
    ? { id: p.id, point: proposalPoint(p), note: p.pickup_note, expiresAt: p.expires_at } : null;
}

export function registerPickupRoutes(route: Parameters<typeof registerDestinationRoutes>[0], deps: PickupDeps) {
  const { need, needActive, fail, limit, identityKey, text, bookedPoint, uuid, db, safetyFree, arrived, queuePush, wakeOrderLive, getOrder } = deps;
  const lock = db.backend === 'postgres' ? ' FOR UPDATE' : '';
  const inTx = <T>(work: () => Promise<T>) => db.inTransaction ? work() : db.transaction(work, { commandId: randomUUID() });
  const checkPoint = (r: Row, value: unknown) => {
    const original = bookedPickup(r) ?? fail(409, 'pickup_change_unavailable');
    const point = bookedPoint(value, r.pickup_city) ?? fail(400, 'invalid_location');
    if (!withinPickupCorrection(original, point)) fail(409, 'pickup_too_far');
    return point;
  };
  const apply = (id: number, point: Point, note: string, now: number) => db.run(`UPDATE orders SET
    booked_pickup_lat = COALESCE(booked_pickup_lat, pickup_lat), booked_pickup_lng = COALESCE(booked_pickup_lng, pickup_lng),
    pickup_lat = ?, pickup_lng = ?, pickup_note = ?, updated_at = ? WHERE id = ?`, point.latitude, point.longitude, note, now, id);

  route('POST', '/api/orders/:id/pickup', async ({ user, params, body }) => {
    need(user, 'customer'); needActive(user);
    await limit(identityKey('pickup-change', user.id), 30, 10 * 60_000);
    const id = Number(params[0]);
    return inTx(async () => {
      const r = await db.one(`SELECT * FROM orders WHERE id = ? AND customer_id = ?${lock}`, id, user.id) ?? fail(404, 'not_found');
      if (!eligible(r) || await arrived(r, user)) fail(409, 'pickup_change_unavailable');
      if (body.note !== undefined && typeof body.note !== 'string') fail(400, 'invalid_input');
      const point = checkPoint(r, body.point);
      const note = body.note === undefined ? r.pickup_note : text(body.note, 200, false);
      if (point.latitude === r.pickup_lat && point.longitude === r.pickup_lng && note === r.pickup_note) {
        // Before a captain is assigned the change applies at once, so the same request after a lost reply is already done.
        // With a captain, the same holds once they have accepted this very request.
        if (r.booked_pickup_lat != null && (r.status !== 'assigned' || await db.one(`SELECT 1 FROM pickup_changes WHERE order_id = ?
          AND state = 'accepted' AND driver_id = ? AND pickup_lat = ? AND pickup_lng = ? AND pickup_note = ?`,
          id, r.driver_id, point.latitude, point.longitude, note))) return getOrder(id, user);
        fail(400, 'pickup_unchanged');
      }
      await safetyFree(id);
      const now = Date.now();
      // The same request sent again after a lost reply is still the one waiting: keep it and do not ring the captain twice.
      if (r.status === 'assigned' && await db.one(`SELECT 1 FROM pickup_changes WHERE order_id = ? AND state = 'pending' AND expires_at > ?
        AND driver_id = ? AND original = ? AND pickup_lat = ? AND pickup_lng = ? AND pickup_note = ?`,
        id, now, r.driver_id, pickupOriginal(r), point.latitude, point.longitude, note)) return getOrder(id, user);
      await db.run("UPDATE pickup_changes SET state = 'superseded', decided_at = ? WHERE order_id = ? AND state = 'pending'", now, id);
      if (r.status === 'assigned') {
        await db.run(`INSERT INTO pickup_changes (id, order_id, customer_id, driver_id, original, pickup_lat, pickup_lng,
          pickup_note, state, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
          randomUUID(), id, user.id, r.driver_id, pickupOriginal(r), point.latitude, point.longitude, note, now, now + 10 * 60_000);
        await queuePush([r.driver_id], 'pickup_request', id);
      } else {
        await apply(id, point, note, now);
      }
      wakeOrderLive?.(id);
      return getOrder(id, user);
    });
  });

  route('POST', '/api/orders/:id/pickup/decision', async ({ user, params, body }) => {
    need(user, 'driver'); needActive(user);
    if (typeof body.id !== 'string' || !uuid.test(body.id) || !['accept', 'decline'].includes(body.decision)) fail(400, 'invalid_input');
    const id = Number(params[0]);
    return inTx(async () => {
      // Always lock the order first, so a replacement and a concurrent decision serialize in the same order.
      const r = await db.one(`SELECT * FROM orders WHERE id = ?${lock}`, id) ?? fail(404, 'not_found');
      const p = await db.one('SELECT * FROM pickup_changes WHERE id = ? AND order_id = ? AND driver_id = ?', body.id, id, user.id)
        ?? fail(404, 'not_found');
      if (r.driver_id !== user.id || r.customer_id !== p.customer_id) fail(409, 'order_changed');
      const accept = body.decision === 'accept';
      const state = accept ? 'accepted' : 'declined';
      if (p.state === state) return getOrder(id, user);
      if (p.state !== 'pending' || p.expires_at <= Date.now()) fail(409, 'pickup_expired');
      if (!eligible(r) || r.status !== 'assigned' || p.original !== pickupOriginal(r) || await arrived(r, user)) fail(409, 'order_changed');
      await safetyFree(id);
      const now = Date.now();
      if (accept) await apply(id, checkPoint(r, proposalPoint(p)), p.pickup_note, now);
      await db.run("UPDATE pickup_changes SET state = ?, decided_at = ? WHERE id = ? AND state = 'pending'", state, now, p.id);
      await db.run('INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)',
        user.id, id, accept ? 'PICKUP_ACCEPTED' : 'PICKUP_DECLINED', JSON.stringify({ proposalId: p.id, assignedAt: r.assigned_at }), now);
      await queuePush([r.customer_id], accept ? 'pickup_accepted' : 'pickup_declined', id);
      wakeOrderLive?.(id);
      return getOrder(id, user);
    });
  });
}
