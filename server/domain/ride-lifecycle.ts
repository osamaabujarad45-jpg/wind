import { randomInt, timingSafeEqual } from 'node:crypto';
import type { Persistence, Row } from '../db/persistence.ts';
import type { Journey } from '../../src/journey-contracts.ts';
import { latinDigits } from '../../src/model.ts';
import { eligibilityDefaults } from './eligibility.ts';
import { needStaff, staffActor } from './ops.ts';

type Fail = (status: number, message: string) => never;
type Viewer = { id: number; role: string; accountMode?: string | null };
type Actor = Viewer & { status: string };
const isCustomerViewer = (viewer: Viewer, customerId: unknown) =>
  viewer.role !== 'admin'
  && viewer.id === Number(customerId)
  && (viewer.accountMode ? viewer.accountMode === 'personal' : viewer.role === 'customer');
type Context = { user: Actor; body: Row; params: string[]; query?: URLSearchParams };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown>, isPublic?: boolean) => unknown;

/** Arrival must be within walking distance of the pickup pin. Stored fixes carry
 * an effective accuracy of 50m when unreported (see /api/location and presence),
 * so 300m leaves room for pin + fix error without accepting a city-block away. */
export const RIDE_ARRIVAL_RADIUS_METERS = 300;
/** The freshness already used to show a live driver fix in order serialization. */
export const RIDE_ARRIVAL_FIX_MAX_AGE_MS = 120_000;
/** A fix vaguer than this cannot show that the captain is at the pickup (the pickup-pay evidence uses the same limit). */
export const RIDE_ARRIVAL_FIX_MAX_ACCURACY_METERS = 200;
/** Operational grace after a valid arrival, or after the booked time if that is later; no waiting fee is attached (WP11). */
export const RIDE_GRACE_MS = 5 * 60_000;
/** RIDE-06/A11Y-08: the rider can ask once, during the grace, for 2 more minutes. */
export const RIDE_GRACE_EXTENSION_MS = 2 * 60_000;
/** A ride booked ahead is not late before its time: a captain who comes early waits from the booked time. */
const graceEnd = (row: Row, order: Row) => Math.max(Number(row.arrived_at), Number(order.scheduled_for ?? 0))
  + RIDE_GRACE_MS + (row.grace_extended_at == null ? 0 : RIDE_GRACE_EXTENSION_MS);

export const boardingEnabled = (env: NodeJS.ProcessEnv = process.env) =>
  eligibilityDefaults.futureBoardingChallengeActivated || (env.NODE_ENV === 'test' && env.WIND_BOARDING_TEST_ONLY === '1');

export async function rideLifecycleAvailable(db: Persistence): Promise<boolean> {
  // Request-scoped: list endpoints call this once per row, and the answer cannot change mid-request.
  return db.memo('rideLifecycleAvailable', async () => {
    if (db.backend === 'sqlite') return !!await db.one("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ride_lifecycle'");
    const tables = await db.one("SELECT to_regclass('ride_lifecycle') AS lifecycle, to_regclass('ride_boarding_attempts') AS attempts, to_regclass('schema_migrations') AS migrations");
    return !!(tables?.lifecycle && tables.attempts && tables.migrations && await db.one('SELECT version FROM schema_migrations WHERE version=14'));
  });
}

const haversineMeters = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => {
  const rad = (n: number) => n * Math.PI / 180;
  const p = rad(b.latitude - a.latitude), q = rad(b.longitude - a.longitude);
  const v = Math.sin(p / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(q / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(v)));
};
const newBoardingCode = () => String(randomInt(1000, 10000));

export class RideLifecycle {
  private db: Persistence;
  private fail: Fail;
  private wake?: (orderId: number) => void;
  onBoardingLocked?: (orderId: number) => Promise<void>;
  onNoShow?: (orderId: number, customerId: number) => Promise<void>;
  constructor(db: Persistence, fail: Fail, wake?: (orderId: number) => void) { this.db = db; this.fail = fail; this.wake = wake; }
  async metadataAvailable() {
    return this.db.backend === 'postgres' && await this.available() && !!await this.db.one('SELECT version FROM schema_migrations WHERE version=29');
  }
  async graceExtensionAvailable() {
    return await this.available() && (this.db.backend === 'sqlite' || this.db.memo('rideGraceExtension', async () => !!await this.db.one('SELECT version FROM schema_migrations WHERE version=38')));
  }
  /** A new assignment (and so a new arrival) starts a fresh grace with the rider's one extension unused. */
  private async resetGraceExtension(orderId: number) {
    if (await this.graceExtensionAvailable()) await this.db.run('UPDATE ride_lifecycle SET grace_extended_at=NULL WHERE order_id=?', orderId);
  }
  /** PostgreSQL has a request transaction + row locks; plain SQLite needs a writer
   * transaction before the first read. A profile-mode request already owns it. */
  async command<T>(work: () => Promise<T>) {
    if (this.db.backend !== 'sqlite') return work();
    return this.db.inTransaction ? this.db.savepoint(work) : this.db.sqliteModeWrite(work);
  }
  private get lock() { return this.db.backend === 'postgres' ? ' FOR UPDATE' : ''; }
  enabled() { return this.db.backend === 'postgres' && boardingEnabled(); }
  async available() { return rideLifecycleAvailable(this.db); }
  private async requireAvailable() { if (!(await this.available())) this.fail(409, 'ride_lifecycle_unavailable'); }

  private async dispatchAssigned(orderId: number, driverId: number): Promise<boolean> {
    if (!(await this.db.one("SELECT to_regclass('assignment_history') AS t"))?.t) return false;
    return !!(await this.db.one("SELECT 1 FROM assignment_history WHERE order_id=? AND driver_id=? AND action='assigned' LIMIT 1", orderId, driverId));
  }

  /** Create or reset the cohort row for the order's current assignment. */
  async ensureAssignment(orderId: number, driverId: number, source: 'dispatch' | 'legacy') {
    if (!(await this.available())) return;
    const order = await this.db.one('SELECT * FROM orders WHERE id=?', orderId);
    if (!order || order.service !== 'ride' || Number(order.driver_id) !== driverId) return;
    if (this.db.backend === 'sqlite') {
      // Old apps never had to record an arrival. Keep a replay of this assignment's evidence,
      // but never inherit the previous captain's arrival or extension.
      await this.db.run('DELETE FROM ride_lifecycle WHERE order_id=? AND (driver_id<>? OR assignment_epoch<>?)', orderId, driverId, order.assignment_epoch);
      return;
    }
    const required = source === 'dispatch' || this.enabled();
    // A reassigned ride keeps nothing of the previous captain: his arrival would hide the new captain's Arrive button and end the free wait early.
    if (!required) { await this.clearAssignment(orderId); return; }
    const now = Date.now(), epoch = Number(order.assignment_epoch);
    const previous = await this.db.one('SELECT * FROM ride_lifecycle WHERE order_id=?' + this.lock, orderId);
    if (previous && Number(previous.assignment_epoch) === epoch && Number(previous.driver_id) === driverId) return;
    await this.db.run(`INSERT INTO ride_lifecycle(order_id,driver_id,assignment_epoch,boarding_code,boarding_required,created_at,updated_at)
      VALUES(?,?,?,?,1,?,?) ON CONFLICT(order_id) DO UPDATE SET driver_id=excluded.driver_id,assignment_epoch=excluded.assignment_epoch,
      arrived_at=NULL,arrival_source=NULL,arrival_actor_id=NULL,boarding_code=excluded.boarding_code,boarding_required=1,updated_at=excluded.updated_at`,
      orderId, driverId, epoch, newBoardingCode(), now, now);
    await this.resetGraceExtension(orderId);
    await this.noteIssued(orderId, now);
    await this.db.run(`INSERT INTO ride_boarding_attempts(order_id,assignment_epoch,failures) VALUES(?,?,0)
      ON CONFLICT(order_id) DO UPDATE SET assignment_epoch=excluded.assignment_epoch,failures=0`, orderId, epoch);
  }

  private async noteIssued(id: number, now: number) {
    if (await this.metadataAvailable()) await this.db.run('UPDATE ride_lifecycle SET pin_issued_at=?,pin_verified_at=NULL,pin_revision=pin_revision+1,previous_boarding_code=NULL WHERE order_id=?', now, id);
  }
  async invalidateBoardingProof(orderId: number) {
    if (!(await this.metadataAvailable())) return;
    await this.db.run(`UPDATE ride_lifecycle SET pin_revision=pin_revision+1
      WHERE order_id=? AND boarding_required=1 AND pin_verified_at IS NULL AND boarding_code IS NOT NULL`, orderId);
  }
  async boardingInfo(id: number, viewer: Viewer, order: Row): Promise<Journey['boarding']> {
    if (!(await this.metadataAvailable())) return undefined;
    const row = await this.db.one('SELECT * FROM ride_lifecycle WHERE order_id=?', id);
    if (!row || Number(row.assignment_epoch) !== Number(order.assignment_epoch) || Number(row.driver_id) !== Number(order.driver_id)) return undefined;
    const failures = Number((await this.db.one('SELECT failures FROM ride_boarding_attempts WHERE order_id=?', id))?.failures ?? 0);
    const required = !!Number(row.boarding_required), locked = failures >= eligibilityDefaults.newBoardingChallengeAttempts;
    const preBoarding = ['assigned','at_pickup'].includes(String(order.status));
    const shouldShow = isCustomerViewer(viewer, order.customer_id) && preBoarding && required && !locked && row.pin_verified_at == null && !!row.boarding_code;
    return { policy: required ? 'all_trips' : 'not_required', reason: 'provider_setting', required, locked, shouldShow,
      isVerified: row.pin_verified_at != null ? true : row.pin_issued_at == null ? null : false,
      pinIssuedAt: row.pin_issued_at == null ? null : Number(row.pin_issued_at), pinRevision: Number(row.pin_revision),
      ...(shouldShow ? { pin: String(row.boarding_code) } : {}) };
  }
  async markVerified(order: Row, next: string) {
    if (order.service !== 'ride' || next !== 'in_transit' || !(await this.metadataAvailable())) return;
    await this.db.run('UPDATE ride_lifecycle SET pin_verified_at=? WHERE order_id=? AND assignment_epoch=? AND boarding_required=1', Date.now(), order.id, order.assignment_epoch);
  }

  /** A released assignment leaves no arrival, code or attempts for the next driver. */
  async clearAssignment(orderId: number) {
    if (!(await this.available())) return;
    if (this.db.backend === 'postgres') await this.db.run('DELETE FROM ride_boarding_attempts WHERE order_id=?', orderId);
    await this.db.run('DELETE FROM ride_lifecycle WHERE order_id=?', orderId);
  }

  private async ensureRow(order: Row): Promise<Row> {
    const existing = await this.db.one('SELECT * FROM ride_lifecycle WHERE order_id=?' + this.lock, order.id);
    const epoch = Number(order.assignment_epoch), driverId = Number(order.driver_id);
    if (existing && Number(existing.assignment_epoch) === epoch && Number(existing.driver_id) === driverId) return existing;
    const now = Date.now();
    if (this.db.backend === 'sqlite') {
      // No boarding secret, attempts or test flag on SQLite. The clock belongs to one assignment.
      return (await this.db.one(`INSERT INTO ride_lifecycle(order_id,driver_id,assignment_epoch,created_at,updated_at)
        VALUES(?,?,?,?,?) ON CONFLICT(order_id) DO UPDATE SET driver_id=excluded.driver_id,assignment_epoch=excluded.assignment_epoch,
        arrived_at=NULL,arrival_source=NULL,arrival_actor_id=NULL,grace_extended_at=NULL,updated_at=excluded.updated_at RETURNING *`,
      order.id, driverId, epoch, now, now))!;
    }
    const required = this.enabled() || (await this.dispatchAssigned(Number(order.id), driverId)) || !!existing?.boarding_required;
    await this.db.one(`INSERT INTO ride_lifecycle(order_id,driver_id,assignment_epoch,boarding_code,boarding_required,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(order_id) DO UPDATE SET driver_id=excluded.driver_id,assignment_epoch=excluded.assignment_epoch,
      arrived_at=NULL,arrival_source=NULL,arrival_actor_id=NULL,boarding_code=excluded.boarding_code,boarding_required=excluded.boarding_required,updated_at=excluded.updated_at RETURNING *`,
      order.id, driverId, epoch, required ? newBoardingCode() : null, required ? 1 : 0, now, now);
    await this.resetGraceExtension(Number(order.id));
    await this.db.run(`INSERT INTO ride_boarding_attempts(order_id,assignment_epoch,failures) VALUES(?,?,0)
      ON CONFLICT(order_id) DO UPDATE SET assignment_epoch=excluded.assignment_epoch,failures=0`, order.id, epoch);
    await this.noteIssued(Number(order.id), now);
    return (await this.db.one('SELECT * FROM ride_lifecycle WHERE order_id=?', order.id))!;
  }

  async summary(orderId: number, viewer: Viewer, order: Row) {
    if (order.service !== 'ride' || order.driver_id == null || !(await this.available())) return null;
    const row = await this.db.one('SELECT * FROM ride_lifecycle WHERE order_id=?', orderId);
    if (!row || Number(row.assignment_epoch) !== Number(order.assignment_epoch) || Number(row.driver_id) !== Number(order.driver_id)) {
      // Only support sees that no arrival is recorded, to record one by hand. A captain keeps the ordinary "arrived" step, which
      // starts the clock when GPS agrees (arriveWithAdvance): an Arrive button that GPS refuses would leave the ride no way forward.
      if (this.db.backend === 'sqlite' && viewer.role === 'admin' && ['assigned','at_pickup'].includes(order.status) && order.pickup_lat != null && order.pickup_lng != null)
        return { arrivedAt: null, graceUntil: null, graceExtended: false, arrivalSource: null, boardingRequired: false, boardingLocked: false };
      return null;
    }
    const attempts = this.db.backend === 'postgres' ? await this.db.one('SELECT failures FROM ride_boarding_attempts WHERE order_id=?', orderId) : undefined;
    const failures = Number(attempts?.failures ?? 0);
    const arrivedAt = row.arrived_at == null ? null : Number(row.arrived_at);
    // The driver enters the code supplied by the passenger; returning it to the
    // driver would let the driver satisfy the boarding challenge alone.
    const canSeeCode = !!row.boarding_code
      && isCustomerViewer(viewer, order.customer_id)
      && ['assigned', 'at_pickup'].includes(String(order.status))
      && row.pin_verified_at == null;
    const extensible = await this.graceExtensionAvailable();
    return { arrivedAt, graceUntil: arrivedAt == null ? null : graceEnd(row, order),
      ...(extensible ? { graceExtended: row.grace_extended_at != null } : {}),
      arrivalSource: row.arrival_source ?? null, boardingRequired: !!Number(row.boarding_required),
      boardingLocked: failures >= eligibilityDefaults.newBoardingChallengeAttempts,
      ...(canSeeCode ? { boardingCode: row.boarding_code as string } : {}) };
  }

  private async latestFix(driverId: number) {
    // Stored fixes already passed the 70 m/s plausibility rejection at ingestion
    // (presence location and the legacy /api/location good-fix reference); the
    // good_* reference is the plausible position, never a bypassed wild fix.
    // The accuracy is the stored effective one: an unreported accuracy counts as 50 m, as at ingestion.
    const fixes: { latitude: number; longitude: number; at: number; accuracy: number }[] = [];
    if (this.db.backend === 'sqlite' || (await this.db.one("SELECT to_regclass('driver_locations') AS t"))?.t) {
      const legacy = await this.db.one('SELECT lat,lng,updated_at,accuracy,good_lat,good_lng,good_at,good_acc FROM driver_locations WHERE driver_id=?', driverId);
      if (legacy) fixes.push(legacy.good_at != null
        ? { latitude: Number(legacy.good_lat), longitude: Number(legacy.good_lng), at: Number(legacy.good_at), accuracy: Number(legacy.good_acc ?? 50) }
        : { latitude: Number(legacy.lat), longitude: Number(legacy.lng), at: Number(legacy.updated_at), accuracy: Number(legacy.accuracy ?? 50) });
    }
    if (this.db.backend === 'postgres' && (await this.db.one("SELECT to_regclass('driver_latest_locations') AS t"))?.t) {
      const presence = await this.db.one('SELECT good_lat,good_lng,good_at,good_accuracy FROM driver_latest_locations WHERE driver_id=?', driverId);
      if (presence) fixes.push({ latitude: Number(presence.good_lat), longitude: Number(presence.good_lng), at: Number(presence.good_at), accuracy: Number(presence.good_accuracy) });
    }
    // The newest fix decides: a vague one is no evidence, and never revives an older precise one the captain may have left.
    const newest = fixes.sort((a, b) => b.at - a.at)[0];
    return newest && newest.accuracy <= RIDE_ARRIVAL_FIX_MAX_ACCURACY_METERS ? newest : null;
  }

  private seenArrivalEpoch(body: Row, extra: string[] = []): number | undefined {
    this.fields(body, ['expectedAssignmentEpoch', ...extra]);
    const seen = body.expectedAssignmentEpoch;
    if (seen !== undefined && (!Number.isSafeInteger(seen) || seen < 0)) this.fail(400, 'invalid_input');
    return seen;
  }
  private guardArrivalEpoch(order: Row, seen: number | undefined) {
    // Old clients named no epoch. On the first assignment their retry is unambiguous; on a
    // reassignment (even A → B → A), it may belong to a different ride clock. Never adopt it.
    if (Number(order.assignment_epoch) !== (seen ?? 1)) this.fail(409, 'assignment_changed');
  }

  private async loadRideForArrival(orderId: number) {
    const order = await this.db.one('SELECT * FROM orders WHERE id=?' + this.lock, orderId) ?? this.fail(404, 'not_found');
    if (order!.service !== 'ride') this.fail(409, 'not_a_ride');
    if (!['assigned', 'at_pickup'].includes(order!.status as string) || order!.driver_id == null) this.fail(409, 'cannot_arrive');
    if (await this.db.one("SELECT id FROM safety_incidents WHERE order_id=? AND status='open' LIMIT 1", orderId)) this.fail(409, 'safety_hold');
    return order!;
  }

  async arrive(user: Actor, orderId: number, body: Row) {
    if (user.role !== 'driver') this.fail(403, 'forbidden');
    if (user.status !== 'active') this.fail(403, 'blocked');
    const driverId = user.id;
    await this.requireAvailable();
    const seen = this.seenArrivalEpoch(body);
    const order = await this.loadRideForArrival(orderId);
    if (Number(order.driver_id) !== driverId) this.fail(409, 'cannot_arrive');
    this.guardArrivalEpoch(order, seen);
    // A refusal writes nothing: PostgreSQL commits handled refusals, and a row left without an arrival would hold the ride's next step.
    const row = await this.db.one('SELECT arrived_at FROM ride_lifecycle WHERE order_id=? AND driver_id=? AND assignment_epoch=?' + this.lock, orderId, driverId, order.assignment_epoch);
    if (row?.arrived_at != null) return { ok: true, orderId, ride: await this.summary(orderId, { id: driverId, role: 'driver' }, order) };
    const refused = await this.recordGpsArrival(order, driverId);
    if (refused) this.fail(409, refused);
    return { ok: true, orderId, ride: await this.summary(orderId, { id: driverId, role: 'driver' }, order) };
  }

  /** Records the arrival when a fresh, precise fix is at the pickup. A fix from just before the assignment counts: a captain who
   *  accepts while standing there has arrived. Otherwise it names what is missing and writes nothing. */
  private async recordGpsArrival(order: Row, driverId: number): Promise<string | null> {
    if (order.pickup_lat == null || order.pickup_lng == null) return 'arrival_fix_missing';
    const fix = await this.latestFix(driverId);
    if (!fix) return 'arrival_fix_missing';
    const now = Date.now();
    if (fix.at > now || now - fix.at > RIDE_ARRIVAL_FIX_MAX_AGE_MS) return 'arrival_fix_stale';
    const distance = haversineMeters(fix, { latitude: Number(order.pickup_lat), longitude: Number(order.pickup_lng) });
    if (distance > RIDE_ARRIVAL_RADIUS_METERS) return 'arrival_too_far';
    await this.ensureRow(order);
    await this.db.run("UPDATE ride_lifecycle SET arrived_at=?,arrival_source='gps',arrival_actor_id=?,updated_at=? WHERE order_id=?", now, driverId, now, order.id);
    await this.db.run("INSERT INTO security_events(actor_id,order_id,action,detail,created_at) VALUES(?,?,'RIDE_ARRIVED',?,?)",
      driverId, order.id, JSON.stringify({ source: 'gps', distanceMeters: Math.round(distance), fixAgeMs: now - fix.at }), now);
    this.wake?.(Number(order.id));
    return null;
  }

  /** The captain's ordinary "arrived" step starts the rider's free wait when GPS confirms it. Without that the step still
   *  succeeds and no clock runs, so every installed app gains the wait and none can be stopped by it.
   *  The step must belong to this assignment: a recovery command was already checked against its assignment time; any other step
   *  names the epoch or can only mean the first one, so a delayed step from before a reassignment never starts the new wait. */
  async arriveWithAdvance(order: Row, driverId: number, step: Row) {
    if (this.db.backend !== 'sqlite' || order.service !== 'ride' || !(await this.available())) return;
    if (step.recoveryProtocol !== 1 && Number(order.assignment_epoch) !== (step.expectedAssignmentEpoch ?? 1)) return;
    const row = await this.db.one('SELECT arrived_at,driver_id,assignment_epoch FROM ride_lifecycle WHERE order_id=?', order.id);
    if (row?.arrived_at != null && Number(row.driver_id) === driverId && Number(row.assignment_epoch) === Number(order.assignment_epoch)) return;
    await this.recordGpsArrival(order, driverId);
  }

  async noShow(user: Actor, orderId: number, body: Row) {
    if (user.role !== 'driver') this.fail(403, 'forbidden');
    if (user.status !== 'active') this.fail(403, 'blocked');
    await this.requireAvailable();
    this.fields(body, ['reason', 'expectedAssignmentEpoch']);
    if (body.reason !== 'absent' || !Number.isSafeInteger(body.expectedAssignmentEpoch)) this.fail(400, 'invalid_input');
    const order = await this.db.one('SELECT * FROM orders WHERE id=?' + this.lock, orderId) ?? this.fail(404, 'not_found');
    if (order.service !== 'ride' || Number(order.driver_id) !== user.id) this.fail(404, 'not_found');
    if (Number(order.assignment_epoch) !== body.expectedAssignmentEpoch) this.fail(409, 'assignment_changed');
    if (order.status === 'cancelled' && await this.db.one("SELECT 1 FROM security_events WHERE order_id=? AND actor_id=? AND action='RIDE_NO_SHOW'", orderId, user.id))
      return { ok: true, orderId };
    if (!['assigned', 'at_pickup'].includes(String(order.status))) this.fail(409, 'cannot_arrive');
    if (await this.db.one("SELECT 1 FROM safety_incidents WHERE order_id=? AND status='open' LIMIT 1", orderId)) this.fail(409, 'safety_hold');
    const ride = await this.db.one('SELECT * FROM ride_lifecycle WHERE order_id=?' + this.lock, orderId) ?? this.fail(409, 'arrival_required');
    if (Number(ride.assignment_epoch) !== Number(order.assignment_epoch) || Number(ride.driver_id) !== user.id || ride.arrived_at == null)
      this.fail(409, 'arrival_required');
    const now = Date.now();
    if (now < graceEnd(ride, order)) this.fail(409, 'ride_grace_active');
    await this.db.run("UPDATE orders SET status='cancelled', commission=NULL, updated_at=? WHERE id=?", now, orderId);
    await this.db.run("INSERT INTO security_events(actor_id,order_id,action,detail,created_at) VALUES(?,?,'RIDE_NO_SHOW',?,?)",
      user.id, orderId, JSON.stringify({ reason: body.reason, assignmentEpoch: body.expectedAssignmentEpoch }), now);
    await this.onNoShow?.(orderId, Number(order.customer_id));
    return { ok: true, orderId };
  }

  /** RIDE-06/A11Y-08: the rider adds 2 minutes once, only while the grace is still running. Replays return the same summary. */
  async extendGrace(user: Actor, orderId: number, body: Row) {
    if (user.role === 'admin' || (user.accountMode ? user.accountMode !== 'personal' : user.role !== 'customer')) this.fail(403, 'forbidden');
    if (!(await this.graceExtensionAvailable())) this.fail(409, 'ride_lifecycle_unavailable');
    this.fields(body, ['expectedAssignmentEpoch']);
    if (!Number.isSafeInteger(body.expectedAssignmentEpoch)) this.fail(400, 'invalid_input'); // the assignment the rider saw, as the no-show
    const order = await this.db.one('SELECT * FROM orders WHERE id=?' + this.lock, orderId) ?? this.fail(404, 'not_found');
    if (order.service !== 'ride' || Number(order.customer_id) !== user.id) this.fail(404, 'not_found');
    // A tap or retry from before a reassignment never extends the next captain's grace (Sol R2-M2).
    if (Number(order.assignment_epoch) !== body.expectedAssignmentEpoch) this.fail(409, 'assignment_changed');
    const viewer: Viewer = { id: user.id, role: user.role, accountMode: user.accountMode };
    const ride = await this.db.one('SELECT * FROM ride_lifecycle WHERE order_id=?' + this.lock, orderId);
    if (!ride || ride.arrived_at == null || Number(ride.assignment_epoch) !== Number(order.assignment_epoch) || Number(ride.driver_id) !== Number(order.driver_id)) this.fail(409, 'ride_grace_not_running');
    if (ride.grace_extended_at != null) return { ok: true, orderId, ride: await this.summary(orderId, viewer, order) };
    if (!['assigned', 'at_pickup'].includes(String(order.status)) || order.driver_id == null) this.fail(409, 'ride_grace_not_running');
    const now = Date.now();
    if (now >= graceEnd(ride, order)) this.fail(409, 'ride_grace_not_running');
    await this.db.run('UPDATE ride_lifecycle SET grace_extended_at=?,updated_at=? WHERE order_id=? AND grace_extended_at IS NULL', now, now, orderId);
    await this.db.run("INSERT INTO security_events(actor_id,order_id,action,detail,created_at) VALUES(?,?,'RIDE_GRACE_EXTENDED',?,?)",
      user.id, orderId, JSON.stringify({ extensionMs: RIDE_GRACE_EXTENSION_MS, assignmentEpoch: Number(order.assignment_epoch) }), now);
    this.wake?.(orderId);
    return { ok: true, orderId, ride: await this.summary(orderId, viewer, order) };
  }

  private reason(body: Row) {
    const value = body?.reason;
    if (typeof value !== 'string' || value.trim().length < 5 || value.trim().length > 500) this.fail(400, 'reason_required');
    return (value as string).trim();
  }
  private fields(body: Row, allowed: string[]) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !allowed.includes(k))) this.fail(400, 'invalid_input');
  }

  async overrideArrival(admin: Actor, orderId: number, body: Row) {
    if (admin.role !== 'admin') this.fail(403, 'forbidden');
    await this.requireAvailable();
    needStaff(await staffActor(this.db, admin as never, true), this.fail, 'support');
    const seen = this.seenArrivalEpoch(body, ['reason']), reason = this.reason(body);
    const order = await this.loadRideForArrival(orderId);
    this.guardArrivalEpoch(order, seen);
    const row = await this.ensureRow(order);
    if (row.arrived_at != null) return { ok: true, orderId, ride: await this.summary(orderId, admin, order) };
    const now = Date.now();
    await this.db.run("UPDATE ride_lifecycle SET arrived_at=?,arrival_source='operator_override',arrival_actor_id=?,updated_at=? WHERE order_id=?", now, admin.id, now, orderId);
    await this.db.run("INSERT INTO security_events(actor_id,order_id,action,detail,created_at) VALUES(?,?,'RIDE_ARRIVAL_OVERRIDE',?,?)",
      admin.id, orderId, JSON.stringify({ reason, driverId: Number(order.driver_id), assignmentEpoch: Number(order.assignment_epoch) }), now);
    this.wake?.(orderId);
    return { ok: true, orderId, ride: await this.summary(orderId, admin, order) };
  }

  async resetBoarding(admin: Actor, orderId: number, body: Row, negotiated = false) {
    if (admin.role !== 'admin') this.fail(403, 'forbidden');
    if (this.db.backend === 'sqlite') this.fail(409, 'ride_lifecycle_unavailable');
    await this.requireAvailable();
    needStaff(await staffActor(this.db, admin as never, true), this.fail, 'support');
    this.fields(body, ['reason', 'rotate', 'expectedAssignmentEpoch', 'expectedPinRevision']);
    const reason = this.reason(body);
    const order = await this.db.one('SELECT * FROM orders WHERE id=?' + this.lock, orderId) ?? this.fail(404, 'not_found');
    const row = await this.db.one('SELECT * FROM ride_lifecycle WHERE order_id=?' + this.lock, orderId);
    if (order!.service !== 'ride' || !row) this.fail(409, 'boarding_not_required');
    if (body.rotate !== undefined && body.rotate !== true) this.fail(400, 'invalid_input');
    // Only a ride still waiting to board has a code to unlock: never one that started, ended or changed captains.
    if (!['assigned', 'at_pickup'].includes(String(order.status)) || !order.driver_id || row.pin_verified_at != null
      || Number(row.assignment_epoch) !== Number(order.assignment_epoch) || Number(row.driver_id) !== Number(order.driver_id)) this.fail(409, 'boarding_challenge_changed');
    if (body.rotate === true) {
      if (!negotiated || !(await this.metadataAvailable())) this.fail(409, 'boarding_rotation_unavailable');
      if (!Number.isSafeInteger(body.expectedAssignmentEpoch) || body.expectedAssignmentEpoch !== Number(order.assignment_epoch)
        || !Number.isSafeInteger(body.expectedPinRevision) || body.expectedPinRevision !== Number(row.pin_revision)) this.fail(409, 'boarding_challenge_changed');
      let code = newBoardingCode();
      while (code === row.boarding_code) code = newBoardingCode();
      await this.db.run('UPDATE ride_lifecycle SET previous_boarding_code=boarding_code,boarding_code=?,pin_issued_at=?,pin_verified_at=NULL,pin_revision=pin_revision+1,updated_at=? WHERE order_id=?', code, Date.now(), Date.now(), orderId);
    }
    await this.db.run(`INSERT INTO ride_boarding_attempts(order_id,assignment_epoch,failures) VALUES(?,?,0)
      ON CONFLICT(order_id) DO UPDATE SET assignment_epoch=excluded.assignment_epoch,failures=0`, orderId, Number(order!.assignment_epoch));
    await this.db.run("INSERT INTO security_events(actor_id,order_id,action,detail,created_at) VALUES(?,?,'BOARDING_RESET',?,?)",
      admin.id, orderId, JSON.stringify({ reason, ...(body.rotate === true ? { rotated: true, previousRevision: body.expectedPinRevision, assignmentEpoch: body.expectedAssignmentEpoch } : {}) }), Date.now());
    // The live tag travels in the address, so it never carries the code: the order's own time tells the watchers to read it again.
    await this.db.run('UPDATE orders SET updated_at=? WHERE id=?', Date.now(), orderId);
    this.wake?.(orderId);
    return { ok: true, orderId };
  }

  /** Advance guard for cohort rides; legacy orders have no row and pass through. */
  async guardAdvance(order: Row, driverId: number, next: string, boardingCode: unknown, pinRevision?: unknown) {
    // The additive SQLite wait clock never introduces a new precondition for an installed captain app.
    if (this.db.backend === 'sqlite' || order.service !== 'ride' || !(await this.available())) return;
    const row = await this.db.one('SELECT * FROM ride_lifecycle WHERE order_id=?' + this.lock, order.id);
    if (!row) return;
    const current = Number(row.assignment_epoch) === Number(order.assignment_epoch) && Number(row.driver_id) === Number(order.driver_id);
    if (next === 'completed' || next === 'returned') {
      if (!current) this.fail(409, 'assignment_changed');
      return;
    }
    if (next !== 'at_pickup' && next !== 'in_transit') return;
    if (!current) this.fail(409, 'assignment_changed');
    if (row.arrived_at == null) this.fail(409, 'arrival_required');
    if (next !== 'in_transit' || !Number(row.boarding_required)) return;
    if (pinRevision !== undefined && (!(await this.metadataAvailable()) || !Number.isSafeInteger(pinRevision) || pinRevision !== Number(row.pin_revision))) this.fail(409, 'boarding_challenge_changed');
    const attempts = await this.db.one('SELECT failures FROM ride_boarding_attempts WHERE order_id=? FOR UPDATE', order.id);
    const failures = Number(attempts?.failures ?? 0);
    if (failures >= eligibilityDefaults.newBoardingChallengeAttempts) this.fail(409, 'boarding_locked');
    const supplied = typeof boardingCode === 'string' ? latinDigits(boardingCode.trim())
      : Number.isSafeInteger(boardingCode) ? String(boardingCode) : '';
    const actual = Buffer.from(supplied, 'utf8'), wanted = Buffer.from(String(row.boarding_code ?? ''), 'utf8');
    // A client without revisions (legacy builds) still holding the code a rotation replaced is stale, not guessing.
    const previous = Buffer.from(String(row.previous_boarding_code ?? ''), 'utf8');
    if (pinRevision === undefined && row.previous_boarding_code && actual.length === previous.length && timingSafeEqual(actual, previous)) this.fail(409, 'boarding_challenge_changed');
    if (!row.boarding_code || actual.length !== wanted.length || !timingSafeEqual(actual, wanted)) {
      const now = Date.now(), nextFailures = failures + 1;
      await this.db.run(`INSERT INTO ride_boarding_attempts(order_id,assignment_epoch,failures) VALUES(?,?,?)
        ON CONFLICT(order_id) DO UPDATE SET assignment_epoch=excluded.assignment_epoch,failures=ride_boarding_attempts.failures+1`, order.id, Number(order.assignment_epoch), 1);
      await this.db.run("INSERT INTO security_events(actor_id,order_id,action,created_at) VALUES(?,?,'BOARDING_FAILED',?)", driverId, order.id, now);
      if (nextFailures >= eligibilityDefaults.newBoardingChallengeAttempts) {
        await this.db.run("INSERT INTO security_events(actor_id,order_id,action,created_at) VALUES(?,?,'BOARDING_LOCKED',?)", driverId, order.id, now);
        if (this.onBoardingLocked) await this.onBoardingLocked(Number(order.id));
      }
      this.fail(400, 'wrong_boarding_code');
    }
  }
}

export function registerRideLifecycleRoutes(route: Register, service: RideLifecycle) {
  route('POST', '/api/orders/:id/arrive', ctx => service.command(() => service.arrive(ctx.user, Number(ctx.params[0]), ctx.body)));
  route('POST', '/api/orders/:id/ride/no-show', ctx => service.command(() => service.noShow(ctx.user, Number(ctx.params[0]), ctx.body)));
  route('POST', '/api/orders/:id/ride/grace-extension', ctx => service.command(() => service.extendGrace(ctx.user, Number(ctx.params[0]), ctx.body)));
  route('POST', '/api/admin/orders/:id/arrival/override', ctx => service.command(() => service.overrideArrival(ctx.user, Number(ctx.params[0]), ctx.body)));
  route('POST', '/api/admin/orders/:id/boarding-reset', ctx => service.resetBoarding(ctx.user, Number(ctx.params[0]), ctx.body, ctx.query?.get('journeyProtocol') === '1'));
}

