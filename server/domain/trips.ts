// Shared seats on published intercity trips (docs/requirements/W6-SHARED-SEATS.md; rule numbers below are that file's).
// A booking is an ordinary shared ride in `orders` plus one trip_bookings row. Until the captain confirms, the order is
// `requested` with no driver, so nothing that looks for `searching` work can take the seat. Free seats are always added up
// from live rows, never stored.
import { randomInt } from 'node:crypto';
import type { Persistence, Row } from '../db/persistence.ts';
import { activeStatuses, commissionOn, freeSeats, isServiceCity, offerRange, optionsFor, quote, seatsFor, sharedRideAllowed,
  type CityId, type DriverStats, type Load, type Point, type Service, type Settings, type User, type Vehicle } from '../../src/model.ts';
import { readBookingReceipt } from './booking-receipts.ts';
import { needStaff, staffActor } from './ops.ts';
import { pairBlocksTableReady } from './pair-blocks.ts';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** From here the captain can confirm, and the car's other riders and the trip share one seat count. */
export const TRIP_NEAR_MS = 60 * MINUTE;
/** A trip nobody confirmed by now goes: its riders return to the normal search. */
export const TRIP_CONFIRM_BY_MS = 20 * MINUTE;
export const SEAT_HOLD_MS = 3 * MINUTE;
const PUBLISH_AHEAD_MS = 30 * MINUTE, WINDOW_MAX_MS = 30 * MINUTE, DELAY_MAX_MS = HOUR, RIDER_GAP_MS = 2 * HOUR, TRIP_REST_MS = 30 * MINUTE;
const LIVE_TRIPS_MAX = 6, LIST_MAX = 50, PRICE_STEP_AGOROT = 100;
const withdrawReasons = new Set(['car_breakdown', 'emergency', 'traffic', 'other']);
const activeSql = activeStatuses.map(s => `'${s}'`).join(',');
const LIVE = "('published','confirmed')";

type Fail = (status: number, message: string) => never;
type Ctx = { user: User; params: string[]; body: Row; query: URLSearchParams };
type Register = (method: string, path: string, handler: (ctx: Ctx) => Promise<unknown>) => unknown;
export type TripDeps = {
  db: Persistence; enabled: boolean; fail: Fail; uuid: RegExp;
  jobEnd: (order: Row, now: number) => number;
  need: (user: User, role: 'customer' | 'driver' | 'admin') => void; needActive: (user: User) => void;
  limit: (key: string, max: number, windowMs: number) => Promise<unknown>; identityKey: (kind: string, id: number) => string;
  text: (value: unknown, max: number, required?: boolean) => string; normalizePhone: (input: string) => string | null;
  payloadHash: (value: Row) => string; bookedPoint: (value: unknown, city: CityId) => Point | null; apartPins: (a: unknown, b: unknown) => void;
  riderConsent: (user: User, service: unknown, contact: string | null, pickupContact: string | null, consent: unknown) => void;
  roadMinutes: (a: Point, b: Point) => Promise<number>;
  getOrder: (id: number, user: User) => Promise<unknown>; settings: () => Promise<Settings>; driverStats: (id: number) => Promise<DriverStats>;
  driverRate: (id: number) => Promise<number>; guardCashCeiling: (price: number) => Promise<void>;
  guardCashCap: (driverId: number, price: number, rate: number) => Promise<void>;
  guardScheduledCap: (customerId: number) => Promise<void>; lockRider: (customerId: number) => Promise<void>;
  intakePaused: () => Promise<boolean>; approvalRequired: boolean;
  documentRefusal: (driverId: number, at?: number) => Promise<string | null>; measured: (driverId: number) => Promise<boolean>;
  captainOnline: (driverId: number) => Promise<boolean>; safetyFree: (orderId: number) => Promise<void>;
  ensureAssignment: (orderId: number, driverId: number) => Promise<void>; clearAssignment: (orderId: number) => Promise<void>;
  restoredFare: (orderId: number, service: Service, recommended: number, current: number) => Promise<number>;
  reoffer: (orderId: number, customerId: number, exceptDriver: number) => Promise<void>;
  queuePush: (users: (number | null)[], kind: 'assigned' | 'released' | 'offer_accepted', order: number, path?: string) => Promise<void>;
  wakeOrderLive: (orderId: number) => void;
};

/** Trips and their bookings are in agorot, as `*_agorot` says. An order's price and commission stay in shekels. Only this turns one into the other. */
const shekels = (seats: number, seatPriceAgorot: number) => seats * seatPriceAgorot / 100;

class BookingsMoved extends Error {}
/** One new booking costs one more try. A trip has at most seven seats, so this is never the limit in practice. */
const LOCK_TRIES = 10;

export function registerTrips(route: Register, deps: TripDeps) {
  const { db, fail, need, needActive } = deps;
  const pg = db.backend === 'postgres';
  /** A trip's command that finds a booking made while it waited (lockTrip) lets every lock go and starts again. */
  const tx = async <T>(work: () => Promise<T>): Promise<T> => {
    for (let left = LOCK_TRIES; left > 0; left--) {
      await db.exec('BEGIN IMMEDIATE');
      try { const result = await work(); await db.exec('COMMIT'); return result; }
      catch (error) { await db.exec('ROLLBACK'); if (!(error instanceof BookingsMoved)) throw error; }
    }
    return fail(503, 'service_unavailable'); // the app sends the same command again
  };
  const integer = (value: unknown, code = 'invalid_input') => Number.isSafeInteger(value) ? value as number : fail(400, code);
  const partySize = (value: unknown) => optionsFor('ride').includes(String(value)) && Number.isInteger(value) ? value as number : fail(400, 'invalid_option');
  const rowId = (value: string) => { const id = Number(value); return Number.isSafeInteger(id) && id > 0 ? id : fail(404, 'not_found'); };
  const closesAt = (trip: Row) => Number(trip.depart_from) - (trip.state === 'confirmed' ? 0 : TRIP_CONFIRM_BY_MS);
  const isLive = (trip: Row) => trip.state === 'published' || trip.state === 'confirmed';

  // ---- One seat count (section 5) ----
  // An order counts while it waits for this trip's captain or is active with them. A cancelled, released or finished one never does.
  const counted = `(o.status = 'requested' OR (o.driver_id = t.captain_id AND o.status IN (${activeSql})))`;
  const seatsSql = 'CAST(o.option AS INTEGER)';
  async function taken(tripId: number, now: number, exceptRider = 0): Promise<number> {
    const row = (await db.one(`SELECT
      COALESCE((SELECT SUM(${seatsSql}) FROM trip_bookings b JOIN orders o ON o.id = b.order_id JOIN trips t ON t.id = b.trip_id WHERE b.trip_id = ? AND ${counted}), 0) AS booked,
      COALESCE((SELECT SUM(h.seats) FROM seat_holds h WHERE h.trip_id = ? AND h.expires_at > ? AND h.rider_id <> ?), 0) AS held`,
    tripId, tripId, now, exceptRider))!;
    return Number(row.booked) + Number(row.held);
  }
  /** What the captain carries besides this trip and would still carry an hour before it leaves. */
  const otherLoad = async (captainId: number, trip: Row, now: number): Promise<Load[]> => (await db.all(`SELECT * FROM orders
    WHERE driver_id = ? AND status IN (${activeSql}) AND id NOT IN (SELECT order_id FROM trip_bookings WHERE trip_id = ?)`, captainId, trip.id))
    .filter(r => deps.jobEnd(r, now) > Number(trip.depart_from) - TRIP_NEAR_MS)
    .map(r => ({ service: r.service as Service, shared: !!Number(r.shared ?? 0), option: r.option == null ? null : String(r.option) }));
  const vehicleOf = async (captainId: number) => ((await db.one('SELECT vehicle FROM users WHERE id = ?', captainId))?.vehicle ?? null) as Vehicle | null;
  async function free(trip: Row, now: number, exceptRider = 0): Promise<number> {
    const captain = Number(trip.captain_id), car = freeSeats(await otherLoad(captain, trip, now), await vehicleOf(captain));
    return Math.max(0, Math.min(Number(trip.seats), car) - await taken(Number(trip.id), now, exceptRider));
  }
  /** Seats that near trips hold and that are not active orders yet, as shared riders for canTake: today's shared rides see one count.
   *  A trip is near in the hour before it leaves (`from`), and also for a job that would still run then (`until`, that job's end). */
  async function nearLoads(captainIds: number[], now = Date.now(), until = now): Promise<Map<number, (Load & { from: number })[]>> {
    const loads = new Map<number, (Load & { from: number })[]>();
    if (!deps.enabled || !captainIds.length) return loads;
    const list = captainIds.map(() => '?').join(','), near = Math.max(now, until - 1) + TRIP_NEAR_MS;
    for (const r of await db.all(`SELECT t.captain_id, t.depart_from, ${seatsSql} AS seats FROM trips t JOIN trip_bookings b ON b.trip_id = t.id JOIN orders o ON o.id = b.order_id
        WHERE t.captain_id IN (${list}) AND t.state IN ${LIVE} AND t.depart_from <= ? AND o.status = 'requested'
      UNION ALL SELECT t.captain_id, t.depart_from, h.seats FROM trips t JOIN seat_holds h ON h.trip_id = t.id
        WHERE t.captain_id IN (${list}) AND t.state IN ${LIVE} AND t.depart_from <= ? AND h.expires_at > ?`, ...captainIds, near, ...captainIds, near, now)) {
      const id = Number(r.captain_id);
      loads.set(id, [...(loads.get(id) ?? []), { service: 'ride', shared: true, option: String(Number(r.seats)), from: Number(r.depart_from) - TRIP_NEAR_MS }]);
    }
    return loads;
  }
  /** Rule 14: what the captain will owe for the seats of the live trips that have no order of theirs yet, at today's rate. A seat with
   *  an order is in the cash cap already, with the rate that order was accepted at. A trip that has left can sell no more. */
  async function reserveCents(captainId: number, now = Date.now()): Promise<number> {
    if (!deps.enabled) return 0;
    const trips = await db.all(`SELECT t.*, COALESCE((SELECT SUM(${seatsSql}) FROM trip_bookings b JOIN orders o ON o.id = b.order_id
      WHERE b.trip_id = t.id AND o.driver_id = t.captain_id AND o.status <> 'cancelled'), 0) AS mine FROM trips t WHERE t.captain_id = ? AND t.state IN ${LIVE}`, captainId);
    if (!trips.length) return 0;
    const rate = await deps.driverRate(captainId);
    return trips.reduce((cents, t) => now >= Number(t.depart_from) ? cents
      : cents + Math.round(commissionOn(shekels(Math.max(0, Number(t.seats) - Number(t.mine)), Number(t.seat_price_agorot)), rate) * 100), 0);
  }

  // ---- Locks: the trip's orders by id, then the captain, then the trip. A booking takes the rider's fence first. The same
  // order as a driver accept (order, rider fence, captain), so neither can hold what the other waits for. A booking can still
  // commit between the first and the second lock. Its order is then not locked, and locking it now would be the wrong way round,
  // so the command starts again. With the captain and the trip locked no further booking can come. ----
  async function lockTrip(id: number, withOrders = true): Promise<Row> {
    const peek = await db.one('SELECT captain_id FROM trips WHERE id = ?', id) ?? fail(404, 'not_found');
    if (!pg) return (await db.one('SELECT * FROM trips WHERE id = ?', id))!; // SQLite's writer lock already holds everything
    const locked = new Set(withOrders ? (await db.all('SELECT id FROM orders WHERE id IN (SELECT order_id FROM trip_bookings WHERE trip_id = ?) ORDER BY id FOR UPDATE', id)).map(r => Number(r.id)) : []);
    await db.one('SELECT id FROM users WHERE id = ? FOR UPDATE', peek.captain_id);
    const trip = (await db.one('SELECT * FROM trips WHERE id = ? FOR UPDATE', id))!;
    if (withOrders && (await db.all('SELECT order_id FROM trip_bookings WHERE trip_id = ?', id)).some(r => !locked.has(Number(r.order_id)))) throw new BookingsMoved();
    return trip;
  }
  const ownTrip = async (user: User, id: number) => { const trip = await lockTrip(id); return Number(trip.captain_id) === user.id ? trip : fail(404, 'not_found'); };
  const openBookings = (tripId: number) => db.all(`SELECT o.*, b.seats_booked, b.seat_price_agorot FROM trip_bookings b JOIN orders o ON o.id = b.order_id JOIN trips t ON t.id = b.trip_id
    WHERE b.trip_id = ? AND ${counted} ORDER BY o.id`, tripId);

  /** Rule 34: the refusals about the person, now and on the departure day. */
  async function captainRefusal(captainId: number, seats: number, at: number): Promise<string | null> {
    const captain = await db.one('SELECT role, status, vehicle, approved_at FROM users WHERE id = ?', captainId);
    if (!captain || captain.role !== 'driver') return 'forbidden';
    if (captain.status !== 'active') return captain.status === 'pending' ? 'pending_approval' : 'blocked';
    if (deps.approvalRequired && !captain.approved_at) return 'pending_approval';
    if (seatsFor(captain.vehicle as Vehicle | null) < seats) return 'wrong_vehicle';
    const papers = await deps.documentRefusal(captainId) ?? await deps.documentRefusal(captainId, at);
    if (papers) return papers;
    return await deps.measured(captainId) ? 'measured_vehicle' : null; // a measured vehicle needs a certificate per order (section 14)
  }

  async function view(trip: Row, viewer: User) {
    const now = Date.now(), captainId = Number(trip.captain_id), own = viewer.id === captainId || viewer.role === 'admin';
    const captain = await db.one('SELECT name, vehicle FROM users WHERE id = ?', captainId), stats = await deps.driverStats(captainId);
    return { id: Number(trip.id), fromCity: trip.from_city, toCity: trip.to_city,
      meet: { point: { latitude: Number(trip.meet_lat), longitude: Number(trip.meet_lng) }, note: trip.meet_note },
      drop: { point: { latitude: Number(trip.drop_lat), longitude: Number(trip.drop_lng) }, note: trip.drop_note },
      departFrom: Number(trip.depart_from), departTo: Number(trip.depart_to), minutes: Number(trip.minutes),
      seats: Number(trip.seats), free: isLive(trip) ? await free(trip, now, own ? 0 : viewer.id) : 0,
      seatPriceAgorot: Number(trip.seat_price_agorot), state: trip.state, bookable: isLive(trip) && now < closesAt(trip),
      captain: { firstName: String(captain?.name ?? '').trim().split(/\s+/)[0] ?? '', vehicle: captain?.vehicle ?? null, rating: stats.rating, trips: stats.trips },
      ...(own && { bookings: (await openBookings(Number(trip.id))).map(o => ({ orderId: Number(o.id), seats: Number(o.option), status: o.status })) }) };
  }

  /** Rule 7: the rider and the captain, or the rider and anybody else on the trip, asked not to be matched. */
  async function blockedWith(riderId: number, trip: Row): Promise<boolean> {
    if (!await pairBlocksTableReady(db)) return false;
    return !!await db.one(`SELECT 1 FROM user_pair_blocks pb WHERE (pb.blocker_id = ? AND (pb.blocked_id = ? OR pb.blocked_id IN (
        SELECT o.customer_id FROM trip_bookings b JOIN orders o ON o.id = b.order_id JOIN trips t ON t.id = b.trip_id WHERE b.trip_id = ? AND ${counted})))
      OR (pb.blocked_id = ? AND (pb.blocker_id = ? OR pb.blocker_id IN (
        SELECT o.customer_id FROM trip_bookings b JOIN orders o ON o.id = b.order_id JOIN trips t ON t.id = b.trip_id WHERE b.trip_id = ? AND ${counted})))`,
    riderId, trip.captain_id, trip.id, riderId, trip.captain_id, trip.id);
  }
  /** What a rider meets before any seat is counted. A block looks like a closed trip, so it never says who asked. */
  async function guardRider(user: User, trip: Row, now: number) {
    if (Number(trip.captain_id) === user.id) fail(409, 'own_trip');
    if (!isLive(trip) || now >= closesAt(trip) || await blockedWith(user.id, trip)) fail(409, 'trip_closed');
    if (await captainRefusal(Number(trip.captain_id), 1, now)) fail(409, 'trip_closed');
  }

  /** The captain's own act makes a waiting seat an ordinary assigned ride, with the commission an accept would bind. */
  async function assign(order: Row, trip: Row, rate: number, now: number) {
    const id = Number(order.id), captain = Number(trip.captain_id);
    if (!(await db.run(`UPDATE orders SET driver_id = ?, commission = ?, commission_rate = ?, accepted_offer_revision = NULL, status = 'assigned', assigned_at = ?, updated_at = ?,
      job_alerted_at = COALESCE(job_alerted_at, ?) WHERE id = ? AND status = 'requested'`, captain, commissionOn(Number(order.price), rate), rate, now, now, now, id)).changes) fail(409, 'order_changed');
    await deps.ensureAssignment(id, captain);
    await deps.queuePush([Number(order.customer_id)], 'assigned', id);
  }
  const boarded = async (tripId: number) => !!await db.one(`SELECT 1 FROM trip_bookings b JOIN orders o ON o.id = b.order_id JOIN trips t ON t.id = b.trip_id
    WHERE b.trip_id = ? AND o.driver_id = t.captain_id AND o.status IN ('in_transit','on_hold','completed')`, tripId);

  /** Rules 17 to 20: every rider keeps a live request at the same time and at most the same price. Nothing is cancelled. */
  async function withdraw(trip: Row, reason: string, actorId: number | null, now: number) {
    const captain = Number(trip.captain_id), riders = await openBookings(Number(trip.id));
    // The trip closes first: a captain alerted below must not find these seats still counted.
    await db.run("UPDATE trips SET state = ?, state_reason = ?, updated_at = ? WHERE id = ?", riders.length || reason !== 'not_confirmed' ? 'withdrawn' : 'ended', reason, now, trip.id);
    await db.run('DELETE FROM seat_holds WHERE trip_id = ?', trip.id);
    for (const order of riders) {
      const id = Number(order.id), customer = Number(order.customer_id);
      if (await db.one("SELECT 1 FROM safety_incidents WHERE order_id = ? AND status = 'open'", id)) continue; // support decides that one
      const price = Math.min(Number(order.price), await deps.restoredFare(id, 'ride', Number(order.recommended_price ?? order.price), Number(order.price)));
      const due = Number(order.scheduled_for) <= now + PUBLISH_AHEAD_MS; // sooner than a scheduled ride's release: captains hear it now
      await db.run(`UPDATE orders SET driver_id = NULL, commission = NULL, price = ?, status = 'searching', job_alerted_at = ?, updated_at = ? WHERE id = ?`, price, due ? now : null, now, id);
      await db.run('INSERT OR IGNORE INTO order_releases (order_id, driver_id, released_at) VALUES (?, ?, ?)', id, captain, now);
      await db.run('DELETE FROM proof_attempts WHERE order_id = ?', id);
      await deps.clearAssignment(id);
      await db.run("INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, ?, 'TRIP_WITHDRAWN', ?, ?)", actorId ?? captain, id,
        JSON.stringify({ tripId: Number(trip.id), reason, leadMinutes: Math.round((Number(trip.depart_from) - now) / MINUTE), byServer: actorId === null }), now);
      await deps.queuePush([customer], 'released', id);
      await deps.reoffer(id, customer, captain);
    }
    return riders.length;
  }

  // ---- Timers (section 9). Runs with the feature off too: that is how a switched-off trip gives its riders back. ----
  // `own` runs each step in a transaction of its own, so no trip's locks are kept while the next trip's are taken.
  async function sweep(now: number, own: <T>(work: () => Promise<T>) => Promise<T>): Promise<number> {
    let changed = 0;
    const due = await own(() => db.all(`SELECT id FROM trips WHERE state IN ${LIVE} ${deps.enabled ? 'AND depart_from <= ?' : ''} ORDER BY depart_from, id LIMIT 50`, ...(deps.enabled ? [now + TRIP_NEAR_MS] : [])));
    // A captain who may no longer drive: their later trips go too, so nobody waits for one.
    const gone = deps.enabled ? await own(() => db.all(`SELECT t.id FROM trips t JOIN users u ON u.id = t.captain_id WHERE t.state IN ${LIVE} AND (u.role <> 'driver' OR u.status <> 'active') LIMIT 50`)) : [];
    for (const id of new Set([...due, ...gone].map(r => Number(r.id)))) changed += await own(() => tx(async () => {
      const trip = await lockTrip(id), depart = Number(trip.depart_from);
      if (!isLive(trip)) return 0;
      const captain = await db.one('SELECT role, status FROM users WHERE id = ?', trip.captain_id), onRoad = await boarded(id);
      if (!onRoad && (!deps.enabled || captain?.role !== 'driver' || captain.status !== 'active')) { await withdraw(trip, deps.enabled ? 'captain_off' : 'switched_off', null, now); return 1; }
      if (trip.state === 'published' && now >= depart - TRIP_CONFIRM_BY_MS) { await withdraw(trip, 'not_confirmed', null, now); return 1; }
      if (trip.state === 'published' && trip.reminded_at == null && now >= depart - TRIP_NEAR_MS && (await openBookings(id)).length) {
        await db.run('UPDATE trips SET reminded_at = ? WHERE id = ?', now, id);
        await deps.queuePush([Number(trip.captain_id)], 'offer_accepted', 0, '/driver');
        return 1;
      }
      if (trip.state === 'confirmed' && now >= depart && !(await openBookings(id)).length) { await db.run("UPDATE trips SET state = 'ended', updated_at = ? WHERE id = ?", now, id); return 1; }
      return 0;
    }));
    await own(() => db.run('DELETE FROM seat_holds WHERE expires_at <= ?', now));
    return changed;
  }

  /** What an order page adds for its two parties. `current` is false once the ride left this trip: then the order's own price counts. */
  async function orderTrip(orderId: number) {
    const r = await db.one(`SELECT t.*, b.seats_booked, CASE WHEN t.state IN ${LIVE} AND ${counted} THEN 1 ELSE 0 END AS current FROM trip_bookings b JOIN trips t ON t.id = b.trip_id
      JOIN orders o ON o.id = b.order_id WHERE b.order_id = ?`, orderId);
    return r ? { id: Number(r.id), current: !!Number(r.current), departFrom: Number(r.depart_from), departTo: Number(r.depart_to), state: r.state as string, seatsBooked: Number(r.seats_booked), seatPriceAgorot: Number(r.seat_price_agorot) } : null;
  }
  const hasRiders = async (userId: number) => !!await db.one(`SELECT 1 FROM trips t JOIN trip_bookings b ON b.trip_id = t.id JOIN orders o ON o.id = b.order_id WHERE t.captain_id = ? AND t.state IN ${LIVE} AND ${counted}`, userId);
  const api = { nearLoads, reserveCents, sweep, orderTrip, hasRiders };
  // Switched off, none of the addresses below exists: they answer like any unknown one.
  if (!deps.enabled) return api;

  // ---- Publishing ----
  route('POST', '/api/trips', async ({ user, body }) => {
    need(user, 'driver'); needActive(user);
    const { requestId, ...input } = body;
    if (typeof requestId !== 'string' || !deps.uuid.test(requestId)) fail(400, 'invalid_request_id');
    const hash = deps.payloadHash(input);
    const saved = async () => {
      const row = await db.one('SELECT * FROM trips WHERE captain_id = ? AND request_id = ?', user.id, requestId);
      if (row && row.payload_hash !== hash) fail(409, 'idempotency_conflict');
      return row;
    };
    const before = await saved();
    if (before) return view(before, user);
    if (await deps.intakePaused()) fail(503, 'intake_paused');
    await deps.limit(deps.identityKey('trip-publish', user.id), 20, DAY);
    const from = input.fromCity, to = input.toCity;
    if (!isServiceCity(from) || !isServiceCity(to)) return fail(400, 'invalid_city');
    if (!sharedRideAllowed(from, to)) fail(409, 'pooling_unavailable');
    const meet = deps.bookedPoint(input.meetPoint, from) ?? fail(400, 'invalid_point'), drop = deps.bookedPoint(input.dropPoint, to) ?? fail(400, 'invalid_point');
    deps.apartPins(input.meetPoint, input.dropPoint);
    const meetNote = deps.text(input.meetNote, 200), dropNote = deps.text(input.dropNote, 200);
    const seats = partySize(input.seats), departFrom = integer(input.departFrom, 'invalid_schedule'), departTo = integer(input.departTo ?? input.departFrom, 'invalid_schedule');
    const price = integer(input.seatPriceAgorot, 'invalid_offer');
    const minutes = Math.min(600, Math.max(1, Math.ceil(await deps.roadMinutes(meet, drop)))); // the road answer comes before the write lock
    const recommended = quote(await deps.settings(), { service: 'ride', pickupCity: from, dropoffCity: to, option: '1', shared: true });
    const [low, high] = offerRange(recommended);
    if (price % PRICE_STEP_AGOROT || price < low * 100 || price > high * 100) fail(400, 'invalid_offer');
    return tx(async () => {
      if (pg) await db.one('SELECT id FROM users WHERE id = ? FOR UPDATE', user.id);
      const raced = await saved();
      if (raced) return view(raced, user);
      const now = Date.now();
      if (departFrom < now + PUBLISH_AHEAD_MS || departFrom > now + 7 * DAY || departTo < departFrom || departTo > departFrom + WINDOW_MAX_MS) fail(400, 'invalid_schedule');
      const refused = await captainRefusal(user.id, seats, departTo + minutes * MINUTE);
      if (refused) fail(409, refused);
      const own = await db.all(`SELECT depart_from, depart_to, minutes FROM trips WHERE captain_id = ? AND state IN ${LIVE}`, user.id);
      if (own.length >= LIVE_TRIPS_MAX) fail(409, 'too_many_trips');
      const ends = (t: Row) => Number(t.depart_to) + Number(t.minutes) * MINUTE + TRIP_REST_MS;
      if (own.some(t => departFrom - TRIP_NEAR_MS < ends(t) && Number(t.depart_from) - TRIP_NEAR_MS < departTo + minutes * MINUTE + TRIP_REST_MS)) fail(409, 'trip_overlap');
      const full = shekels(seats, price);
      await deps.guardCashCeiling(full);
      await deps.guardCashCap(user.id, full, await deps.driverRate(user.id)); // counts the live trips' reserve too
      const id = Number((await db.run(`INSERT INTO trips (captain_id, request_id, payload_hash, from_city, to_city, meet_lat, meet_lng, meet_note, drop_lat, drop_lng, drop_note,
        depart_from, depart_to, first_depart_from, minutes, seats, seat_price_agorot, state, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', ?, ?)`, user.id, requestId, hash, from, to, meet.latitude, meet.longitude, meetNote,
      drop.latitude, drop.longitude, dropNote, departFrom, departTo, departFrom, minutes, seats, price, now, now)).lastInsertRowid);
      return view((await db.one('SELECT * FROM trips WHERE id = ?', id))!, user);
    });
  });

  // ---- Finding ----
  route('GET', '/api/trips', async ({ user, query }) => {
    const from = query.get('from'), to = query.get('to'), seats = Number(query.get('seats') ?? 1), now = Date.now();
    const after = Math.max(now, Number(query.get('after') ?? now)), before = Number(query.get('before') ?? after + DAY);
    if (!isServiceCity(from) || !isServiceCity(to)) return fail(400, 'invalid_city');
    if (!optionsFor('ride').includes(String(seats)) || !Number.isSafeInteger(after) || !Number.isSafeInteger(before) || before - after > 2 * DAY) fail(400, 'invalid_input');
    const found = [];
    for (const trip of await db.all(`SELECT * FROM trips WHERE from_city = ? AND to_city = ? AND state IN ${LIVE} AND captain_id <> ?
      AND depart_from >= ? AND depart_from <= ? ORDER BY depart_from, id LIMIT 200`, from, to, user.id, after, before)) {
      if (now >= closesAt(trip) || await blockedWith(user.id, trip) || await free(trip, now, user.id) < seats) continue;
      found.push(await view(trip, user));
      if (found.length === LIST_MAX) break;
    }
    return found;
  });
  route('GET', '/api/trips/mine', async ({ user }) => {
    need(user, 'driver');
    return Promise.all((await db.all(`SELECT * FROM trips WHERE captain_id = ? AND state IN ${LIVE} ORDER BY depart_from, id`, user.id)).map(trip => view(trip, user)));
  });
  route('GET', '/api/trips/:id', async ({ user, params }) => {
    const trip = await db.one('SELECT * FROM trips WHERE id = ?', rowId(params[0])) ?? fail(404, 'not_found');
    const party = Number(trip.captain_id) === user.id || user.role === 'admin'
      || await db.one('SELECT 1 FROM trip_bookings b JOIN orders o ON o.id = b.order_id WHERE b.trip_id = ? AND o.customer_id = ?', trip.id, user.id);
    if (!party && (!isLive(trip) || await blockedWith(user.id, trip))) fail(404, 'not_found');
    return view(trip, user);
  });

  // ---- Holding and booking ----
  route('POST', '/api/trips/:id/hold', async ({ user, params, body }) => {
    need(user, 'customer'); needActive(user);
    const id = rowId(params[0]), seats = partySize(body.seats);
    const live = async (now: number) => { const h = await db.one('SELECT * FROM seat_holds WHERE rider_id = ?', user.id);
      return h && Number(h.trip_id) === id && Number(h.seats) === seats && Number(h.expires_at) > now ? { tripId: id, seats, expiresAt: Number(h.expires_at) } : null; };
    const same = await live(Date.now());
    if (same) return same; // asking again never makes a hold longer
    await deps.limit(deps.identityKey('seat-hold', user.id), 10, 10 * MINUTE);
    return tx(async () => {
      await deps.lockRider(user.id);
      const trip = await lockTrip(id, false), now = Date.now(), raced = await live(now);
      if (raced) return raced;
      await guardRider(user, trip, now);
      if (await free(trip, now, user.id) < seats) fail(409, 'seats_unavailable');
      const expiresAt = Math.min(now + SEAT_HOLD_MS, closesAt(trip));
      await db.run(`INSERT INTO seat_holds (rider_id, trip_id, seats, expires_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(rider_id) DO UPDATE SET trip_id = excluded.trip_id, seats = excluded.seats, expires_at = excluded.expires_at`, user.id, id, seats, expiresAt);
      return { tripId: id, seats, expiresAt };
    });
  });
  route('POST', '/api/trips/:id/book', async ({ user, params, body }) => {
    need(user, 'customer'); needActive(user);
    const tripId = rowId(params[0]), { requestId, ...input } = body;
    if (typeof requestId !== 'string' || !deps.uuid.test(requestId)) fail(400, 'invalid_request_id');
    const seats = partySize(input.seats), hash = deps.payloadHash({ ...input, tripId });
    const contact = deps.normalizePhone(String(input.contact ?? '')) ?? fail(400, 'invalid_phone');
    const pickupContact = input.pickupContact == null ? null : deps.normalizePhone(String(input.pickupContact)) ?? fail(400, 'invalid_phone');
    deps.riderConsent(user, 'ride', contact, pickupContact, input.riderConsent);
    const settings = await deps.settings();
    // A full trip answers without waiting for its lock, or everybody after the last seat would queue behind each other. The count under
    // the lock still decides. A saved request goes past this: its answer is the order it made.
    if (!await readBookingReceipt((sql, ...values) => db.one(sql, ...values), user.id, requestId)) {
      const trip = await db.one('SELECT * FROM trips WHERE id = ?', tripId) ?? fail(404, 'not_found'), now = Date.now();
      await guardRider(user, trip, now);
      if (await free(trip, now, user.id) < seats) fail(409, 'seats_unavailable');
    }
    const orderId = await tx(async () => {
      await deps.lockRider(user.id); // the same fence every booking path takes, so one request id has one outcome
      const receipt = await readBookingReceipt((sql, ...values) => db.one(sql, ...values), user.id, requestId);
      if (receipt) return receipt.payload_hash !== hash ? fail(409, 'idempotency_conflict')
        : receipt.order_id == null ? fail(409, String(receipt.rejection)) : Number(receipt.order_id);
      if (await deps.intakePaused()) fail(503, 'intake_paused');
      const trip = await lockTrip(tripId, false), now = Date.now();
      await guardRider(user, trip, now);
      if (input.seatPriceAgorot !== Number(trip.seat_price_agorot) || input.departFrom !== Number(trip.depart_from)) fail(409, 'trip_changed');
      if (await db.one(`SELECT 1 FROM trip_bookings b JOIN orders o ON o.id = b.order_id JOIN trips t ON t.id = b.trip_id
        WHERE o.customer_id = ? AND ${counted} AND t.depart_from > ? AND t.depart_from < ?`, user.id, Number(trip.depart_from) - RIDER_GAP_MS, Number(trip.depart_from) + RIDER_GAP_MS)) fail(409, 'trip_overlap');
      await deps.guardScheduledCap(user.id);
      if (await free(trip, now, user.id) < seats) fail(409, 'seats_unavailable');
      const price = shekels(seats, Number(trip.seat_price_agorot));
      await deps.guardCashCeiling(price);
      const recommended = quote(settings, { service: 'ride', pickupCity: trip.from_city, dropoffCity: trip.to_city, option: String(seats), shared: true });
      const id = Number((await db.run(`INSERT INTO orders (customer_id, service, shared, pickup_city, dropoff_city, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, pickup_note, dropoff_note,
        contact, pickup_contact, detail, option, loading_help, price, status, handover_code, created_at, updated_at, scheduled_for, recommended_price, recipient_name, priority, payment_method)
        VALUES (?, 'ride', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, 0, ?, 'requested', ?, ?, ?, ?, ?, '', 'standard', 'cash')`,
      user.id, trip.from_city, trip.to_city, trip.meet_lat, trip.meet_lng, trip.drop_lat, trip.drop_lng, trip.meet_note, trip.drop_note, contact, pickupContact ?? contact,
      String(seats), price, tripCode(), now, now, Number(trip.depart_from), recommended)).lastInsertRowid);
      await db.run('INSERT INTO trip_bookings (order_id, trip_id, seats_booked, seat_price_agorot, created_at) VALUES (?, ?, ?, ?, ?)', id, tripId, seats, trip.seat_price_agorot, now);
      await db.run('INSERT INTO order_commands (user_id, request_id, payload_hash, order_id) VALUES (?, ?, ?, ?)', user.id, requestId, hash, id);
      await db.run('DELETE FROM seat_holds WHERE rider_id = ?', user.id);
      if (trip.state === 'confirmed') await assign((await db.one('SELECT * FROM orders WHERE id = ?', id))!, trip, await deps.driverRate(Number(trip.captain_id)), now);
      await deps.queuePush([Number(trip.captain_id)], 'offer_accepted', 0, '/driver');
      return id;
    });
    return deps.getOrder(orderId, user);
  });

  // ---- The captain's commands. Each states the wanted result, so a resend finds it done. An edit also names the seats and the
  // time it was made from: one that comes late, after another edit, changes nothing. ----
  const seenTrip = (body: Row) => ({ seats: partySize(body.expectedSeats), departFrom: integer(body.expectedDepartFrom, 'invalid_schedule') });
  const guardSeen = (trip: Row, seen: { seats: number; departFrom: number }) => { if (Number(trip.seats) !== seen.seats || Number(trip.depart_from) !== seen.departFrom) fail(409, 'trip_changed'); };
  route('POST', '/api/trips/:id/seats', async ({ user, params, body }) => {
    need(user, 'driver'); needActive(user);
    const seats = partySize(body.seats), seen = seenTrip(body);
    return tx(async () => {
      const trip = await ownTrip(user, rowId(params[0]));
      if (Number(trip.seats) === seats) return view(trip, user);
      if (!isLive(trip)) fail(409, 'trip_closed');
      guardSeen(trip, seen);
      if (seats < await taken(Number(trip.id), Date.now())) fail(409, 'seats_unavailable');
      if (seats > seatsFor(await vehicleOf(user.id))) fail(409, 'wrong_vehicle');
      if (seats > Number(trip.seats)) { // more seats reserve more commission
        await deps.guardCashCeiling(shekels(seats, Number(trip.seat_price_agorot)));
        await deps.guardCashCap(user.id, shekels(seats - Number(trip.seats), Number(trip.seat_price_agorot)), await deps.driverRate(user.id));
      }
      await db.run('UPDATE trips SET seats = ?, updated_at = ? WHERE id = ?', seats, Date.now(), trip.id);
      return view({ ...trip, seats }, user);
    });
  });
  route('POST', '/api/trips/:id/confirm', async ({ user, params, body }) => {
    need(user, 'driver'); needActive(user);
    // Rule 23: the captain settles how many came before they board. An app that can't ask must not take the trip on, or riders pay for people who stayed home.
    if (body.partyProtocol !== 1) fail(426, 'client_update_required');
    return tx(async () => {
      const trip = await ownTrip(user, rowId(params[0])), now = Date.now();
      if (trip.state === 'confirmed') return view(trip, user);
      if (!isLive(trip) || now >= closesAt(trip)) fail(409, 'trip_closed');
      if (now < Number(trip.depart_from) - TRIP_NEAR_MS) fail(409, 'too_early_to_confirm');
      const bookings = await openBookings(Number(trip.id)), booked = bookings.reduce((n, o) => n + Number(o.option), 0);
      const refused = await captainRefusal(user.id, Math.max(1, booked), Number(trip.depart_to) + Number(trip.minutes) * MINUTE);
      if (refused) fail(409, refused);
      if (!await deps.captainOnline(user.id)) fail(409, 'captain_offline');
      const others = await otherLoad(user.id, trip, now);
      if (freeSeats(others, await vehicleOf(user.id)) < Math.max(1, booked)) fail(409, 'vehicle_busy');
      const rate = await deps.driverRate(user.id);
      if (!others.length) await db.run('DELETE FROM driver_locations WHERE driver_id = ?', user.id); // as an accept: an older job's fix is not this trip's
      for (const order of bookings) await assign(order, trip, rate, now);
      await db.run("UPDATE trips SET state = 'confirmed', updated_at = ? WHERE id = ?", now, trip.id);
      return view({ ...trip, state: 'confirmed' }, user);
    });
  });
  route('POST', '/api/trips/:id/delay', async ({ user, params, body }) => {
    need(user, 'driver'); needActive(user);
    const departFrom = integer(body.departFrom, 'invalid_schedule'), seen = seenTrip(body);
    return tx(async () => {
      const trip = await ownTrip(user, rowId(params[0])), now = Date.now(), was = Number(trip.depart_from);
      if (was === departFrom) return view(trip, user);
      if (!isLive(trip) || await boarded(Number(trip.id))) fail(409, 'trip_closed');
      guardSeen(trip, seen);
      if (departFrom < was || departFrom < now || departFrom > Number(trip.first_depart_from) + DELAY_MAX_MS) fail(400, 'invalid_schedule');
      const departTo = Number(trip.depart_to) + departFrom - was;
      await db.run('UPDATE trips SET depart_from = ?, depart_to = ?, updated_at = ? WHERE id = ?', departFrom, departTo, now, trip.id);
      for (const order of await openBookings(Number(trip.id))) {
        await db.run('UPDATE orders SET scheduled_for = ?, updated_at = ? WHERE id = ?', departFrom, now, order.id);
        deps.wakeOrderLive(Number(order.id));
      }
      return view({ ...trip, depart_from: departFrom, depart_to: departTo }, user);
    });
  });
  route('POST', '/api/trips/:id/withdraw', async ({ user, params, body }) => {
    if (user.role !== 'admin') need(user, 'driver');
    if (!withdrawReasons.has(String(body.reason))) fail(400, 'invalid_input');
    return tx(async () => {
      if (user.role === 'admin') needStaff(await staffActor(db, user, true), fail, 'support', 'dispatcher'); // who may cancel an order; the staff row first
      const trip = user.role === 'admin' ? await lockTrip(rowId(params[0])) : await ownTrip(user, rowId(params[0])), now = Date.now();
      if (trip.state === 'withdrawn') return view(trip, user);
      if (!isLive(trip) || await boarded(Number(trip.id))) fail(409, 'trip_closed');
      await withdraw(trip, String(body.reason), user.id, now);
      return view((await db.one('SELECT * FROM trips WHERE id = ?', trip.id))!, user);
    });
  });

  // Rules 21 to 23: fewer people than booked. The rider before boarding, or the captain at the car. Never zero and never more.
  route('POST', '/api/orders/:id/seats', async ({ user, params, body }) => {
    needActive(user);
    const seats = partySize(body.seats), expected = partySize(body.expectedSeats), orderId = rowId(params[0]);
    await tx(async () => {
      const booking = await db.one('SELECT trip_id, seat_price_agorot FROM trip_bookings WHERE order_id = ?', orderId) ?? fail(404, 'not_found');
      if (pg) await db.one('SELECT id FROM orders WHERE id = ? FOR UPDATE', orderId);
      const trip = await lockTrip(Number(booking.trip_id), false), order = (await db.one('SELECT * FROM orders WHERE id = ?', orderId))!;
      const rider = Number(order.customer_id) === user.id && user.role === 'customer', captain = order.driver_id != null && Number(order.driver_id) === user.id && user.role === 'driver';
      if (!rider && !captain) fail(404, 'not_found');
      const from = Number(order.option), now = Date.now();
      // Given back or with another captain, it is an ordinary ride: its own agreed fare counts and the trip's price is history.
      if (order.driver_id == null ? order.status !== 'requested' : Number(order.driver_id) !== Number(trip.captain_id)) fail(409, 'trip_closed');
      if (from === seats) return; // a resend
      if (from !== expected || !['requested', 'assigned', 'at_pickup'].includes(String(order.status))) fail(409, 'order_changed');
      if (seats > from) fail(409, 'cannot_add_seats');
      if (order.driver_id != null) await deps.safetyFree(orderId);
      const price = shekels(seats, Number(booking.seat_price_agorot)), recommended = order.recommended_price == null ? null : Number(order.recommended_price) / from * seats;
      await db.run('UPDATE orders SET option = ?, price = ?, recommended_price = ?, commission = ?, updated_at = ? WHERE id = ?', String(seats), price, recommended,
        order.driver_id == null ? null : commissionOn(price, Number(order.commission_rate ?? await deps.driverRate(Number(order.driver_id)))), now, orderId);
      await db.run("INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, ?, 'TRIP_PARTY_REDUCED', ?, ?)", user.id, orderId,
        JSON.stringify({ tripId: Number(trip.id), from, to: seats, by: captain ? 'captain' : 'rider' }), now);
      deps.wakeOrderLive(orderId);
    });
    return deps.getOrder(orderId, user);
  });
  return api;
}

/** SQL: a trip seat whose rider has not boarded is not that rider's active ride (rule 10), so a taxi to the meeting point still works. */
export const waitingSeatSql = `EXISTS(SELECT 1 FROM trip_bookings tb WHERE tb.order_id = orders.id AND orders.status IN ('requested','assigned','at_pickup'))`;

const tripCode = () => String(randomInt(1000, 10000));
