import { acceptedFareChange, storedFareAmounts } from './journey.ts';
import { durableProtocolAvailable } from './events.ts';
import { randomUUID } from 'node:crypto';
import type { Persistence, Row } from '../db/persistence.ts';
import type { CityId, Order, Plan, Point, Role, Settings, User } from '../../src/model.ts';
import { isServiceCity, overCashCeiling, sharedRideAllowed } from '../../src/model.ts';
import { codGoodsMinor } from './payments.ts';
import { tariffSnapshotFor } from './quotes.ts';

// SPEC-change-destination.md: a proposal binds the whole agreement and assignment, not merely an order id.
type Register = (method: string, path: string, handler: (ctx: { user: User; params: string[]; body: Row }) => Promise<unknown>) => unknown;

export type DestinationDeps = {
  need: (user: User, ...roles: Role[]) => void;
  needActive: (user: User) => void;
  fail: (status: number, message: string) => never;
  limit: (key: string, maximum: number, windowMs: number) => Promise<unknown>;
  identityKey: (kind: string, value: string | number) => string;
  text: (value: unknown, max: number, required?: boolean) => string;
  bookedPoint: (value: unknown, city: CityId) => Point | null;
  uuid: RegExp;
  db: Persistence;
  settings: () => Promise<Settings>;
  tariffVersionFor: (settings: Record<string, unknown>) => string;
  activePlan: (userId: number) => Promise<Plan | null>;
  safetyFree: (orderId: number) => Promise<unknown>;
  queuePush: (userIds: number[], kind: 'destination_request' | 'destination_accepted' | 'destination_declined', order: number) => Promise<unknown>;
  wakeOrderLive?: (orderId: number) => void;
  getOrder: (id: number, viewer: User) => Promise<Order>;
  recommend: (user: User, body: Row, tariff?: Settings) => Promise<{ price: number; km: number; minutes: number;
    slow: string[]; closed: string[]; avoids: string[]; estimated: boolean }>;
  restoredDiscount: (orderId: number, price: number, current: number | null) => Promise<number | null>;
  commissionOn: (price: number, rate: number) => number;
};

const changeable = ['assigned', 'at_pickup', 'in_transit'];

/** Old assignments store only a rounded amount, so they cannot recover the rate and stay unchanged. */
export function destinationEligible(r: Row) {
  // A shop order's destination is fixed once the shop accepts (DLV-11): the customer edits it before acceptance instead.
  // A sender pays at pickup and nothing is collected at the door, so a later fare change could be neither collected nor refunded.
  if (r.collected_cents != null || (r.cash_payer === 'sender' && r.status === 'in_transit')) return false;
  return !!r.driver_id && r.service !== 'shop' && changeable.includes(r.status) && typeof r.commission_rate === 'number'
    && Number.isFinite(r.commission_rate) && r.commission_rate >= 0 && r.commission_rate <= 1 && r.commission != null;
}

export function destinationOriginal(r: Row) {
  return JSON.stringify([r.customer_id, r.driver_id, r.assigned_at, r.status, r.service, r.option, r.loading_help, r.shared,
    r.pickup_city, r.pickup_lat, r.pickup_lng, r.pickup_note, r.dropoff_city, r.dropoff_lat, r.dropoff_lng,
    r.dropoff_note, r.price, r.discount, r.commission, r.commission_rate, r.updated_at]);
}

function destinationView(p: Row, r: Row) {
  return { id: p.id as string, city: p.dropoff_city,
    point: p.dropoff_lat == null ? null : { latitude: p.dropoff_lat as number, longitude: p.dropoff_lng as number },
    note: p.dropoff_note as string, oldPrice: r.price as number, oldDiscount: (r.discount ?? 0) as number,
    price: p.price as number, discount: (p.discount ?? 0) as number, commission: p.commission as number,
    expiresAt: p.expires_at as number, road: JSON.parse(p.road_info as string) };
}

/** The live proposal that still matches the order as it stands, or null. */
export async function pendingDestination(db: Persistence, r: Row) {
  if (!destinationEligible(r)) return null;
  const p = await db.one("SELECT * FROM destination_changes WHERE order_id = ? AND driver_id = ? AND state = 'pending' AND expires_at > ? ORDER BY created_at DESC LIMIT 1", r.id, r.driver_id, Date.now());
  return p && p.original === destinationOriginal(r) ? destinationView(p, r) : null;
}

const destinationTablePresent = new WeakMap<Persistence, boolean>();
/** T33: the capability follows the storage, not the dialect — either backend that hosts the tables serves it. */
export async function destinationAvailable(db: Persistence) {
  if (destinationTablePresent.get(db)) return true;
  const present = db.backend === 'postgres'
    ? !!(await db.one("SELECT to_regclass('destination_changes') AS t"))?.t
    : db.backend === 'sqlite'
      ? !!(await db.one("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'destination_changes'"))
      : false;
  if (present) destinationTablePresent.set(db, true);
  return present;
}
// A new fare must not overtake money already moving for the order: a live payment intent or an unsettled cash receipt.
// Ledger journals are posted only when an order finishes, after the window in which its destination can change.
async function destinationPaymentActive(db: Persistence, orderId: number) {
  const tables = db.backend === 'postgres'
    ? await db.one("SELECT to_regclass('payment_intents') AS intents, to_regclass('cash_receipts') AS receipts")
    : await db.one("SELECT MAX(name = 'payment_intents') AS intents, MAX(name = 'cash_receipts') AS receipts FROM sqlite_master WHERE type = 'table' AND name IN ('payment_intents', 'cash_receipts')");
  if (tables?.intents && await db.one("SELECT order_id FROM payment_intents WHERE order_id = ? AND status NOT IN ('failed', 'voided', 'refunded') LIMIT 1", orderId)) return true;
  return !!(tables?.receipts && await db.one("SELECT order_id FROM cash_receipts WHERE order_id = ? AND status <> 'settled' LIMIT 1", orderId));
}
export function registerDestinationRoutes(route: Register, deps: DestinationDeps) {
  const { need, needActive, fail, limit, identityKey, text, bookedPoint, uuid, db, settings, tariffVersionFor,
    activePlan, safetyFree, queuePush, wakeOrderLive, getOrder, recommend, restoredDiscount, commissionOn } = deps;
  const available = async () => { if (!(await destinationAvailable(db))) fail(409, 'destination_unavailable'); };
  const checkStoredStop = (p: Row, order: Row) => {
    if (order.shared && !sharedRideAllowed(order.pickup_city, p.dropoff_city)) fail(409, 'pooling_unavailable');
    if (!isServiceCity(p.dropoff_city)) fail(400, 'invalid_city');
    bookedPoint(p.dropoff_lat == null ? null : { latitude: p.dropoff_lat, longitude: p.dropoff_lng }, p.dropoff_city);
  };
  // The HTTP envelope already owns a transaction on PostgreSQL — join it; SQLite keeps its short write transaction.
  const inTx = async (work: () => Promise<unknown>) => {
    if (db.inTransaction) return work();
    await db.exec(db.backend === 'postgres' ? 'BEGIN' : 'BEGIN IMMEDIATE');
    try { const value = await work(); await db.exec('COMMIT'); return value; }
    catch (error) { try { if (db.inTransaction) await db.exec('ROLLBACK'); } catch { /* the owner rolls back */ } throw error; }
  };

  route('POST', '/api/orders/:id/destination/quote', async ({ user, params, body }) => {
    need(user, 'customer'); needActive(user); await available();
    await limit(identityKey('destination-quote', user.id), 60, 10 * 60_000);
    const id = Number(params[0]);
    const before = await db.one('SELECT * FROM orders WHERE id = ? AND customer_id = ?', id, user.id) ?? fail(404, 'not_found');
    if (!destinationEligible(before)) fail(409, 'destination_unavailable');
    if (await pendingDestination(db, before)) fail(409, 'destination_pending');
    if (await destinationPaymentActive(db, id)) fail(409, 'payment_in_progress');
    if (!isServiceCity(body.city)) fail(400, 'invalid_city');
    const note = text(body.note, 200);
    const point = bookedPoint(body.point, body.city);
    if (body.city === before.dropoff_city && note === before.dropoff_note &&
      (point?.latitude ?? null) === before.dropoff_lat && (point?.longitude ?? null) === before.dropoff_lng) fail(400, 'destination_unchanged');
    const pricing = await settings();
    const tariff = tariffVersionFor(tariffSnapshotFor(pricing, before.service));
    const plan = await activePlan(user.id);
    // A shared seat keeps its seat price when the drop-off moves: the quote is priced as the order was booked.
    const proposal = await recommend(user, { service: before.service, option: before.option, loadingHelp: !!before.loading_help, shared: !!before.shared,
      pickupCity: before.pickup_city, dropoffCity: body.city,
      pickupPoint: before.pickup_lat == null ? null : { latitude: before.pickup_lat, longitude: before.pickup_lng }, dropoffPoint: point }, pricing);
    // ADM-12: the door collects the new fare plus any goods COD, so the quote refuses a sum above the ceiling.
    if (overCashCeiling(await settings(), proposal.price + await codGoodsMinor(db, id) / 100)) fail(409, 'over_cash_ceiling');
    const discount = await restoredDiscount(id, proposal.price, before.discount);
    const changeId = randomUUID(), now = Date.now();
    return inTx(async () => {
      const current = await db.one(`SELECT * FROM orders WHERE id = ? AND customer_id = ?${db.backend === 'postgres' ? ' FOR UPDATE' : ''}`, id, user.id) ?? fail(404, 'not_found');
      if (!destinationEligible(current) || destinationOriginal(current) !== destinationOriginal(before)) fail(409, 'order_changed');
      if (await pendingDestination(db, current)) fail(409, 'destination_pending');
      if (await destinationPaymentActive(db, id)) fail(409, 'payment_in_progress');
      if (tariffVersionFor(tariffSnapshotFor(await settings(), current.service)) !== tariff || await activePlan(user.id) !== plan) fail(409, 'price_changed');
      await db.run("DELETE FROM destination_changes WHERE order_id = ? AND state IN ('quote', 'pending') AND expires_at < ?", id, now - 86_400_000);
      const road = { slow: proposal.slow, closed: proposal.closed, avoids: proposal.avoids, estimated: proposal.estimated, minutes: proposal.minutes };
      await db.run(`INSERT INTO destination_changes (id, order_id, customer_id, driver_id, original, dropoff_city, dropoff_lat, dropoff_lng,
        dropoff_note, price, discount, commission, route_km, road_info, tariff_version, customer_plan, state, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'quote', ?, ?)`,
      changeId, id, user.id, current.driver_id, destinationOriginal(current), body.city, point?.latitude ?? null, point?.longitude ?? null,
      note, proposal.price, discount, commissionOn(proposal.price, current.commission_rate), proposal.km, JSON.stringify(road), tariff, plan, now, now + 120_000);
      const saved = (await db.one('SELECT * FROM destination_changes WHERE id = ?', changeId))!;
      wakeOrderLive?.(id);
      return destinationView(saved, current);
    });
  });

  route('POST', '/api/orders/:id/destination/propose', async ({ user, params, body }) => {
    need(user, 'customer'); needActive(user); await available();
    if (typeof body.id !== 'string' || !uuid.test(body.id)) fail(400, 'invalid_input');
    const id = Number(params[0]);
    return inTx(async () => {
      const r = await db.one(`SELECT * FROM orders WHERE id = ? AND customer_id = ?${db.backend === 'postgres' ? ' FOR UPDATE' : ''}`, id, user.id) ?? fail(404, 'not_found');
      const p = await db.one('SELECT * FROM destination_changes WHERE id = ? AND order_id = ? AND customer_id = ?', body.id, id, user.id) ?? fail(404, 'not_found');
      if (p.state === 'accepted') return getOrder(id, user); // the captain answered before this resend after a lost reply arrived
      if (p.state === 'pending' && p.expires_at > Date.now() && p.original === destinationOriginal(r)) return getOrder(id, user);
      if (p.state !== 'quote' || p.expires_at <= Date.now()) fail(409, 'destination_expired');
      if (!destinationEligible(r) || p.original !== destinationOriginal(r)) fail(409, 'order_changed');
      if (await destinationPaymentActive(db, id)) fail(409, 'payment_in_progress');
      checkStoredStop(p, r);
      if (await pendingDestination(db, r)) fail(409, 'destination_pending');
      if (tariffVersionFor(tariffSnapshotFor(await settings(), r.service)) !== p.tariff_version || await activePlan(user.id) !== p.customer_plan) fail(409, 'price_changed');
      await safetyFree(id);
      // Uber parity: the polled in-app pending card is the authoritative channel; push only nudges, so it never gates a proposal.
      await db.run("UPDATE destination_changes SET state = 'pending', expires_at = ? WHERE id = ? AND state = 'quote'", Date.now() + 10 * 60_000, p.id);
      wakeOrderLive?.(id);
      await queuePush([r.driver_id], 'destination_request', id);
      return getOrder(id, user);
    });
  });

  route('POST', '/api/orders/:id/destination/decision', async ({ user, params, body }) => {
    need(user, 'driver'); needActive(user); await available();
    if (typeof body.id !== 'string' || !uuid.test(body.id) || !['accept', 'decline'].includes(body.decision)) fail(400, 'invalid_input');
    const id = Number(params[0]);
    return inTx(async () => {
      const p = await db.one('SELECT * FROM destination_changes WHERE id = ? AND order_id = ? AND driver_id = ?', body.id, id, user.id) ?? fail(404, 'not_found');
      const desired = body.decision === 'accept' ? 'accepted' : 'declined';
      if (p.state === desired) return getOrder(id, user);
      if (p.state !== 'pending' || p.expires_at <= Date.now()) fail(409, 'destination_expired');
      const r = await db.one(`SELECT * FROM orders WHERE id = ?${db.backend === 'postgres' ? ' FOR UPDATE' : ''}`, id) ?? fail(404, 'not_found');
      if (!destinationEligible(r) || r.driver_id !== user.id || p.original !== destinationOriginal(r)) fail(409, 'order_changed');
      // The captain is not told why: whether the customer has a payment open is the customer's business.
      if (desired === 'accepted' && await destinationPaymentActive(db, id)) fail(409, 'destination_unavailable');
      if (desired === 'accepted') checkStoredStop(p, r);
      await safetyFree(id);
      const now = Date.now();
      let fareChange;
      // ADM-12: a ceiling lowered while the request waited refuses the new fare; a decline is always allowed.
      // The order row is locked above, so a goods COD added since the quote is counted too.
      if (desired === 'accepted' && overCashCeiling(await settings(), p.price + await codGoodsMinor(db, id) / 100)) fail(409, 'over_cash_ceiling');
      if (desired === 'accepted') {
        await db.run(`UPDATE orders SET dropoff_city = ?, dropoff_lat = ?, dropoff_lng = ?, dropoff_note = ?, price = ?, discount = ?,
          commission = ?, recommended_price = ?, route_km = ?, updated_at = ? WHERE id = ?`,
        p.dropoff_city, p.dropoff_lat, p.dropoff_lng, p.dropoff_note, p.price, p.discount, p.commission,
        r.recommended_price != null ? p.price : null, p.route_km, now, id); // preserve offer-enabled vs fixed-price orders
        const updated = await db.one('SELECT * FROM orders WHERE id=?', id);
        // r is the row before the update. A malformed legacy fare (discount above price) gets no typed fare record,
        // but the accept still applies; a decline never reads fare amounts at all.
        try { fareChange = acceptedFareChange(p.id, now, storedFareAmounts(r), storedFareAmounts(updated!)); } catch { fareChange = undefined; }
        if (fareChange && await durableProtocolAvailable(db)) await db.one("SELECT append_domain_event(?, 'fare.changed', ?::jsonb) AS id", id, JSON.stringify(fareChange));
      }
      await db.run('UPDATE destination_changes SET state = ?, decided_at = ? WHERE id = ? AND state = ?', desired, now, p.id, 'pending');
      await db.run('INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)',
        user.id, id, desired === 'accepted' ? 'DESTINATION_ACCEPTED' : 'DESTINATION_DECLINED',
        JSON.stringify({ proposalId: p.id, oldPrice: r.price, newPrice: p.price, oldDiscount: r.discount ?? 0, newDiscount: p.discount ?? 0, driverId: user.id, assignedAt: r.assigned_at, ...(fareChange ? { fareChange } : {}) }), now);
      await queuePush([r.customer_id], desired === 'accepted' ? 'destination_accepted' : 'destination_declined', id);
      wakeOrderLive?.(id);
      return getOrder(id, user);
    });
  });

  route('POST', '/api/orders/:id/destination/withdraw', async ({ user, params, body }) => {
    need(user, 'customer'); needActive(user); await available();
    if (typeof body.id !== 'string' || !uuid.test(body.id)) fail(400, 'invalid_input');
    const id = Number(params[0]);
    return inTx(async () => {
      const p = await db.one('SELECT * FROM destination_changes WHERE id = ? AND order_id = ? AND customer_id = ?', body.id, id, user.id) ?? fail(404, 'not_found');
      if (p.state === 'withdrawn') return getOrder(id, user);
      if (p.state !== 'pending' || p.expires_at <= Date.now()) fail(409, 'destination_expired');
      const r = await db.one('SELECT * FROM orders WHERE id = ? AND customer_id = ?', id, user.id) ?? fail(404, 'not_found');
      if (!destinationEligible(r) || p.original !== destinationOriginal(r)) fail(409, 'order_changed');
      await db.run("UPDATE destination_changes SET state = 'withdrawn', decided_at = ? WHERE id = ?", Date.now(), p.id);
      wakeOrderLive?.(id);
      return getOrder(id, user);
    });
  });
}
